#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ -f .env ]] || { echo "Run python3 scripts/prepare-env.py first."; exit 1; }
docker compose config --quiet
previous=$(docker compose images -q agent | head -n 1)
[[ -z "$previous" ]] || printf '%s\n' "$previous" > .previous-agent-image
docker compose run --rm --no-deps --build agent node -e "require('./src/config').config(); console.log('Agent configuration validated')"
docker compose pull postgres evolution-go
docker compose up -d --build
if ! bash scripts/health-check.sh; then
 echo "Health check failed. Persistent volumes were preserved."
 if [[ -n "$previous" ]]; then
  docker tag "$previous" "zenith-whatsapp-agent:${AGENT_TAG:-local}"
  docker compose up -d --no-build agent
  echo "Restored previous agent image. Check provider/database status separately."
 fi
 exit 1
fi
docker compose ps
echo "Services started. Licence activation and secondary-number testing are still required."
