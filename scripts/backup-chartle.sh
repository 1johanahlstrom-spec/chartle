#!/bin/bash
# =========================================================
# Säkerhetskopiering av Chartles leaderboard-databas
#
# Volymen chartle_data är den ENDA kopian av allas resultat. Pusslen är
# statiska och ligger i git — den här databasen gör det inte.
#
# VIKTIGT: kopiera INTE bara /data/chartle.db med `docker cp`. API:t kör
# SQLite i WAL-läge, så färska inskick ligger i chartle.db-wal och flyttas
# in i huvudfilen först senare. En kopia av bara huvudfilen kan sakna de
# senaste dagarnas resultat.
#
# VACUUM INTO läser huvudfilen OCH WAL-filen och skriver en konsistent
# ögonblicksbild medan API:t kör.
#
# Körs manuellt:   ./scripts/backup-chartle.sh
# Offsite (valfritt): OFFSITE_TARGET="user@backup-host:/backups/chartle/" ./scripts/backup-chartle.sh
# Körs varje natt: crontab -e  ->
#   0 2 * * * /home/betong/chartle/scripts/backup-chartle.sh >> /home/betong/backup-chartle.log 2>&1
# =========================================================

set -euo pipefail          # avbryt vid minsta fel, även i en pipe
umask 077                  # backupen innehåller player_id-UUID:n — aldrig världsläsbar

REPOROT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPOROT"             # cron startar inte nödvändigtvis i projektkatalogen

MAL="${MAL:-$HOME/chartle-backup}"
BEHALL="${BEHALL:-14}"     # antal backuper att spara
OFFSITE_TARGET="${OFFSITE_TARGET:-}"

if ! [[ "$BEHALL" =~ ^[1-9][0-9]*$ ]]; then
  echo "FEL: BEHALL måste vara ett positivt heltal (fick '$BEHALL')" >&2
  exit 2
fi

mkdir -p "$MAL"
chmod 700 -- "$MAL"

# Förhindra att en manuell backup och nattens cron-jobb krockar på /data.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$MAL/.backup.lock"
  if ! flock -w 30 9; then
    echo "FEL: en annan backup pågår redan." >&2
    exit 1
  fi
fi

FIL="$MAL/chartle-$(date +%F-%H%M%S).db"
TMP_IN_CONTAINER="/data/backup-$$.db"
KOPIERAD=0

cleanup() {
  docker compose exec -T --user chartle api rm -f "$TMP_IN_CONTAINER" >/dev/null 2>&1 || true
  if [[ "$KOPIERAD" -eq 0 ]]; then rm -f -- "$FIL"; fi
}
trap cleanup EXIT

# Kontrollera att containern faktiskt kör – annars blir felet kryptiskt.
if [[ -z "$(docker compose ps --status running -q api)" ]]; then
  echo "FEL: API-tjänsten kör inte. Starta med: docker compose up -d" >&2
  exit 1
fi

# 1. Skriv en konsistent ögonblicksbild inne i containern.
#    --user chartle, inte root: /data ägs av användaren chartle och
#    containern kör med read_only: true + no-new-privileges.
docker compose exec -T --user chartle api python - "$TMP_IN_CONTAINER" <<'PY'
import os
import sqlite3
import sys
from contextlib import closing

target = sys.argv[1]
if os.path.exists(target):
    os.remove(target)          # rester från ett avbrutet försök
with closing(sqlite3.connect("/data/chartle.db", timeout=10)) as db:
    db.execute("PRAGMA busy_timeout = 10000")
    db.execute("VACUUM INTO ?", (target,))
PY

# 2. Hämta ut den, begränsa läsrättigheter (innehåller player_id-UUID:n) och städa.
docker compose cp "api:${TMP_IN_CONTAINER}" "$FIL"
chmod 600 -- "$FIL"
docker compose exec -T --user chartle api rm -f "$TMP_IN_CONTAINER"

# 3. Verifiera att backupen går att läsa. En backup man aldrig provat
#    är en gissning, inte en backup.
ANTAL=$(python3 - "$FIL" <<'PY'
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

uri = Path(sys.argv[1]).resolve().as_uri() + "?mode=ro"
with closing(sqlite3.connect(uri, uri=True)) as db:
    result = db.execute("PRAGMA integrity_check").fetchone()[0]
    if result != "ok":
        raise SystemExit(f"integrity_check misslyckades: {result}")
    print(db.execute("SELECT count(*) FROM scores").fetchone()[0])
PY
)
KOPIERAD=1

# 4. Valfri offsite-kopia (skyddar mot diskhaveri på servern).
if [[ -n "$OFFSITE_TARGET" ]]; then
  rsync -az -- "$FIL" "$OFFSITE_TARGET"
fi

# 5. Rotera: behåll de senaste, radera äldre.
mapfile -d '' BACKUPER < <(find "$MAL" -maxdepth 1 -type f -name 'chartle-*.db' -printf '%T@ %p\0' | sort -zrn)
for post in "${BACKUPER[@]:BEHALL}"; do
  rm -f -- "${post#* }"
done

# 6. Rör kvittofilen – SIST, så att den bara uppdateras när hela kedjan
#    gick igenom (ögonblicksbild, uthämtning, verifiering, offsite, rotation).
touch "$MAL/.senast-lyckad"

echo "Backup klar: $FIL ($(du -h "$FIL" | cut -f1), $ANTAL resultat)"
