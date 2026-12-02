#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${BACKUP_PASSPHRASE_FILE:?Set a protected passphrase file outside the backup directory}"
[[ -s "$BACKUP_PASSPHRASE_FILE" ]] || { echo "Passphrase file missing"; exit 1; }
install -d -m 0700 backups
staging=$(mktemp -d -t zenith-wa-XXXXXXXX)
running=$(docker compose ps --status running --services | grep -E '^(agent|evolution-go)$' || true)
cleanup(){
 python3 -c 'import pathlib,shutil,sys; p=pathlib.Path(sys.argv[1]).resolve(); assert p.parent==pathlib.Path("/tmp") and p.name.startswith("zenith-wa-"); shutil.rmtree(p)' "$staging"
 for service in $running; do docker compose start "$service" >/dev/null; done
}
trap cleanup EXIT
for service in $running; do docker compose stop "$service"; done
docker compose exec -T postgres pg_dump -U postgres -d evogo_auth -Fc > "$staging/auth.dump"
docker compose exec -T postgres pg_dump -U postgres -d evogo_users -Fc > "$staging/users.dump"
docker compose run --rm --no-deps --entrypoint tar evolution-go -czf - -C /app dbdata > "$staging/session-data.tgz"
docker compose run --rm --no-deps --entrypoint tar agent -czf - -C /app inbox > "$staging/inbox-data.tgz"
cp .env docker-compose.yml "$staging/"
file="backups/zenith-$(date -u +%Y%m%dT%H%M%SZ).tar.gpg"
tar -C "$staging" -czf - .env docker-compose.yml auth.dump users.dump session-data.tgz inbox-data.tgz |
 gpg --batch --yes --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" --symmetric --cipher-algo AES256 --output "$file"
echo "Encrypted backup saved: $file. Copy it to storage independent of this server."
