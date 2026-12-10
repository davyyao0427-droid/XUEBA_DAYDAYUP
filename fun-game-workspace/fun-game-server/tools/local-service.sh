#!/bin/sh
# Start a local API + plaza-server backed by a persistent database, launch an
# individual service binary, or run the full test suite on a disposable stack.
set -eu
cd "$(dirname "$0")/.."
export GOWORK=off GOTOOLCHAIN=local

mode=${1:-start}
case "$mode" in
    plaza-server|profile-api)
        export PLAZA_INTERNAL_TOKEN="${PLAZA_INTERNAL_TOKEN-local-plaza-test-only}"
        if [ "$mode" = plaza-server ]; then
            export PLAZA_WS_ADDR="${PLAZA_WS_ADDR:-127.0.0.1:8090}"
            export PLAZA_ADMIN_ADDR="${PLAZA_ADMIN_ADDR:-127.0.0.1:8091}"
        else
            export FUN_ENV=local FUN_AUTH_MODE="${FUN_AUTH_MODE:-dev-header}"
        fi
        bin_dir=${LOCAL_SERVICE_BIN_DIR:-"$PWD/bin"}
        mkdir -p "$bin_dir"
        go build -mod=readonly -o "$bin_dir/$mode" "./cmd/$mode"
        exec "$bin_dir/$mode"
        ;;
    start|stop) ;;
    test) shift ;;
    *) echo "Usage: $0 start|stop|plaza-server|profile-api|test [-race] [-count=1] [-json]" >&2; exit 2 ;;
esac

export GOFLAGS=-mod=readonly
docker_host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
case "$docker_host" in unix://*|npipe://*) ;; *) echo "Select a local Docker context first." >&2; exit 2 ;; esac
unset DOCKER_CONTEXT
export DOCKER_HOST="$docker_host"
umask 077
work=$(mktemp -d)
project=xueba-daydayup-local
cleanup_test=false
api_pid=
plaza_pid=
account_pid=
compose() { docker compose -f compose.yaml -p "$project" "$@"; }
cleanup() {
    result=$?
    trap - EXIT
    if [ -n "$plaza_pid" ]; then kill "$plaza_pid" 2>/dev/null || :; wait "$plaza_pid" 2>/dev/null || :; fi
    if [ -n "$api_pid" ]; then kill "$api_pid" 2>/dev/null || :; wait "$api_pid" 2>/dev/null || :; fi
    if [ -n "$account_pid" ]; then kill "$account_pid" 2>/dev/null || :; wait "$account_pid" 2>/dev/null || :; fi
    if [ "$cleanup_test" = true ]; then compose down --volumes >/dev/null || result=1; fi
    rm -rf -- "$work" || result=1
    exit "$result"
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
export FUN_REDIS_ADDR FUN_REDIS_DB=0 FUN_ENV=local FUN_AUTH_MODE=dev-header FUN_LISTEN_HOST=127.0.0.1
export FUN_PORT=${FUN_PORT:-8081}
unset ACCOUNT_VERIFY_URL FUN_EXPLORE_SYNC_TOKEN FUN_PRACTICE_CONFIG
go run ./cmd/migrate up >&2
if [ "$mode" != test ]; then
    go run ./cmd/import-content config/content/example-textbook.json >&2
fi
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
    export PLAZA_INTERNAL_TOKEN="${PLAZA_INTERNAL_TOKEN-local-plaza-test-only}"
    export FUN_MIGRATION_TEST_ADMIN_DSN="$FUN_PG_DSN" FUN_PROFILE_TEST_PG_DSN="$FUN_PG_DSN" FUN_EXPLORE_TEST_PG_DSN="$FUN_PG_DSN"
    export FUN_PROFILE_TEST_REDIS_ADDR="$FUN_REDIS_ADDR" FUN_PROFILE_TEST_STUB_URL="$FUN_MAIN_BASE_URL"
    unset FUN_MAIN_BASE_URL FUN_MAIN_INTERNAL_TOKEN
    go build ./...
    LOCAL_SERVICE_BIN_DIR="$work/bin" python3 -I tools/test_plaza01_local.py >&2
    rc=0
    go test -count=1 -json "$@" ./... >"$work/tests.json" || rc=$?
    python3 - "$work/tests.json" "$@" <<'PY'
import json
import sys

raw = "-json" in sys.argv[2:]
skips = []
passed = 0
with open(sys.argv[1]) as events:
    for line in events:
        event = json.loads(line)
        if raw:
            sys.stdout.write(line)
        elif event.get("Action") in ("output", "build-output"):
            sys.stdout.write(event.get("Output", ""))
        test = event.get("Test")
        if event.get("Action") == "skip" and test:
            skips.append(f"{event['Package']}.{test}")
        if event.get("Action") == "pass" and test:
            passed += 1
if skips:
    sys.exit("Skipped tests detected: " + ", ".join(skips))
if not passed:
    sys.exit("No tests executed")
PY
    exit "$rc"
else
    export PLAZA_INTERNAL_TOKEN="${PLAZA_INTERNAL_TOKEN:-$(random_hex)}"
    export PLAZA_WS_ADDR="${PLAZA_WS_ADDR:-127.0.0.1:8090}"
    export PLAZA_ADMIN_ADDR="${PLAZA_ADMIN_ADDR:-127.0.0.1:8091}"
    export PLAZA_PROFILE_API_URL="${PLAZA_PROFILE_API_URL:-http://127.0.0.1:$FUN_PORT}"
    go build -o "$work/profile-api" ./cmd/profile-api
    go build -o "$work/plaza-server" ./cmd/plaza-server
    "$work/profile-api" &
    api_pid=$!
    "$work/plaza-server" &
    plaza_pid=$!
    echo "Local API: http://127.0.0.1:$FUN_PORT/readyz | Plaza WS: ws://$PLAZA_WS_ADDR/plaza/ws"
    wait "$api_pid"
fi
