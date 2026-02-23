# ─── Build Stage ────────────────────────────────────────
FROM node:20-slim AS builder

WORKDIR /app

# Copy root workspace files
COPY package.json package-lock.json turbo.json ./
COPY tsconfig.base.json ./

# Copy shared package (dependency)
COPY packages/shared/ packages/shared/

# Copy voice package
COPY packages/voice/ packages/voice/

# Install dependencies
RUN npm ci --ignore-scripts

# Build shared first, then voice
RUN npx turbo run build --filter=@orbis/shared && \
    npx turbo run build --filter=@orbis/voice

# ─── Runtime Stage ──────────────────────────────────────
FROM node:20-slim

WORKDIR /app

# Copy built artifacts
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/tsconfig.base.json ./
COPY --from=builder /app/node_modules/ node_modules/
COPY --from=builder /app/packages/shared/ packages/shared/
COPY --from=builder /app/packages/voice/ packages/voice/

ENV NODE_ENV=production
ENV VOICE_PORT=3001

EXPOSE 3001

CMD ["node", "packages/voice/dist/index.js"]
