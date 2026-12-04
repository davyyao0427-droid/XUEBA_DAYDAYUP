// Package mainproject connects game services to the App's private API.
package mainproject

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"xueba.local/server/internal/platform/log"
)

var (
	ErrTimeout     = errors.New("main project timeout")
	ErrUnavailable = errors.New("main project unavailable")
	ErrRejected    = errors.New("main project rejected request")
	ErrBadResponse = errors.New("invalid main project response")
)

// RejectedError preserves the HTTP status without including downstream text,
// which can contain account credentials or the learner's answer.
type RejectedError struct{ StatusCode int }

func (e *RejectedError) Error() string { return fmt.Sprintf("%s (HTTP %d)", ErrRejected, e.StatusCode) }
func (e *RejectedError) Unwrap() error { return ErrRejected }

type Client struct {
	base          *url.URL
	internalToken string
}

const (
	requestTimeout   = 3 * time.Second
	maxResponseBytes = 1 << 20
)

func NewClient(baseURL, internalToken string) (*Client, error) {
	// A missing host is supported while the forest is running locally.
	if baseURL == "" && internalToken == "" {
		return &Client{}, nil
	}
	base, err := url.Parse(baseURL)
	if err != nil || (base.Scheme != "https" && base.Scheme != "http") || base.Host == "" || base.User != nil || base.RawQuery != "" || base.Fragment != "" || strings.TrimSpace(internalToken) == "" {
		return nil, errors.New("configure FUN_MAIN_BASE_URL and FUN_MAIN_INTERNAL_TOKEN together")
	}
	return &Client{base: base.JoinPath("internal/game"), internalToken: internalToken}, nil
}

var privateHTTP = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// post sends one request to the account service.
func (c *Client) post(ctx context.Context, path, session, requestID string, value any, timeout time.Duration) ([]byte, int, error) {
	if c.base == nil {
		return nil, 0, ErrUnavailable
	}
	return postURL(ctx, c.base.JoinPath(path), path, c.internalToken, session, requestID, value, timeout)
}

func postURL(ctx context.Context, endpoint *url.URL, operation, internalToken, session, requestID string, value any, timeout time.Duration) ([]byte, int, error) {
	body, err := json.Marshal(value)
	if err != nil {
		return nil, 0, err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint.String(), bytes.NewReader(body))
	if err != nil {
		return nil, 0, ErrUnavailable
	}
	req.Header.Set("Content-Type", "application/json")
	if internalToken != "" {
		req.Header.Set("X-Internal-Token", internalToken)
	}
	if session != "" {
		req.Header.Set("Authorization", "Bearer "+session)
	}
	if requestID != "" {
		req.Header.Set("X-Request-Id", requestID)
	}
	resp, err := privateHTTP.Do(req)
	if err != nil {
		log.Warn("主项目请求未完成", "trace_id", requestID, "operation", operation)
		return nil, 0, ioError(ctx, err)
	}
	defer resp.Body.Close()
	status := resp.StatusCode
	log.Info("主项目请求", "trace_id", requestID, "operation", operation, "status", status)
	if status >= 400 && status < 500 {
		return nil, status, &RejectedError{StatusCode: status}
	}
	if status != http.StatusOK && status != http.StatusNoContent {
		return nil, status, ErrUnavailable
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil {
		return nil, status, ioError(ctx, err)
	}
	if len(data) > maxResponseBytes {
		return nil, status, ErrBadResponse
	}
	return data, status, nil
}

func ioError(ctx context.Context, err error) error {
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return ErrTimeout
	}
	if errors.Is(ctx.Err(), context.Canceled) {
		return context.Canceled
	}
	return ErrUnavailable
}
