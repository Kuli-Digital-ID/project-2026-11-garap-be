# syntax=docker/dockerfile:1
# Garap API — image produksi. Build: podman build -t garap-be:latest -f Containerfile .
# Dipakai oleh .github/workflows/deploy.yml (container berjalan dengan --network=host di port PORT, bawaan 3001).

# ---------- build ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
# openssl: dibutuhkan Prisma. bcrypt membawa binary siap pakai untuk linux-x64/arm64, jadi tidak perlu compiler.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# prisma.config.ts mewajibkan DATABASE_URL; generate tidak menyambung ke database, jadi cukup nilai sementara.
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npx prisma generate \
  && npm run build && npm prune --omit=dev

# ---------- runtime ----------
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3001 UPLOAD_DIR=/app/uploads
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/uploads && chown node:node /app/uploads
# Claude Code: dipakai penyedia "claude-cli" (login langganan lewat CLAUDE_CODE_OAUTH_TOKEN dari `claude setup-token`). Hanya aktif bila ENABLE_CLAUDE_CLI=true.
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/agent-skills ./agent-skills
COPY --from=build --chown=node:node /app/prisma.config.ts /app/package.json ./
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrasi dijalankan terpisah sebelum container ini mulai (lihat deploy.yml): npx prisma migrate deploy
# tini meneruskan SIGTERM agar API berhenti dengan rapi.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main"]
