# OPTIONAL TechPulse WhatsApp bot (read README.md first). Node runs the TypeScript sources
# directly (type stripping): no build step.
FROM node:26-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json .npmrc ./
# --ignore-scripts: no dependency needs an install script (Baileys' only checks the Node version).
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY src ./src

# The linked-device session and the post ledger live on volumes owned by the unprivileged user.
RUN mkdir -p /app/auth /app/data && chown node:node /app/auth /app/data
USER node

# The session goes to /app/auth and the ledger to /app/data (the config's defaults, relative to
# /app); compose.yaml mounts volumes there.
ENV HEALTH_HOST=0.0.0.0 HEALTH_PORT=8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=180s \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

ENTRYPOINT ["node", "src/index.ts"]
CMD ["run"]
