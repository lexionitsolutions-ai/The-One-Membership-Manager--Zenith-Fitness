#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
for _attempt in {1..12}; do
 if curl -fsS http://127.0.0.1:3100/health >/dev/null && curl -fsS http://127.0.0.1:8080/server/ok >/dev/null && docker compose exec -T postgres pg_isready -U postgres -d evogo_auth >/dev/null; then
  echo "Processes and provider database are healthy. Licence, pairing and production approval are separate checks."
  exit 0
 fi
 sleep 5
done
echo "A service is not healthy. Run docker compose ps and docker compose logs --tail 100."
exit 1
