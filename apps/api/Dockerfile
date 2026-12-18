# syntax=docker/dockerfile:1.7
# API NestJS + worker de extração (mesma imagem; o comando define o papel).
# Multi-stage: dependências e compilação separadas do runtime, que roda como usuário não-root.

FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# ---- build: todas as dependências, prisma generate e tsc ------------------------------
FROM base AS build
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @auditoria/api --include-workspace-root --ignore-scripts
COPY apps/api apps/api
COPY db db
RUN npx --workspace @auditoria/api prisma generate && npm run build --workspace @auditoria/api

# ---- prod-deps: somente dependências de produção ---------------------------------------
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @auditoria/api --include-workspace-root --omit=dev --ignore-scripts && npm cache clean --force

# ---- runtime ---------------------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build --chown=node:node /app/apps/api/dist ./dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./package.json
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
