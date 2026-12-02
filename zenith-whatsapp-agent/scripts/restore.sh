#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ ${2:-} == --confirm-restore ]] || { echo "Usage: BACKUP_PASSPHRASE_FILE=/protected/file bash scripts/restore.sh backup.tar.gpg --confirm-restore"; exit 1; }
: "${BACKUP_PASSPHRASE_FILE:?Set the backup passphrase file}"
backup=$(realpath "$1")
staging=$(mktemp -d -t zenith-wa-XXXXXXXX)
cleanup(){ python3 -c 'import pathlib,shutil,sys; p=pathlib.Path(sys.argv[1]).resolve(); assert p.parent==pathlib.Path("/tmp") and p.name.startswith("zenith-wa-"); shutil.rmtree(p)' "$staging"; }
trap cleanup EXIT
gpg --batch --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" --decrypt "$backup" > "$staging/archive.tar.gz"
while IFS= read -r entry; do
 case "$entry" in .env|docker-compose.yml|auth.dump|users.dump|session-data.tgz|inbox-data.tgz) ;; *) echo "Unexpected archive entry; aborted"; exit 1;; esac
done < <(tar -tzf "$staging/archive.tar.gz")
tar -xzf "$staging/archive.tar.gz" -C "$staging" --no-same-owner
if [[ -f .env ]] && ! cmp -s .env "$staging/.env"; then
 echo "Existing configuration differs. Use a fresh recovery directory or compare it manually; nothing was overwritten."
 exit 1
fi
[[ -f .env ]] || cp "$staging/.env" .env
[[ -f docker-compose.yml ]] || cp "$staging/docker-compose.yml" docker-compose.yml
chmod 600 .env
while IFS= read -r entry; do
 [[ "$entry" == dbdata* && "$entry" != *..* && "$entry" != /* ]] || { echo "Invalid session archive"; exit 1; }
done < <(tar -tzf "$staging/session-data.tgz")
while IFS= read -r entry; do
 [[ "$entry" == inbox* && "$entry" != *..* && "$entry" != /* ]] || { echo "Invalid inbox archive"; exit 1; }
done < <(tar -tzf "$staging/inbox-data.tgz")
docker compose stop agent evolution-go
docker compose up -d postgres
for _attempt in {1..12}; do docker compose exec -T postgres pg_isready -U postgres -d evogo_auth >/dev/null && break; sleep 5; done
for database in evogo_auth evogo_users; do
 count=$(docker compose exec -T postgres psql -U postgres -d "$database" -Atc "select count(*) from pg_tables where schemaname='public'")
 [[ "$count" == 0 ]] || { echo "Provider database is not empty. Use a fresh host/project; no data was overwritten."; exit 1; }
done
docker compose exec -T postgres pg_restore -U postgres -d evogo_auth --exit-on-error --no-owner < "$staging/auth.dump"
docker compose exec -T postgres pg_restore -U postgres -d evogo_users --exit-on-error --no-owner < "$staging/users.dump"
docker compose run --rm --no-deps --entrypoint tar evolution-go -xzf - -C /app < "$staging/session-data.tgz"
docker compose run --rm --no-deps --entrypoint tar agent -xzf - -C /app < "$staging/inbox-data.tgz"
docker compose up -d --build
bash scripts/health-check.sh
echo "Provider data restored. Check licence, session and paused queue in the portal before resuming."
