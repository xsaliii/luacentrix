#!/usr/bin/env bash
set -euo pipefail
DB_PATH="${DATABASE_PATH:-/var/lib/luacentrix/luacentrix.db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/luacentrix}"
UPLOAD_DIR="${TICKET_UPLOAD_DIR:-$(dirname "$DB_PATH")/ticket-files}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
stamp="$(date +%Y%m%d-%H%M%S)"
sqlite3 "$DB_PATH" ".backup '$BACKUP_DIR/db-$stamp.sqlite'"
if [ -d "$UPLOAD_DIR" ]; then
  tar -czf "$BACKUP_DIR/files-$stamp.tar.gz" -C "$(dirname "$UPLOAD_DIR")" "$(basename "$UPLOAD_DIR")" 2>/dev/null || true
fi
find "$BACKUP_DIR" -type f -mtime "+$RETENTION_DAYS" -delete
echo "backup complete: $BACKUP_DIR (db-$stamp.sqlite)"
echo "restore: systemctl stop luacentrix && cp $BACKUP_DIR/db-<stamp>.sqlite $DB_PATH && systemctl start luacentrix"
