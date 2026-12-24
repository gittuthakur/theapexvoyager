#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="/opt/theapexvoyager/app"
ENV_FILE="/etc/theapexvoyager/app.env"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo bash deploy/oracle/deploy.sh" >&2
  exit 1
fi

if [[ ! -s "${ENV_FILE}" ]]; then
  echo "Missing production environment file: ${ENV_FILE}" >&2
  exit 1
fi

if ! grep -q '^MONGODB_URI=' "${ENV_FILE}"; then
  echo "MONGODB_URI is required in ${ENV_FILE}; refusing to build." >&2
  exit 1
fi

runuser -u apexvoyager -- bash -lc "
  set -Eeuo pipefail
  cd '${APP_DIR}'

  git fetch --prune origin
  git checkout main
  git pull --ff-only origin main

  npm ci
  node --env-file='${ENV_FILE}' ./node_modules/next/dist/bin/next build

  test -f .next/standalone/server.js
  mkdir -p .next/standalone/.next
  rm -rf .next/standalone/.next/static
  cp -a .next/static .next/standalone/.next/static
  if [[ -d public ]]; then
    rm -rf .next/standalone/public
    cp -a public .next/standalone/public
  fi
"

chown -R apexvoyager:apexvoyager "${APP_DIR}/.next"
systemctl restart theapexvoyager
systemctl is-active --quiet theapexvoyager

for attempt in $(seq 1 20); do
  if curl --silent --show-error --fail --max-time 5 http://127.0.0.1:3000/ >/dev/null; then
    echo "The Apex Voyager is responding on http://127.0.0.1:3000."
    exit 0
  fi
  sleep 3
done

echo "Application did not become healthy. Recent service logs:" >&2
journalctl -u theapexvoyager -n 80 --no-pager >&2
exit 1
