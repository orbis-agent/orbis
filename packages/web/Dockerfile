# ─── Build Stage ────────────────────────────────────────
FROM node:20-slim AS builder

WORKDIR /app

# Copy root workspace files
COPY package.json package-lock.json turbo.json ./
COPY tsconfig.base.json ./

# Copy shared package (dependency)
COPY packages/shared/ packages/shared/

# Copy web package
COPY packages/web/ packages/web/

# Install dependencies
RUN npm ci --ignore-scripts

# Build shared first, then web (Vite)
RUN npx turbo run build --filter=@orbis/shared && \
    npx turbo run build --filter=@orbis/web

# ─── Runtime Stage (nginx serves static files) ──────────
FROM nginx:alpine

# Copy built static files
COPY --from=builder /app/packages/web/dist/ /usr/share/nginx/html/

# Nginx config: SPA routing + reverse proxy to API
COPY packages/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 3002

CMD ["nginx", "-g", "daemon off;"]
