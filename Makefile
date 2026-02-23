# ─── Orbis Makefile ──────────────────────────────────────
# Quick commands for common operations.
#
# Usage:
#   make setup        # Interactive first-time setup
#   make dev          # Start development (DB + all packages)
#   make doctor       # Run diagnostics
#   make help         # Show all commands
# ──────────────────────────────────────────────────────────

.PHONY: help setup dev build start stop logs doctor clean typecheck migrate test

# ─── Setup ───────────────────────────────────────────────

help: ## Show this help
	@echo ""
	@echo "  Orbis — Available commands:"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'
	@echo ""

setup: ## Interactive first-time setup
	@bash setup.sh

setup-quick: ## Quick setup with defaults (Anthropic)
	@bash setup.sh --quick

setup-docker: ## Docker-only setup (no local Node needed)
	@bash setup.sh --docker

# ─── Development ─────────────────────────────────────────

install: ## Install dependencies
	npm install

dev: db-up ## Start development mode (DB + all packages)
	npm run dev

dev-core: db-up ## Start core only
	npm run core

dev-web: ## Start web frontend only
	npm run web

dev-voice: ## Start voice server only
	npm run voice

# ─── Build ───────────────────────────────────────────────

build: ## Build all packages
	npm run build

typecheck: ## Type-check all packages
	npm run typecheck

clean: ## Clean all build artifacts
	npm run clean

# ─── Docker ──────────────────────────────────────────────

docker-up: ## Start all services in Docker
	docker compose up -d --build

docker-down: ## Stop all Docker services
	docker compose down

docker-logs: ## Tail Docker logs
	docker compose logs -f

docker-telegram: ## Start with Telegram bot
	docker compose --profile telegram up -d --build

# ─── Database ────────────────────────────────────────────

db-up: ## Start PostgreSQL
	@docker compose up db -d 2>/dev/null
	@echo "Waiting for PostgreSQL..."
	@for i in $$(seq 1 30); do \
		docker compose exec -T db pg_isready -U orbis 2>/dev/null && break || sleep 1; \
	done

db-stop: ## Stop PostgreSQL
	docker compose stop db

db-migrate: db-up ## Run database migrations
	@echo "Applying init.sql..."
	@docker compose exec -T db psql -U orbis -d orbis -f /docker-entrypoint-initdb.d/init.sql 2>/dev/null || true
	@for f in packages/core/sql/0*.sql; do \
		if [ -f "$$f" ]; then \
			echo "Applying $$(basename $$f)..."; \
			docker compose exec -T db psql -U orbis -d orbis < "$$f" 2>/dev/null || true; \
		fi \
	done
	@echo "Migrations complete."

db-shell: ## Open psql shell
	docker compose exec db psql -U orbis -d orbis

db-reset: ## Reset database (WARNING: destroys data)
	@echo "This will destroy all data. Press Ctrl+C to cancel..."
	@sleep 3
	docker compose down -v
	$(MAKE) db-up
	$(MAKE) db-migrate

# ─── Onboarding ─────────────────────────────────────────

onboard: ## Interactive user onboarding (account + agent + email)
	npx tsx scripts/onboard.ts

# ─── Diagnostics ─────────────────────────────────────────

doctor: ## Run diagnostics
	npx tsx scripts/doctor.ts

doctor-fix: ## Run diagnostics and auto-fix issues
	npx tsx scripts/doctor.ts --fix

# ─── Default ─────────────────────────────────────────────

.DEFAULT_GOAL := help
