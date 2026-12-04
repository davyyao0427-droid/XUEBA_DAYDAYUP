#!/bin/sh
# Start a local API backed by a persistent database, or run tests on a disposable stack.
set -eu
cd "$(dirname "$0")/.."
mode=${1:-start}
case "$mode" in start|test|stop) ;; *) echo "Usage: $0 start|test|stop" >&2; exit 2 ;; esac

export GOWORK=off GOTOOLCHAIN=local GOFLAGS=-mod=readonly
docker_host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
case "$docker_host" in unix://*|npipe://*) ;; *) echo "Select a local Docker context first." >&2; exit 2 ;; esac
umask 077
work=$(mktemp -d)
project=xueba-daydayup-local
cleanup_test=false
api_pid=
account_pid=
compose() { docker compose -f compose.yaml -p "$project" "$@"; }
cleanup() {
    if [ -n "$api_pid" ]; then kill "$api_pid" 2>/dev/null || :; wait "$api_pid" 2>/dev/null || :; fi
    if [ -n "$account_pid" ]; then kill "$account_pid" 2>/dev/null || :; wait "$account_pid" 2>/dev/null || :; fi
    if [ "$cleanup_test" = true ]; then compose down --volumes >/dev/null; fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
random_hex() { od -An -N 24 -tx1 /dev/urandom | tr -d ' \n'; }

if [ "$mode" = test ]; then
    project=xueba-test-$(random_hex | cut -c1-16)
    XUEBA_PG_PASSWORD=$(random_hex)
    cleanup_test=true
else
    if [ "$mode" = stop ]; then
        # Compose validates the file even when only stopping existing services.
        XUEBA_PG_PASSWORD=unused-for-stop
        export XUEBA_PG_PASSWORD
        compose down
        exit 0
    fi
    mkdir -p .local
    if [ ! -s .local/pg-password ]; then
        new_password=$(mktemp .local/password.XXXXXXXX)
        random_hex > "$new_password"
        ln "$new_password" .local/pg-password 2>/dev/null || :
        rm "$new_password"
    fi
    XUEBA_PG_PASSWORD=$(cat .local/pg-password)
fi
export XUEBA_PG_PASSWORD
compose up -d --wait
pg_addr=$(compose port db 5432)
export FUN_PG_DSN="postgres://xueba:$XUEBA_PG_PASSWORD@$pg_addr/xueba?sslmode=disable"
FUN_REDIS_ADDR=$(compose port redis 6379)
export FUN_REDIS_ADDR FUN_REDIS_DB=0 FUN_ENV=local FUN_LISTEN_HOST=127.0.0.1
export FUN_PORT=${FUN_PORT:-8081}
unset ACCOUNT_VERIFY_URL FUN_EXPLORE_SYNC_TOKEN FUN_PRACTICE_CONFIG
go run ./cmd/migrate up
go run ./cmd/import-content config/content/example-textbook.json
go build -o "$work/local-account" ./cmd/local-account
if [ "$mode" = test ]; then
    FUN_MAIN_INTERNAL_TOKEN=test-profile-06
else
    FUN_MAIN_INTERNAL_TOKEN=$(random_hex)
fi
export FUN_MAIN_INTERNAL_TOKEN
"$work/local-account" > "$work/account-url" &
account_pid=$!
attempts=0
while [ ! -s "$work/account-url" ]; do
    kill -0 "$account_pid" || exit 1
    attempts=$((attempts + 1))
    [ "$attempts" -lt 80 ] || { echo "Local account service did not start." >&2; exit 1; }
    sleep 0.1
done
FUN_MAIN_BASE_URL=$(cat "$work/account-url")
export FUN_MAIN_BASE_URL
if [ "$mode" = test ]; then
    export FUN_MIGRATION_TEST_ADMIN_DSN="$FUN_PG_DSN" FUN_PROFILE_TEST_PG_DSN="$FUN_PG_DSN" FUN_EXPLORE_TEST_PG_DSN="$FUN_PG_DSN"
    export FUN_PROFILE_TEST_REDIS_ADDR="$FUN_REDIS_ADDR" FUN_PROFILE_TEST_STUB_URL="$FUN_MAIN_BASE_URL"
    go build ./...
    go test -count=1 ./...
else
    go build -o "$work/profile-api" ./cmd/profile-api
    "$work/profile-api" &
    api_pid=$!
    echo "Local API: http://127.0.0.1:$FUN_PORT/readyz"
    wait "$api_pid"
fi
