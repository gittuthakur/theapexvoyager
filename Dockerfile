# The GitHub Actions workflow runs `npm run build` first. Next.js standalone output
# includes the production server and only the runtime dependencies it needs.
# Keep this runtime image small; do not add source code, .env files, or credentials.
FROM node:24-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs nextjs

COPY --chown=nextjs:nodejs .next/standalone ./
COPY --chown=nextjs:nodejs .next/static ./.next/static
COPY --chown=nextjs:nodejs public ./public

USER nextjs

EXPOSE 8080

CMD ["node", "server.js"]
