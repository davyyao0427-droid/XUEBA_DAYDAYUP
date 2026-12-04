package practice

import (
	"context"
	"crypto/sha256"
	"errors"
	"math/rand/v2"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/id"
)

const (
	dailyPK    = "dailyPk"
	replayPK   = "replayPk"
	onboarding = "onboarding"
	vocab      = "vocab"
)

var (
	errPlanNotDone      = errors.New("today's plan is not complete")
	errStartUnavailable = errors.New("practice already completed")
	errNoLearnedDay     = errors.New("no completed days in this unit")
)

type practiceSession struct {
	SessionID string `json:"sessionId"`
	Type      string `json:"type"`
	BookID    string `json:"bookId"`
	UnitID    string `json:"unitId"`
	DayNo     int    `json:"dayNo,omitempty"`
	LevelNo   int    `json:"levelNo,omitempty"`
	progressCursor
	Questions []Question        `json:"questions"`
	Opponent  *practiceOpponent `json:"opponent,omitempty"`
}

type practiceOpponent struct {
	Nickname    string `json:"nickname"`
	AvatarNo    int    `json:"avatarNo"`
	StepSeconds []int  `json:"stepSeconds"`
}

func newOpponent(sessionID string, cfg content.Opponent) *practiceOpponent {
	rng := rand.New(rand.NewChaCha8(sha256.Sum256([]byte("opponent:" + sessionID))))
	seconds := make([]int, cfg.Steps)
	for i := range seconds {
		seconds[i] = cfg.MinStepSeconds + rng.IntN(cfg.MaxStepSeconds-cfg.MinStepSeconds+1)
	}
	return &practiceOpponent{Nickname: cfg.Nickname, AvatarNo: cfg.AvatarNo, StepSeconds: seconds}
}

// The caller serializes starts and plan completions for this account. Only a
// new session resolves a book or generates questions. A resume reads the
// original snapshot even after a textbook switch or configuration reload.
func startSession(ctx context.Context, tx pgx.Tx, uid int64, request startRequest, cfg *content.Config, now time.Time) (s practiceSession, err error) {
	kind := request.Type
	day := clock.Day(now)
	if _, err = tx.Exec(ctx, `UPDATE fp.fp_practice_session SET status='expired'
		WHERE user_id=$1 AND status='active' AND started_on < $2::date`, uid, day); err != nil {
		return s, err
	}
	var completedToday, onboardingSettled bool
	err = tx.QueryRow(ctx, `SELECT
		EXISTS (SELECT FROM fp.fp_plan_progress WHERE user_id=$1 AND last_completed_on=$2::date),
		EXISTS (SELECT FROM fp.fp_practice_session WHERE user_id=$1 AND type='onboarding' AND status='settled')`,
		uid, day).Scan(&completedToday, &onboardingSettled)
	if err != nil {
		return s, err
	}
	requiresPlan := kind == replayPK || kind == vocab
	if requiresPlan && !completedToday {
		return s, errPlanNotDone
	}
	if (!requiresPlan && completedToday) || (kind == onboarding && onboardingSettled) {
		return s, errStartUnavailable
	}
	err = tx.QueryRow(ctx, `SELECT session_id, type, book_id, unit_id, COALESCE(day_no,0), COALESCE(level_no,0), completed_steps, questions, opponent
		FROM fp.fp_practice_session WHERE user_id=$1 AND type=$2 AND status='active' AND started_on=$3::date FOR SHARE`,
		uid, kind, day).Scan(&s.SessionID, &s.Type, &s.BookID, &s.UnitID, &s.DayNo, &s.LevelNo, &s.CompletedSteps, &s.Questions, &s.Opponent)
	if err == nil {
		s.progressCursor, err = readProgressCursor(ctx, tx, s.SessionID, s.CompletedSteps)
		return s, err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return s, err
	}

	selection, err := readBookSelection(ctx, tx, uid, "", cfg.ContentVersion)
	if err != nil {
		return s, err
	}
	book := selection.current
	if book == nil {
		return s, errors.New("no open practice textbook")
	}

	s.SessionID, err = id.New()
	if err != nil {
		return s, err
	}
	s.Type, s.BookID, s.NextStepNo = kind, book.BookID, 1
	var unitNo int
	if kind == vocab {
		s.UnitID, s.LevelNo = request.UnitID, request.LevelNo
		unitNo, err = s.prepareVocabQuestions(ctx, tx, uid, *book)
	} else {
		unitNo, err = s.preparePlanQuestions(ctx, tx, uid, *book, selection.grade, now)
	}
	if err != nil {
		return s, err
	}
	if kind == dailyPK || kind == replayPK {
		s.Opponent = newOpponent(s.SessionID, cfg.Tiers["free"].Opponent)
	}
	_, err = tx.Exec(ctx, `INSERT INTO fp.fp_practice_session
		(session_id,user_id,type,version,book_id,unit_no,unit_id,day_no,level_no,questions,opponent,started_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NULLIF($8::int,0),NULLIF($9::int,0),$10,$11,$12)`,
		s.SessionID, uid, kind, book.Version, s.BookID, unitNo, s.UnitID, s.DayNo, s.LevelNo, s.Questions, s.Opponent, now)
	return s, err
}

