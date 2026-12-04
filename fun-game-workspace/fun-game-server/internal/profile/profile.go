// Package profile manages student learning profiles, onboarding, and feedback.
package profile

import (
	"errors"
	"unicode/utf8"
)

var ErrNotFound = errors.New("NOT_FOUND")

func validNicknameLength(nickname string) bool {
	n := utf8.RuneCountInString(nickname)
	return n >= 1 && n <= 12
}
