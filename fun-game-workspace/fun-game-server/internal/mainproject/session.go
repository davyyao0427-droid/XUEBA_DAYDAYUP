package mainproject

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

var (
	ErrInvalidSession = errors.New("invalid session")
	ErrBanned         = errors.New("account banned")
)

type Session struct {
	UserID int64  `json:"user_id"`
	Grade  int    `json:"grade"`
	Region string `json:"region"`
	Banned bool   `json:"banned"`
}

func (c *Client) VerifySession(ctx context.Context, session, requestID string) (Session, error) {
	return c.session(ctx, session, requestID, true)
}

func (c *Client) session(ctx context.Context, session, requestID string, requireProfile bool) (Session, error) {
	if session == "" || strings.ContainsAny(session, " \t\r\n") {
		return Session{}, ErrInvalidSession
	}
	body, status, err := c.post(ctx, "session", session, requestID, struct{}{}, requestTimeout)
	return sessionResult(body, status, err, requireProfile)
}

func sessionResult(body []byte, status int, err error, requireProfile bool) (Session, error) {
	if err != nil {
		switch status {
		case http.StatusUnauthorized:
			return Session{}, errors.Join(ErrInvalidSession, err)
		case http.StatusForbidden:
			return Session{}, errors.Join(ErrBanned, err)
		}
		return Session{}, err
	}
	var reply struct {
		ID     json.Number `json:"user_id"`
		Grade  *int        `json:"grade"`
		Region string      `json:"region"`
		Banned *bool       `json:"banned"`
	}
	if json.Unmarshal(body, &reply) != nil || reply.Banned == nil {
		return Session{}, ErrBadResponse
	}
	id, err := reply.ID.Int64()
	if err != nil || id <= 0 {
		return Session{}, ErrBadResponse
	}
	result := Session{UserID: id, Region: reply.Region, Banned: *reply.Banned}
	if result.Banned {
		return result, ErrBanned
	}
	if requireProfile && (reply.Grade == nil || strings.TrimSpace(reply.Region) == "") {
		return Session{}, ErrBadResponse
	}
	if reply.Grade != nil {
		result.Grade = *reply.Grade
	}
	return result, nil
}

// Sessions is the forest v1 identity-only adapter; that contract also accepts
// replies from hosts that do not yet supply grade or region.
type Sessions struct{ client *Client }

func NewSessions(baseURL, internalToken string) (*Sessions, error) {
	c, err := NewClient(baseURL, internalToken)
	if err != nil {
		return nil, err
	}
	return &Sessions{client: c}, nil
}

func (s *Sessions) UserID(ctx context.Context, session, requestID string) (int64, error) {
	result, err := s.client.session(ctx, session, requestID, false)
	if err != nil && !errors.Is(err, ErrInvalidSession) && !errors.Is(err, ErrBanned) {
		return 0, ErrUnavailable
	}
	if err != nil {
		return 0, err
	}
	return result.UserID, nil
}
