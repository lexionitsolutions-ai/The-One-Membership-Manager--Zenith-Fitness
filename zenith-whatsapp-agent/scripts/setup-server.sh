#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ $EUID -eq 0 ]] || { echo "Run with sudo on the target Ubuntu server."; exit 1; }
# shellcheck source=/dev/null
source /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" =~ ^(22.04|24.04|26.04)$ ]] || { echo "Use Ubuntu LTS 22.04, 24.04 or 26.04."; exit 1; }
arch=$(dpkg --print-architecture)
[[ "$arch" == arm64 || "$arch" == amd64 ]] || { echo "Unsupported architecture: $arch"; exit 1; }
apt-get update
apt-get install -y ca-certificates curl gnupg python3 ufw
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
 install -m 0755 -d /etc/apt/keyrings
 [[ -s /etc/apt/keyrings/docker.asc ]] || curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
 chmod a+r /etc/apt/keyrings/docker.asc
 if [[ ! -f /etc/apt/sources.list.d/docker.sources ]]; then
  cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $arch
Signed-By: /etc/apt/keyrings/docker.asc
EOF
 fi
 apt-get update
 apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker
timedatectl set-timezone Asia/Kolkata
# Preserve all existing rules and permit the actual SSH port first.
ssh_connection=${SSH_CONNECTION:-}
ssh_port=${SSH_PORT:-${ssh_connection##* }}
ssh_port=${ssh_port:-22}
[[ "$ssh_port" =~ ^[0-9]+$ ]] || { echo "Set SSH_PORT to your current SSH port."; exit 1; }
ufw allow "$ssh_port/tcp"
ufw --force enable
install -d -m 0700 backups
python3 scripts/prepare-env.py
docker compose config --quiet
if grep -q YOUR_ZENITH_PORTAL .env; then
 echo "Edit .env, configure the portal integration token and apply the migration. Then run bash scripts/deploy.sh. No services were activated."
else
 bash scripts/deploy.sh
fi
