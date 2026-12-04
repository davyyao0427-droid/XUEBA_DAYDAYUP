#!/bin/sh
# Run from any directory. The test creates, migrates and drops its own database.
set -eu
: "${FUN_MIGRATION_TEST_ADMIN_DSN:?Set the task 00 local PostgreSQL admin DSN first}"
cd "$(dirname "$0")/.."
export GOTOOLCHAIN=local GOFLAGS=-mod=readonly
exec go test -count=1 -v -run '^Test21FreshDatabaseJourney$' ./cmd/profile-api
