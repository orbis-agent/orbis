# ─── Build Stage ────────────────────────────────────────
FROM node:20-slim AS builder

WORKDIR /app

# Copy root workspace files
COPY package.json package-lock.json turbo.json ./
COPY tsconfig.base.json ./

# Copy shared package (dependency of core)
COPY packages/shared/ packages/shared/

# Copy core package
COPY packages/core/ packages/core/

# Copy plugins (loaded at runtime)
COPY plugins/ plugins/

# Install dependencies
RUN npm ci --ignore-scripts

# Build shared first, then core and plugins
RUN npx turbo run build --filter=@orbis/shared && \
    npx turbo run build --filter=@orbis/core && \
    npx turbo run build --filter="@orbis/plugin-*"

# ─── Runtime Stage ──────────────────────────────────────
FROM node:20-slim

WORKDIR /app

# Install Playwright dependencies for browser/scraper plugins
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Copy built artifacts
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/tsconfig.base.json ./
COPY --from=builder /app/node_modules/ node_modules/
COPY --from=builder /app/packages/shared/ packages/shared/
COPY --from=builder /app/packages/core/ packages/core/
COPY --from=builder /app/plugins/ plugins/

# Copy skills directory (includes CLI scripts for run_script tool)
COPY packages/core/skills/ packages/core/skills/

# tsx is needed at runtime for skill scripts (.ts)
RUN npm install -g tsx

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["node", "packages/core/dist/index.js"]
