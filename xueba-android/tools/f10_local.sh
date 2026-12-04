#!/usr/bin/env bash
# Launch an empty, loopback-backed F10 database, Redis, and the unmodified local Go profile API.
# Run this in its own terminal. Ctrl-C removes only instances created by this invocation.
set -euo pipefail
app_root="$(cd "$(dirname "$0")/.." && pwd)"
server_root="${F10_SERVER_DIR:-$app_root/../fun-game-workspace/fun-game-server}"
api_port="${F10_API_PORT:-18091}"
instance="${F10_INSTANCE:-}"
[[ "$api_port" =~ ^[0-9]{1,5}$ && "$api_port" -ge 1 && "$api_port" -le 65535 ]]
[[ -z "$instance" || "$instance" =~ ^-[0-9]+$ ]]
endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
[[ "$endpoint" == unix://* ]] || { echo "F10 requires a local Docker socket." >&2; exit 2; }
docker info >/dev/null
work="$(mktemp -d -t f10-go)"
postgres_id=""
redis_id=""
api_pid=""
cleanup() {
    if [[ -n "$api_pid" ]]; then kill "$api_pid" 2>/dev/null || true; wait "$api_pid" 2>/dev/null || true; fi
    if [[ -n "$redis_id" ]]; then docker stop "$redis_id" >/dev/null; fi
    if [[ -n "$postgres_id" ]]; then docker stop "$postgres_id" >/dev/null; fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
pg_name="f10-xueba-pg$instance"
postgres_id="$(docker run --pull=never --rm -d --name "$pg_name" -p 127.0.0.1::5432 \
    -e POSTGRES_USER=fun -e POSTGRES_DB=fun -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)"
redis_id="$(docker run --pull=never --rm -d --name "f10-xueba-redis$instance" -p 127.0.0.1::6379 redis:7-alpine)"
pg_addr="$(docker port "$postgres_id" 5432/tcp)"
export FUN_PG_DSN="postgres://fun@$pg_addr/fun?sslmode=disable"
export FUN_REDIS_ADDR="$(docker port "$redis_id" 6379/tcp)"
export FUN_ENV=local FUN_AUTH_MODE=dev-header FUN_PORT="$api_port" GOPROXY=off
unset ACCOUNT_VERIFY_URL FUN_MAIN_BASE_URL FUN_MAIN_INTERNAL_TOKEN
for _ in {1..60}; do
    if docker exec "$postgres_id" pg_isready -q -h 127.0.0.1 -U fun; then break; fi
    sleep 1
done
cd "$server_root"
go run ./cmd/migrate up
go run ./cmd/import-content config/content/example-textbook.json
go build -o "$work/profile-api" ./cmd/profile-api
"$work/profile-api" &
api_pid=$!
for _ in {1..30}; do
    kill -0 "$api_pid" 2>/dev/null || { wait "$api_pid"; exit 1; }
    if curl -fsS "http://127.0.0.1:$api_port/readyz" 2>/dev/null; then
        echo "  F10 Go service ready; use --port $api_port --database $pg_name."
        wait "$api_pid"
        exit 0
    fi
    sleep 1
done
echo "Go profile-api readiness timed out." >&2
exit 1
