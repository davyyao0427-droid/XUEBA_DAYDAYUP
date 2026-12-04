// Package id generates opaque IDs for sprites, practice sessions and runs.
package id

import (
	"crypto/rand"
	"encoding/hex"
)

// New returns a cryptographically random 128-bit ID in lowercase hexadecimal.
func New() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}
