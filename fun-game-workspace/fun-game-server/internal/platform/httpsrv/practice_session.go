package httpsrv

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"xueba.local/server/internal/mainproject"
)

const practiceSessionTTL = 3 * time.Minute

// PracticeSession authenticates the daily-practice API. Local test IDs are
// accepted only when the process itself is configured for the local environment.
type PracticeSession struct {
	local     bool
	account   *mainproject.AccountSessions
	rdb       *redis.Client
	verifyURL string
}

func NewPracticeSession(env, verifyURL string, rdb *redis.Client) *PracticeSession {
	if env == "local" {
		return &PracticeSession{local: true}
	}
	verifyURL = strings.TrimSpace(verifyURL)
	account, _ := mainproject.NewAccountSessions(verifyURL, os.Getenv("FUN_MAIN_BASE_URL"), os.Getenv("FUN_MAIN_INTERNAL_TOKEN"))
	return &PracticeSession{account: account, rdb: rdb, verifyURL: verifyURL}
}

func (s *PracticeSession) Verify(r *http.Request) (int64, ErrorCode) {
	if s.local {
		values := r.Header.Values("X-User-Id")
		if len(values) == 1 {
			uid, err := strconv.ParseInt(values[0], 10, 64)
			if err == nil && uid > 0 {
				return uid, ""
			}
		}
		return 0, CodeSessionInvalid
	}

	values := r.Header.Values("Authorization")
	if len(values) != 1 {
		return 0, CodeSessionInvalid
	}
	scheme, token, _ := strings.Cut(values[0], " ")
	if !strings.EqualFold(scheme, "Bearer") || token == "" || strings.ContainsAny(token, " \r\n\t,") {
		return 0, CodeSessionInvalid
	}
	if s.account == nil {
		return 0, CodeAccountNotConfigured
	}

	ctx := r.Context()
	var key string
	if s.rdb != nil {
		key = s.cacheKey(token)
		if uid, err := s.rdb.Get(ctx, key).Int64(); err == nil && uid > 0 {
			return uid, ""
		}
	}
	uid, err := s.account.UserID(ctx, token, TraceID(ctx))
	switch {
	case errors.Is(err, mainproject.ErrInvalidSession):
		return 0, CodeSessionInvalid
	case errors.Is(err, mainproject.ErrBanned):
		return 0, CodeBanned
	case err != nil:
		return 0, CodeDependencyUnavailable
	}
	if s.rdb != nil {
		_ = s.rdb.Set(ctx, key, uid, practiceSessionTTL).Err()
	}
	return uid, ""
}

func (s *PracticeSession) cacheKey(token string) string {
	digest := sha256.Sum256([]byte(s.verifyURL + "\x00" + token))
	return "fp:practice:session:" + hex.EncodeToString(digest[:])
}
