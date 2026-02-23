# ─── Build Stage ────────────────────────────────────────
FROM node:20-slim AS builder

WORKDIR /app

# Copy root workspace files
COPY package.json package-lock.json turbo.json ./
COPY tsconfig.base.json ./

# Copy shared package (dependency)
COPY packages/shared/ packages/shared/

# Copy telegram package
COPY packages/telegram/ packages/telegram/

# Install dependencies
RUN npm ci --ignore-scripts

# Build shared first, then telegram
RUN npx turbo run build --filter=@orbis/shared && \
    npx turbo run build --filter=@orbis/telegram

# ─── Runtime Stage ──────────────────────────────────────
FROM node:20-slim

WORKDIR /app

# Copy built artifacts
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/tsconfig.base.json ./
COPY --from=builder /app/node_modules/ node_modules/
COPY --from=builder /app/packages/shared/ packages/shared/
COPY --from=builder /app/packages/telegram/ packages/telegram/

ENV NODE_ENV=production

CMD ["node", "packages/telegram/dist/index.js"]
