#!/usr/bin/env bash
# Daily MariaDB logical backup with retention (spec §13: daily, 14 days).
# Cron example (as a user in the docker group):
#   15 2 * * * cd /opt/2ly-marketing-hub && ./scripts/backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
ts="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/hub-$ts.sql.gz"

# Credentials stay inside the container (read from its own env); nothing is printed.
docker compose exec -T mariadb sh -c \
  'exec mariadb-dump --single-transaction --quick --routines --triggers --default-character-set=utf8mb4 \
     -u root -p"$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"' | gzip -9 > "$out.tmp"
mv "$out.tmp" "$out"
chmod 600 "$out"
sha256sum "$out" > "$out.sha256"

# Sanity check: the dump must contain the alembic version table.
if ! gzip -dc "$out" | grep -q "CREATE TABLE \`alembic_version\`"; then
  echo "ERROR: backup $out looks incomplete" >&2
  exit 1
fi

find "$BACKUP_DIR" -name 'hub-*.sql.gz*' -mtime +"$RETENTION_DAYS" -delete
echo "OK $out ($(du -h "$out" | cut -f1))"