func (s *practiceSession) preparePlanQuestions(ctx context.Context, tx pgx.Tx, uid int64, book content.TextbookCard, grade int, now time.Time) (int, error) {
	var pos PlanPosition
	var fixedWords []string
	var err error
	if s.Type == onboarding {
		pos.DayNo = 1
		pos.UnitNo, fixedWords, err = onboardingGroup(ctx, tx, book, grade)
	} else {
		pos, err = ReadPlanPosition(ctx, tx, uid, book, now)
	}
	if err != nil {
		return 0, err
	}
	if s.Type == dailyPK && pos.BookCompleted {
		return 0, errStartUnavailable
	}
	template, pool, err := loadQuestionMaterial(ctx, tx, uid, book, pos, s.Type)
	if err != nil {
		return 0, err
	}
	if s.Type == onboarding {
		pool.CoreWords, err = onboardingSubjects(fixedWords, pool)
		if err != nil {
			return 0, err
		}
	}

	s.UnitID, s.DayNo = pool.UnitID, pool.DayNo
	s.Questions, err = generateQuestions(s.SessionID, template, pool)
	return pos.UnitNo, err
}

// Prefer the learner's fixed triplet, then the book grade's triplet. Content
// published before grade groups were introduced starts at unit one.
func onboardingGroup(ctx context.Context, tx pgx.Tx, book content.TextbookCard, grade int) (int, []string, error) {
	var unit int
	var ids []string
	err := tx.QueryRow(ctx, `SELECT unit_no, COALESCE(onboarding_words -> $3::text, onboarding_words -> $4::text)
		FROM fp.fp_unit WHERE version=$1 AND book_id=$2
		AND (onboarding_words ? $3 OR onboarding_words ? $4)
		ORDER BY (onboarding_words ? $3) DESC, unit_no LIMIT 1`,
		book.Version, book.BookID, strconv.Itoa(grade), strconv.Itoa(book.Grade)).Scan(&unit, &ids)
	if errors.Is(err, pgx.ErrNoRows) {
		return 1, nil, nil
	}
	return unit, ids, err
}

func onboardingSubjects(ids []string, pool questionPool) ([]content.Word, error) {
	if len(ids) == 0 && len(pool.CoreWords) >= 3 {
		return pool.CoreWords[:3], nil
	}
	byID := make(map[string]content.Word, len(pool.UnitWords))
	for _, w := range pool.UnitWords {
		byID[w.WordID] = w
	}
	var words []content.Word
	for _, id := range ids {
		if w, ok := byID[id]; ok {
			words = append(words, w)
		}
	}
	if len(words) != 3 {
		return nil, errors.New("onboarding requires three distinct words in the published unit")
	}
	return words, nil
}
