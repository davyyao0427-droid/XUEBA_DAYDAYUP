#!/bin/sh
# From any directory: provision local PostgreSQL and Redis, run the live
# journey from an empty database, and remove the processes and containers.
set -eu
cd "$(dirname "$0")/.."
exec tools/local-service.sh test -v -run '^TestPlaza05FreshDatabaseJourney$'
