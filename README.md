# Orbis

The AI agent that listens, speaks, and acts.

Orbis is an open-source, multi-modal AI agent with text, voice, and Telegram interfaces. It features persistent memory, a plugin system, email integration, and scheduled tasks — all powered by your choice of LLM provider.

## Quick Start

**Prerequisites:** [Node.js 20+](https://nodejs.org/) and [Docker](https://www.docker.com/products/docker-desktop/)

**One command to install and configure everything:**

```bash
git clone https://github.com/orbis-agent/orbis.git
cd orbis
npm run setup
```

That's it. The setup wizard will guide you through:

1. LLM provider selection (Anthropic, OpenAI, Ollama, Groq)
2. Account creation (name, email, password)
3. Agent personalization (name, tone, language)
4. Email configuration (optional)
5. Dependency installation, database setup, and auto-configuration

After setup, start Orbis:

```bash
npm run dev
```

Open **http://localhost:3002** — log in with your account and start chatting.

## Alternative Setup Methods

```bash
npm run setup -- --quick     # Defaults + Anthropic, just asks for API key
npm run setup -- --docker    # Full Docker deployment, no local Node needed
```

## Usage

| Command | Description |
|---------|-------------|
| `npm run dev` | Start everything (DB + core + web + voice) |
| `npm run doctor` | Run diagnostics and check health |
| `npm run onboard` | Add another user or reconfigure |

## Architecture

```
localhost:3002  →  Web UI (React + 3D Orb + Voice)
localhost:3000  →  Core API (Agent + Plugins + Memory)
localhost:3001  →  Voice Server (STT + TTS pipeline)
PostgreSQL      →  Database (pgvector for semantic memory)
```

### Channels

| Channel | How |
|---------|-----|
| **Web** | http://localhost:3002 — voice + text chat |
| **Voice** | Click the orb in the web UI |
| **Telegram** | `npm run setup -- --docker` then enable Telegram profile |
| **API** | `POST /api/sessions` → `POST /api/sessions/:id/messages` |

### Security

- JWT authentication with access + refresh tokens
- Access tokens in memory only (never persisted to storage)
- Refresh tokens in httpOnly cookies (immune to XSS)
- Password hashing with PBKDF2-SHA512 (100K iterations)
- Rate limiting on all auth endpoints
- WebSocket authentication via first message
- Per-user email credentials encrypted with pgcrypto

## Docker Deployment

For production or if you don't want to install Node locally:

```bash
git clone https://github.com/orbis-agent/orbis.git
cd orbis
npm run setup -- --docker
```

All services run in Docker. Manage with:

```bash
docker compose logs -f         # View logs
docker compose down            # Stop
docker compose up -d --build   # Restart
```

## Project Structure

```
orbis/
├── packages/
│   ├── core/        # Agent engine, API, auth, memory, plugins
│   ├── web/         # React frontend (Vite + Three.js)
│   ├── voice/       # Voice pipeline (STT + TTS + VAD)
│   ├── telegram/    # Telegram bot integration
│   └── shared/      # Shared types and utilities
├── plugins/         # Modular tool plugins (browser, email, search, etc.)
├── setup.sh         # Interactive setup wizard
├── docker-compose.yml
└── Makefile         # make help for all commands
```

## LLM Providers

| Provider | Env Variable | Notes |
|----------|-------------|-------|
| Anthropic (Claude) | `ANTHROPIC_API_KEY` | Recommended |
| OpenAI (GPT-4) | `OPENAI_API_KEY` | |
| Ollama | `OLLAMA_BASE_URL` | Free, runs locally |
| Groq | `GROQ_API_KEY` | Ultra-fast inference |

## Troubleshooting

```bash
npm run doctor       # Check what's wrong
npm run doctor -- --fix  # Auto-fix common issues
```

## License

MIT
