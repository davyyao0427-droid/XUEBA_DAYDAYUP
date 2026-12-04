package practice

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/profile"
)

var errVocabUnavailable = errors.New("vocabulary unit or level is unavailable")

func validUnitID(id string) bool {
	return strings.TrimSpace(id) != "" && !strings.ContainsRune(id, '\x00')
}

// Unit IDs are scoped to the selected book. Its stable ID keeps progress
// across revisions while the version pins this session's question material.
func vocabUnitState(ctx context.Context, tx pgx.Tx, uid int64, book content.TextbookCard, unitID string) (unitNo, completed int, err error) {
	err = tx.QueryRow(ctx, `SELECT u.unit_no, COALESCE(p.completed_levels,0) FROM fp.fp_unit u
		LEFT JOIN fp.fp_vocab_progress p ON p.user_id=$4 AND p.book_id=u.book_id AND p.unit_id=u.unit_id
		WHERE u.version=$1 AND u.book_id=$2 AND u.unit_id=$3`, book.Version, book.BookID, unitID, uid).Scan(&unitNo, &completed)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, 0, errVocabUnavailable
	}
	return unitNo, completed, err
}

func (s *practiceSession) prepareVocabQuestions(ctx context.Context, tx pgx.Tx, uid int64, book content.TextbookCard) (int, error) {
	unitNo, completed, err := vocabUnitState(ctx, tx, uid, book, s.UnitID)
	if err != nil {
		return 0, err
	}
	if completed < content.LevelsPerUnit && s.LevelNo != completed+1 {
		return 0, errVocabUnavailable
	}
	s.Questions, err = generateVocabLevel(ctx, tx, book, s.UnitID, s.LevelNo, s.SessionID)
	return unitNo, err
}

type vocabProgress struct {
	UnitID          string         `json:"unitId"`
	WordCount       int            `json:"wordCount"`
	Words           []content.Word `json:"words"`
	CompletedLevels int            `json:"completedLevels"`
	TotalLevels     int            `json:"totalLevels"`
	UnitCompleted   bool           `json:"unitCompleted"`
}

func vocabHandler(db *pgxpool.Pool, rules *content.Store, sessions profile.DailySessionVerifier, local bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		uid, _, code := profile.DailyIdentity(r, sessions, local)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		unitID := r.PathValue("unitId")
		if !validUnitID(unitID) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		ctx := r.Context()
		view := vocabProgress{UnitID: unitID, TotalLevels: content.LevelsPerUnit}
		err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
			selection, err := readBookSelection(ctx, tx, uid, "", rules.Snapshot().ContentVersion)
			if err != nil {
				return err
			}
			if selection.current == nil {
				return errVocabUnavailable
			}
			book := *selection.current
			_, view.CompletedLevels, err = vocabUnitState(ctx, tx, uid, book, view.UnitID)
			if err != nil {
				return err
			}
			view.Words, err = content.UnitWords(ctx, tx, book.Version, view.UnitID)
			view.WordCount = len(view.Words)
			view.UnitCompleted = view.CompletedLevels == view.TotalLevels
			return err
		})
		if errors.Is(err, errVocabUnavailable) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		if err != nil {
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(view)
	}
}
