#!/usr/bin/env bash
# Säker återställning av leaderboarden. Gör inget utan --apply.
set -euo pipefail

if [[ $# -lt 1 || $# -gt 3 ]]; then
  echo "Användning: $0 BACKUP.db [--apply [--no-backup]]" >&2
  exit 2
fi

APPLY=0
SKIP_BACKUP=0
for arg in "${@:2}"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --no-backup) SKIP_BACKUP=1 ;;
    *)
      echo "Okänd flagga: $arg" >&2
      echo "Användning: $0 BACKUP.db [--apply [--no-backup]]" >&2
      exit 2
      ;;
  esac
done

KALLA="$(realpath "$1")"
if [[ ! -f "$KALLA" ]]; then
  echo "FEL: backupen finns inte: $KALLA" >&2
  exit 1
fi

python3 - "$KALLA" <<'PY'
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

uri = Path(sys.argv[1]).resolve().as_uri() + "?mode=ro"
with closing(sqlite3.connect(uri, uri=True)) as db:
    result = db.execute("PRAGMA integrity_check").fetchone()[0]
    if result != "ok":
        raise SystemExit(f"FEL: integrity_check misslyckades: {result}")
    cols = {row[1] for row in db.execute("PRAGMA table_info(scores)").fetchall()}
    required = {"day", "player_id", "name", "day_r"}
    if not required.issubset(cols):
        raise SystemExit(f"FEL: scores-tabellen saknar kolumner: {sorted(required - cols)}")
    count = db.execute("SELECT count(*) FROM scores").fetchone()[0]
    print(f"{count} resultat verifierade")
PY

if [[ "$APPLY" -eq 0 ]]; then
  echo "Torrkörning klar. Kör samma kommando med --apply för att återställa."
  exit 0
fi

REPOROT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPOROT"
STAMP="$(date +%F-%H%M%S)"

# Ta en säkerhetskopia av nuvarande databas innan vi skriver över den (om API:t kör).
if [[ "$SKIP_BACKUP" -eq 0 && -n "$(docker compose ps --status running -q api)" ]]; then
  echo "Tar säkerhetskopia av nuvarande databas före återställning…"
  "$REPOROT/scripts/backup-chartle.sh"
fi

# API:t måste tillbaka även om återställningen misslyckas mitt i — annars står
# hela spelet utan leaderboard tills någon tittar till servern.
RESTARTED=0
cleanup() {
  if [[ "$RESTARTED" -eq 1 ]]; then
    docker compose start api >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

docker compose stop api
RESTARTED=1

# Strömma backupen via stdin in i containerns /tmp (tmpfs) i stället för att
# bind-mounta den: backup-chartle.sh sätter chmod 600 på värden, och containern
# kör som non-root-användaren chartle (annat UID) som annars nekas läsrättighet.
# Skriv först till en temp-fil och verifiera den INNAN den nuvarande databasen rörs.
RESTORE_PY='
import os
import shutil
import sqlite3
import sys

src_tmp = "/tmp/restore-input.db"
target = "/data/chartle.db"
temp = target + ".restore"
for path in (src_tmp, temp, temp + "-wal", temp + "-shm"):
    if os.path.exists(path):
        os.remove(path)

try:
    with open(src_tmp, "wb") as handle:
        shutil.copyfileobj(sys.stdin.buffer, handle)

    source = sqlite3.connect(f"file:{src_tmp}?mode=ro", uri=True)
    destination = sqlite3.connect(temp)
    try:
        source.backup(destination)
    finally:
        destination.close()
        source.close()

    check = sqlite3.connect(temp)
    try:
        result = check.execute("PRAGMA integrity_check").fetchone()[0]
        if result != "ok":
            raise SystemExit(f"FEL: den återställda kopian är trasig: {result}")
        count = check.execute("SELECT count(*) FROM scores").fetchone()[0]
    finally:
        check.close()

    # WAL/SHM tillhör den GAMLA databasen. Ligger de kvar när den nya filen byts
    # in kan SQLite försöka spela upp gamla transaktioner mot fel databas.
    for suffix in ("-wal", "-shm"):
        path = target + suffix
        if os.path.exists(path):
            os.remove(path)
    os.replace(temp, target)
    print(f"Återställde {count} resultat")
finally:
    for path in (src_tmp, temp, temp + "-wal", temp + "-shm"):
        if os.path.exists(path):
            os.remove(path)
'
docker compose run --rm --no-deps -T api python -c "$RESTORE_PY" < "$KALLA"

docker compose start api
RESTARTED=0
trap - EXIT

PORT="${CHARTLE_PORT:-8137}"
for _ in $(seq 1 30); do
  if curl --fail --silent --show-error "http://127.0.0.1:${PORT}/api/health" >/dev/null; then
    echo "Återställning klar $STAMP. API:t svarar på /api/health."
    exit 0
  fi
  sleep 1
done

echo "FEL: API:t svarar inte efter återställningen. Loggar:" >&2
docker compose logs api >&2
exit 1
