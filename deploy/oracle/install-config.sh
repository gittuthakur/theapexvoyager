#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash deploy/oracle/install-config.sh" >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ ! -f "${REPO_ROOT}/package.json" || ! -f "${REPO_ROOT}/next.config.mjs" ]]; then
  echo "Could not locate the repository root from ${REPO_ROOT}." >&2
  exit 1
fi

if [[ ! -s /etc/theapexvoyager/app.env ]]; then
  echo "Create /etc/theapexvoyager/app.env with production variables before installing." >&2
  exit 1
fi

install -o root -g apexvoyager -m 0640 "${REPO_ROOT}/deploy/oracle/systemd/theapexvoyager.service" /etc/systemd/system/theapexvoyager.service
install -o root -g root -m 0644 "${REPO_ROOT}/deploy/oracle/nginx/theapexvoyager.conf" /etc/nginx/sites-available/theapexvoyager
ln -sfn /etc/nginx/sites-available/theapexvoyager /etc/nginx/sites-enabled/theapexvoyager
rm -f /etc/nginx/sites-enabled/default
install -o root -g root -m 0644 "${REPO_ROOT}/deploy/oracle/cron.d/theapexvoyager" /etc/cron.d/theapexvoyager
touch /var/log/theapexvoyager-cron.log
chown root:root /var/log/theapexvoyager-cron.log
chmod 0640 /var/log/theapexvoyager-cron.log

nginx -t
systemctl daemon-reload
systemctl enable theapexvoyager
systemctl reload nginx
systemctl restart cron

echo "Installed application service, Nginx site and cron schedules."
echo "The application will start after the first successful build/deploy."
