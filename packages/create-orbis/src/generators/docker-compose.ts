/**
 * Generate a docker-compose.yml for the scaffolded project.
 */

import type { OrbisConfig } from "../types.js";

export function generateDockerCompose(config: OrbisConfig): string {
    const services: string[] = [];

    // Database (always included if using Docker)
    if (config.database === "docker") {
        services.push(`  db:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_DB: orbis
      POSTGRES_USER: orbis
      POSTGRES_PASSWORD: orbis
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U orbis"]
      interval: 5s
      timeout: 5s
      retries: 5`);
    }

    // Core agent
    services.push(`  core:
    image: ghcr.io/orbis-ai/orbis-core:latest
    env_file: .env
    environment:
      DATABASE_URL: ${config.database === "docker" ? "postgresql://orbis:orbis@db:5432/orbis" : config.databaseUrl}
    ${config.database === "docker" ? `depends_on:
      db:
        condition: service_healthy` : ""}
    ports:
      - "\${PORT:-3000}:3000"
    volumes:
      - ./skills:/app/skills
      - ./data:/app/data
    restart: unless-stopped`);

    // Voice
    if (config.channels.includes("voice")) {
        services.push(`  voice:
    image: ghcr.io/orbis-ai/orbis-voice:latest
    env_file: .env
    ports:
      - "\${VOICE_PORT:-3001}:3001"
    depends_on:
      - core
    restart: unless-stopped`);
    }

    // Web
    if (config.channels.includes("web")) {
        services.push(`  web:
    image: ghcr.io/orbis-ai/orbis-web:latest
    env_file: .env
    ports:
      - "\${WEB_PORT:-3002}:3002"
    depends_on:
      - core
    restart: unless-stopped`);
    }

    // Telegram
    if (config.channels.includes("telegram")) {
        services.push(`  telegram:
    image: ghcr.io/orbis-ai/orbis-telegram:latest
    env_file: .env
    depends_on:
      - core
    restart: unless-stopped`);
    }

    const volumes = config.database === "docker" ? "\nvolumes:\n  pgdata:" : "";

    return `version: "3.9"

services:
${services.join("\n\n")}
${volumes}
`;
}
