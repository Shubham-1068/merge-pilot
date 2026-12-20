#!/usr/bin/env bash
set -euo pipefail

export DATA_DIR="${DATA_DIR:-/var/data}"
export PGDATA="${PGDATA:-$DATA_DIR/postgres}"
export REDIS_DATA="${REDIS_DATA:-$DATA_DIR/redis}"
export DATABASE_URL="${DATABASE_URL:-postgres://mergepilot:mergepilot@127.0.0.1:5432/mergepilot}"
export REDIS_URL="${REDIS_URL:-redis://127.0.0.1:6379}"
export HOST="${HOST:-0.0.0.0}"
export PORT="${PORT:-10000}"            # Render public port
export BACKEND_PORT="${BACKEND_PORT:-3000}"
export FRONTEND_PORT="${FRONTEND_PORT:-3001}"
export BACKEND_API_URL="${BACKEND_API_URL:-http://127.0.0.1:${BACKEND_PORT}}"
export AUTH_GITHUB_CALLBACK_URL="${AUTH_GITHUB_CALLBACK_URL:-}"
export NEXT_PUBLIC_ENABLE_MOCK_API="${NEXT_PUBLIC_ENABLE_MOCK_API:-false}"
export NODE_ENV="${NODE_ENV:-production}"

PG_BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -n1)"
if [ -z "$PG_BIN" ]; then
  echo "[error] PostgreSQL binaries not found" >&2
  exit 1
fi
export PATH="$PG_BIN:$PATH"

mkdir -p "$PGDATA" "$REDIS_DATA"

# init postgres if needed
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "[init] initializing postgres"
  chown -R postgres:postgres "$DATA_DIR"
  su -s /bin/bash postgres -c "initdb -D '$PGDATA' --auth=trust --encoding=UTF8"
  echo "host all all 127.0.0.1/32 trust" >> "$PGDATA/pg_hba.conf"
  echo "host all all ::1/128 trust" >> "$PGDATA/pg_hba.conf"
  echo "listen_addresses='127.0.0.1'" >> "$PGDATA/postgresql.conf"
  echo "port=5432" >> "$PGDATA/postgresql.conf"
  su -s /bin/bash postgres -c "pg_ctl -D '$PGDATA' -w start"
  su -s /bin/bash postgres -c "psql -v ON_ERROR_STOP=1 --username postgres <<'SQL'
CREATE USER mergepilot WITH PASSWORD 'mergepilot';
CREATE DATABASE mergepilot OWNER mergepilot;
GRANT ALL PRIVILEGES ON DATABASE mergepilot TO mergepilot;
SQL"
  su -s /bin/bash postgres -c "pg_ctl -D '$PGDATA' -m fast -w stop"
fi

chown -R postgres:postgres "$PGDATA" "$REDIS_DATA"

echo "[start] redis"
redis-server --dir "$REDIS_DATA" --appendonly yes --save 60 1 --bind 127.0.0.1 --port 6379 &

echo "[start] postgres"
su -s /bin/bash postgres -c "postgres -D '$PGDATA' -c listen_addresses=127.0.0.1 -c port=5432" &

# wait for postgres
echo "[wait] postgres"
for i in $(seq 1 60); do
  if su -s /bin/bash postgres -c "pg_isready -h 127.0.0.1 -p 5432 -d postgres" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo "[migrate] schema"
cd /app/backend
node dist/src/adapters/persistence/migrate.js

# start backend API + worker
echo "[start] backend api"
cd /app/backend
HOST=127.0.0.1 PORT="$BACKEND_PORT" node dist/src/api/server.js &
API_PID=$!

echo "[start] worker"
cd /app/backend
node dist/src/workers/worker.js &
WORKER_PID=$!

# start frontend on public Render PORT
echo "[start] frontend"
cd /app/frontend
HOSTNAME=0.0.0.0 PORT="$PORT" BACKEND_API_URL="$BACKEND_API_URL" NODE_ENV=production node_modules/.bin/next start -H 0.0.0.0 -p "$PORT" &
WEB_PID=$!

term() {
  echo "[stop] shutting down"
  kill -TERM "$WEB_PID" "$WORKER_PID" "$API_PID" 2>/dev/null || true
  su -s /bin/bash postgres -c "pg_ctl -D '$PGDATA' -m fast stop" 2>/dev/null || true
  redis-cli -h 127.0.0.1 shutdown nosave 2>/dev/null || true
}
trap term SIGTERM SIGINT

# wait on main process
wait -n "$WEB_PID" "$API_PID" "$WORKER_PID"
STATUS=$?
term
wait || true
exit $STATUS
