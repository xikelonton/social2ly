#!/usr/bin/env bash
# Restore a backup into the running MariaDB. DESTRUCTIVE: replaces current data.
#   ./scripts/restore.sh backups/hub-20261130T021500Z.sql.gz [--yes]
# Recommended: test restores on STAGING regularly (spec §13 RPO 24h / RTO 4h).
set -euo pipefail
cd "$(dirname "$0")/.."

file="${1:?usage: restore.sh <backup.sql.gz> [--yes]}"
[ -f "$file" ] || { echo "not found: $file" >&2; exit 1; }
if [ -f "$file.sha256" ]; then sha256sum -c "$file.sha256"; fi

if [ "${2:-}" != "--yes" ]; then
  read -r -p "This REPLACES the database with $file. Type 'restore' to continue: " ans
  [ "$ans" = "restore" ] || { echo "aborted"; exit 1; }
fi

echo "Stopping writers (api, worker, beat)…"
docker compose stop api worker beat web

docker compose exec -T mariadb sh -c \
  'mariadb -u root -p"$MARIADB_ROOT_PASSWORD" -e "DROP DATABASE IF EXISTS \`$MARIADB_DATABASE\`; CREATE DATABASE \`$MARIADB_DATABASE\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL ON \`$MARIADB_DATABASE\`.* TO \`$MARIADB_USER\`@\"%\";"'
gzip -dc "$file" | docker compose exec -T mariadb sh -c 'exec mariadb -u root -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"'

echo "Running migrations (no-op if the backup is current)…"
docker compose run --rm migrate
docker compose up -d
./scripts/smoke-test.sh
