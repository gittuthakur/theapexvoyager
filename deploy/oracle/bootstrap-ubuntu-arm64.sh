#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash deploy/oracle/bootstrap-ubuntu-arm64.sh" >&2
  exit 1
fi

if [[ "$(dpkg --print-architecture)" != "arm64" ]]; then
  echo "This deployment is intended for the Oracle Ampere A1 ARM64 VM." >&2
  exit 1
fi

if ! grep -qi "Ubuntu" /etc/os-release; then
  echo "Use an Ubuntu ARM64 image. This script does not configure Oracle Linux." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl git nginx cron ufw certbot python3-certbot-nginx

# Install Node.js 24 LTS/current line for this Next.js 16 application.
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh
bash /tmp/nodesource_setup.sh
apt-get install -y nodejs

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [[ "${NODE_MAJOR}" != "24" ]]; then
  echo "Expected Node.js 24, found $(node --version)." >&2
  exit 1
fi

if ! id apexvoyager >/dev/null 2>&1; then
  adduser --system --group --home /opt/theapexvoyager --shell /bin/bash apexvoyager
fi

install -d -o apexvoyager -g apexvoyager -m 0750 /opt/theapexvoyager
install -d -o root -g apexvoyager -m 0750 /etc/theapexvoyager
if [[ ! -e /etc/theapexvoyager/app.env ]]; then
  install -o root -g apexvoyager -m 0640 /dev/null /etc/theapexvoyager/app.env
fi

timedatectl set-timezone Asia/Kolkata
systemctl enable --now nginx
systemctl enable --now cron

# Configure the host firewall before enabling it, so SSH remains reachable.
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo
echo "Base packages installed."
echo "Node: $(node --version) | npm: $(npm --version) | Architecture: $(dpkg --print-architecture)"
echo "Next: clone the repository as apexvoyager, create /etc/theapexvoyager/app.env,"
echo "then run deploy/oracle/install-config.sh and deploy/oracle/deploy.sh."
echo "Also add TCP 22, 80 and 443 ingress rules in the OCI subnet/NSG."
