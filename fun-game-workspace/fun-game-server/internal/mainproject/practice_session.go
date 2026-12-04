package mainproject

import (
	"context"
	"errors"
	"net/url"
)

// AccountSessions adapts daily-practice SDK sessions to the company account API.
type AccountSessions struct {
	endpoint      *url.URL
	internalToken string
}

func NewAccountSessions(endpoint, mainBaseURL, internalToken string) (*AccountSessions, error) {
	u, err := url.Parse(endpoint)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil || u.Fragment != "" {
		return nil, errors.New("invalid account verification URL")
	}
	a := &AccountSessions{endpoint: u}
	// The existing internal credential belongs only to its configured stub endpoint.
	legacy, err := NewClient(mainBaseURL, internalToken)
	if err == nil && legacy.base != nil && legacy.base.JoinPath("session").String() == u.String() {
		a.internalToken = internalToken
	}
	return a, nil
}

// UserID is the K10 request/response adapter. Until the company confirms the SDK
// contract, send the same request and accept the identity fields of the local stub.
func (a *AccountSessions) UserID(ctx context.Context, session, requestID string) (int64, error) {
	body, status, err := postURL(ctx, a.endpoint, "session", a.internalToken, session, requestID, struct{}{}, requestTimeout)
	result, err := sessionResult(body, status, err, false)
	if err != nil {
		return 0, err
	}
	return result.UserID, nil
}
