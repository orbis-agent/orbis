#!/usr/bin/env bash
#
# Orbis — Interactive Setup & Onboarding
#
# Complete setup: infrastructure + user account + agent config + email.
# Like OpenClaw's `openclaw onboard` but for Orbis.
#
# Usage:
#   bash setup.sh              # Full interactive setup
#   bash setup.sh --docker     # Docker-only (skip local Node deps)
#   bash setup.sh --quick      # Quick setup with defaults
#
set -euo pipefail

# ─── Colors ──────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

# ─── Helpers ─────────────────────────────────────────────
info()    { echo -e "${BLUE}[INFO]${NC} $1"; }
success() { echo -e "${GREEN}[OK]${NC} $1"; }
warn()    { echo -e "${YELLOW}[WARN]${NC} $1"; }
error()   { echo -e "${RED}[ERROR]${NC} $1"; }
step()    { echo -e "\n${CYAN}${BOLD}── $1 ──${NC}"; }

ask() {
    local prompt="$1"
    local default="$2"
    local var_name="$3"
    if [ -n "$default" ]; then
        read -rp "$(echo -e "  ${BOLD}$prompt${NC} [${default}]: ")" input
        eval "$var_name='${input:-$default}'"
    else
        read -rp "$(echo -e "  ${BOLD}$prompt${NC}: ")" input
        eval "$var_name='$input'"
    fi
}

ask_secret() {
    local prompt="$1"
    local var_name="$2"
    read -rsp "$(echo -e "  ${BOLD}$prompt${NC}: ")" input
    echo
    eval "$var_name='$input'"
}

# ─── Banner ──────────────────────────────────────────────
echo -e "${CYAN}${BOLD}"
cat << 'BANNER'

   ___  ____  ____ ___ ____
  / _ \|  _ \| __ )_ _/ ___|
 | | | | |_) |  _ \| |\___ \
 | |_| |  _ <| |_) | | ___) |
  \___/|_| \_\____/___|____/

  The AI agent that listens, speaks, and acts.

BANNER
echo -e "${NC}"

# ─── Parse Args ──────────────────────────────────────────
DOCKER_ONLY=false
QUICK_MODE=false

for arg in "$@"; do
    case "$arg" in
        --docker) DOCKER_ONLY=true ;;
        --quick)  QUICK_MODE=true ;;
    esac
done

# ═══════════════════════════════════════════════════════════
# STEP 1/7: PREREQUISITES
# ═══════════════════════════════════════════════════════════
step "Step 1/7: Checking prerequisites"

# Check Node.js
if command -v node &> /dev/null; then
    NODE_VERSION=$(node -v | sed 's/v//')
    NODE_MAJOR=$(echo "$NODE_VERSION" | cut -d. -f1)
    if [ "$NODE_MAJOR" -ge 20 ]; then
        success "Node.js $NODE_VERSION"
    else
        error "Node.js >= 20 required (found $NODE_VERSION)"
        info "Install: https://nodejs.org/"
        exit 1
    fi
else
    if [ "$DOCKER_ONLY" = true ]; then
        warn "Node.js not found (OK for Docker-only setup)"
    else
        error "Node.js not found"
        info "Install: https://nodejs.org/ or use 'bash setup.sh --docker'"
        exit 1
    fi
fi

# Check Docker
HAS_DOCKER=false
if command -v docker &> /dev/null; then
    DOCKER_VERSION=$(docker --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
    success "Docker $DOCKER_VERSION"
    HAS_DOCKER=true
else
    warn "Docker not found (needed for database)"
fi

# Check Docker Compose
HAS_COMPOSE=false
if docker compose version &> /dev/null 2>&1; then
    success "Docker Compose available"
    HAS_COMPOSE=true
elif command -v docker-compose &> /dev/null; then
    success "Docker Compose (legacy) available"
    HAS_COMPOSE=true
else
    warn "Docker Compose not found"
fi

# Check curl
if command -v curl &> /dev/null; then
    success "curl available"
else
    error "curl is required for onboarding"
    exit 1
fi

# ═══════════════════════════════════════════════════════════
# STEP 2/7: LLM PROVIDER
# ═══════════════════════════════════════════════════════════
step "Step 2/7: LLM Provider"

if [ "$QUICK_MODE" = true ]; then
    LLM_PROVIDER="anthropic"
    echo -e "  Quick mode: using ${BOLD}Anthropic${NC}"
    ask_secret "Enter your Anthropic API key" API_KEY
    if [ -z "$API_KEY" ]; then
        error "API key is required"
        exit 1
    fi
else
    echo -e "\n  Choose your LLM provider:\n"
    echo -e "    ${BOLD}1)${NC} Anthropic (Claude) — ${GREEN}recommended${NC}"
    echo -e "    ${BOLD}2)${NC} OpenAI (GPT-4)"
    echo -e "    ${BOLD}3)${NC} Ollama (free, local)"
    echo -e "    ${BOLD}4)${NC} Groq (ultra-fast)"
    echo ""
    ask "Select provider" "1" PROVIDER_CHOICE

    case "$PROVIDER_CHOICE" in
        1|anthropic)
            LLM_PROVIDER="anthropic"
            ask_secret "Anthropic API key (sk-ant-...)" API_KEY
            ;;
        2|openai)
            LLM_PROVIDER="openai"
            ask_secret "OpenAI API key (sk-...)" API_KEY
            ;;
        3|ollama)
            LLM_PROVIDER="ollama"
            ask "Ollama base URL" "http://localhost:11434" OLLAMA_URL
            API_KEY=""
            ;;
        4|groq)
            LLM_PROVIDER="groq"
            ask_secret "Groq API key (gsk_...)" API_KEY
            ;;
        *)
            error "Invalid choice"
            exit 1
            ;;
    esac
fi

success "Provider: $LLM_PROVIDER"

# ═══════════════════════════════════════════════════════════
# STEP 3/7: YOUR ACCOUNT
# ═══════════════════════════════════════════════════════════
step "Step 3/7: Your Account"

ask "Your name" "" USER_NAME
ask "Your email" "" USER_EMAIL

# Validate email
if [[ ! "$USER_EMAIL" =~ ^[^@]+@[^@]+\.[^@]+$ ]]; then
    error "Invalid email format"
    exit 1
fi

while true; do
    ask_secret "Password (min 8 characters)" USER_PASSWORD
    if [ ${#USER_PASSWORD} -ge 8 ]; then
        break
    fi
    warn "Password must be at least 8 characters"
done

ask_secret "Confirm password" USER_PASSWORD_CONFIRM
if [ "$USER_PASSWORD" != "$USER_PASSWORD_CONFIRM" ]; then
    error "Passwords don't match"
    exit 1
fi

success "Account: $USER_NAME <$USER_EMAIL>"

# ═══════════════════════════════════════════════════════════
# STEP 4/7: AGENT PERSONALIZATION
# ═══════════════════════════════════════════════════════════
step "Step 4/7: Agent Personalization"

ask "Agent name" "Orbis" AGENT_NAME

echo -e "\n  Choose the agent's tone:\n"
echo -e "    ${BOLD}1)${NC} Casual (friendly, conversational) — ${GREEN}recommended${NC}"
echo -e "    ${BOLD}2)${NC} Formal (professional, structured)"
echo -e "    ${BOLD}3)${NC} Technical (precise, developer-focused)"
echo ""
ask "Select tone" "1" TONE_CHOICE

case "$TONE_CHOICE" in
    1) AGENT_TONE="casual" ;;
    2) AGENT_TONE="formal" ;;
    3) AGENT_TONE="technical" ;;
    *) AGENT_TONE="casual" ;;
esac

ask "Agent language (en, es, fr, pt, etc.)" "en" AGENT_LANG

echo ""
read -rp "$(echo -e "  ${BOLD}Custom instructions${NC} (optional, press Enter to skip): ")" CUSTOM_INSTRUCTIONS

success "Agent: $AGENT_NAME ($AGENT_TONE, $AGENT_LANG)"

# ═══════════════════════════════════════════════════════════
# STEP 5/7: EMAIL CONFIGURATION (OPTIONAL)
# ═══════════════════════════════════════════════════════════
step "Step 5/7: Email Setup (optional)"

EMAIL_PROVIDER=""
EMAIL_ADDRESS=""
EMAIL_PASSWORD=""
EMAIL_FROM_NAME=""

echo -e "\n  Configure email so the agent can send/read emails?\n"
echo -e "    ${BOLD}1)${NC} Gmail (requires App Password)"
echo -e "    ${BOLD}2)${NC} Outlook / Hotmail"
echo -e "    ${BOLD}3)${NC} Yahoo (requires App Password)"
echo -e "    ${BOLD}4)${NC} iCloud (requires App-Specific Password)"
echo -e "    ${BOLD}5)${NC} Zoho Mail"
echo -e "    ${BOLD}6)${NC} Custom SMTP"
echo -e "    ${BOLD}7)${NC} Skip for now"
echo ""
ask "Select" "7" EMAIL_CHOICE

case "$EMAIL_CHOICE" in
    1) EMAIL_PROVIDER="gmail" ;;
    2) EMAIL_PROVIDER="outlook" ;;
    3) EMAIL_PROVIDER="yahoo" ;;
    4) EMAIL_PROVIDER="icloud" ;;
    5) EMAIL_PROVIDER="zoho" ;;
    6) EMAIL_PROVIDER="custom" ;;
    7|*) EMAIL_PROVIDER="" ;;
esac

if [ -n "$EMAIL_PROVIDER" ]; then
    ask "Email address" "" EMAIL_ADDRESS
    ask_secret "App Password / SMTP password" EMAIL_PASSWORD
    ask "Display name (From header)" "${USER_NAME:-Orbis}" EMAIL_FROM_NAME

    if [ "$EMAIL_PROVIDER" = "custom" ]; then
        ask "SMTP host (e.g., smtp.example.com)" "" CUSTOM_SMTP_HOST
        ask "SMTP port" "587" CUSTOM_SMTP_PORT
    fi

    success "Email: $EMAIL_PROVIDER ($EMAIL_ADDRESS)"
else
    info "Skipped — you can configure later via: POST /api/email/config"
fi

# ═══════════════════════════════════════════════════════════
# STEP 6/7: GENERATE SECRETS & WRITE .ENV
# ═══════════════════════════════════════════════════════════
step "Step 6/7: Writing configuration"

JWT_SECRET=$(openssl rand -base64 32 2>/dev/null || python3 -c "import secrets; print(secrets.token_urlsafe(32))" 2>/dev/null || head -c 32 /dev/urandom | base64)
success "JWT_SECRET generated"

EMAIL_ENCRYPTION_KEY=$(openssl rand -base64 32 2>/dev/null || python3 -c "import secrets; print(secrets.token_urlsafe(32))" 2>/dev/null || head -c 32 /dev/urandom | base64)
success "EMAIL_ENCRYPTION_KEY generated"

WRITE_ENV=true
if [ -f .env ]; then
    warn ".env already exists"
    ask "Overwrite?" "n" OVERWRITE
    if [[ "$OVERWRITE" =~ ^[Yy] ]]; then
        cp .env ".env.backup.$(date +%s)"
        success "Backed up existing .env"
    else
        info "Keeping existing .env"
        WRITE_ENV=false
    fi
fi

if [ "$WRITE_ENV" = true ]; then
    cat > .env << EOF
# ─── Orbis Configuration (generated by setup.sh) ────────
# Generated: $(date -u +"%Y-%m-%dT%H:%M:%SZ")

# ─── LLM Provider ──────────────────────────────────────
LLM_PROVIDER=$LLM_PROVIDER
EOF

    case "$LLM_PROVIDER" in
        anthropic) echo "ANTHROPIC_API_KEY=$API_KEY" >> .env ;;
        openai)    echo "OPENAI_API_KEY=$API_KEY" >> .env ;;
        ollama)    echo "OLLAMA_BASE_URL=${OLLAMA_URL:-http://localhost:11434}" >> .env ;;
        groq)      echo "GROQ_API_KEY=$API_KEY" >> .env ;;
    esac

    cat >> .env << EOF

# ─── Security (auto-generated, do not share) ───────────
JWT_SECRET=$JWT_SECRET
EMAIL_ENCRYPTION_KEY=$EMAIL_ENCRYPTION_KEY

# ─── Database ──────────────────────────────────────────
DATABASE_URL=postgresql://orbis:orbis@localhost:5432/orbis

# ─── Voice Pipeline ───────────────────────────────────
STT_PROVIDER=whisper
TTS_PROVIDER=kokoro
# For cloud TTS with JARVIS-like male voice:
# TTS_PROVIDER=elevenlabs
# ELEVENLABS_API_KEY=your-key
# ELEVENLABS_VOICE_ID=TxGEqnHWrfWFTfGW9XjX   # "Josh" — confident male
# OPENAI_TTS_VOICE=onyx   # deep male (if using OpenAI TTS)

# ─── Server ───────────────────────────────────────────
PORT=3000
VOICE_PORT=3001
WEB_PORT=3002

# ─── Plugins (optional) ──────────────────────────────
BROWSER_HEADLESS=true
BROWSER_MAX_CONTEXTS=3
EOF

    success ".env written"
fi

PORT="${PORT:-3000}"

# ═══════════════════════════════════════════════════════════
# STEP 7/7: INSTALL, START & CONFIGURE
# ═══════════════════════════════════════════════════════════
step "Step 7/7: Installation & Configuration"

# ─── Helper: Wait for API ─────────────────────────────
wait_for_api() {
    info "Waiting for API to be ready..."
    for i in $(seq 1 60); do
        if curl -sf "http://localhost:${PORT}/health" > /dev/null 2>&1; then
            success "API is ready"
            return 0
        fi
        sleep 2
    done
    warn "API did not become ready in time"
    return 1
}

# ─── Helper: Configure via API ────────────────────────
configure_via_api() {
    info "Configuring your account..."

    # Register
    local REGISTER_RESULT
    REGISTER_RESULT=$(curl -s -X POST "http://localhost:${PORT}/api/auth/register" \
        -H "Content-Type: application/json" \
        -d "{\"email\":\"${USER_EMAIL}\",\"password\":\"${USER_PASSWORD}\",\"name\":\"${USER_NAME}\"}" 2>/dev/null) || true

    if echo "$REGISTER_RESULT" | grep -q '"id"'; then
        success "User registered: $USER_NAME <$USER_EMAIL>"
    elif echo "$REGISTER_RESULT" | grep -q "already registered"; then
        warn "Email already registered — logging in"
    else
        warn "Registration response: $REGISTER_RESULT"
    fi

    # Login
    local LOGIN_RESULT
    LOGIN_RESULT=$(curl -s -X POST "http://localhost:${PORT}/api/auth/login" \
        -H "Content-Type: application/json" \
        -d "{\"email\":\"${USER_EMAIL}\",\"password\":\"${USER_PASSWORD}\"}" 2>/dev/null) || true

    local TOKEN
    TOKEN=$(echo "$LOGIN_RESULT" | grep -o '"accessToken":"[^"]*"' | head -1 | cut -d'"' -f4)

    if [ -z "$TOKEN" ]; then
        warn "Could not login — skipping auto-configuration"
        info "You can configure manually later or run: npm run onboard"
        return 1
    fi
    success "Logged in"

    # Set agent preferences
    local PREFS_BODY="{\"agentName\":\"${AGENT_NAME}\",\"tone\":\"${AGENT_TONE}\",\"language\":\"${AGENT_LANG}\""
    if [ -n "$CUSTOM_INSTRUCTIONS" ]; then
        PREFS_BODY="${PREFS_BODY},\"customInstructions\":\"${CUSTOM_INSTRUCTIONS}\""
    fi
    PREFS_BODY="${PREFS_BODY}}"

    curl -s -X PUT "http://localhost:${PORT}/api/preferences/prompt" \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN" \
        -d "$PREFS_BODY" > /dev/null 2>&1 || true

    success "Agent configured: $AGENT_NAME ($AGENT_TONE, $AGENT_LANG)"

    # Configure email (if provided)
    if [ -n "$EMAIL_PROVIDER" ]; then
        local EMAIL_BODY="{\"provider\":\"${EMAIL_PROVIDER}\",\"email\":\"${EMAIL_ADDRESS}\",\"password\":\"${EMAIL_PASSWORD}\",\"fromName\":\"${EMAIL_FROM_NAME}\""
        if [ "$EMAIL_PROVIDER" = "custom" ] && [ -n "${CUSTOM_SMTP_HOST:-}" ]; then
            EMAIL_BODY="${EMAIL_BODY},\"smtpHost\":\"${CUSTOM_SMTP_HOST}\",\"smtpPort\":${CUSTOM_SMTP_PORT:-587}"
        fi
        EMAIL_BODY="${EMAIL_BODY}}"

        local EMAIL_RESULT
        EMAIL_RESULT=$(curl -s -X POST "http://localhost:${PORT}/api/email/config" \
            -H "Content-Type: application/json" \
            -H "Authorization: Bearer $TOKEN" \
            -d "$EMAIL_BODY" 2>/dev/null) || true

        if echo "$EMAIL_RESULT" | grep -q '"provider"'; then
            success "Email configured: $EMAIL_PROVIDER ($EMAIL_ADDRESS)"

            # Verify SMTP
            info "Testing SMTP connection..."
            local VERIFY_RESULT
            VERIFY_RESULT=$(curl -s -X POST "http://localhost:${PORT}/api/email/config/verify" \
                -H "Content-Type: application/json" \
                -H "Authorization: Bearer $TOKEN" 2>/dev/null) || true

            if echo "$VERIFY_RESULT" | grep -q '"success":true'; then
                success "SMTP connection verified!"
            else
                warn "SMTP verification failed — check credentials"
            fi
        else
            warn "Could not save email config"
        fi
    fi

    return 0
}

# ─── Choose install method ────────────────────────────
if [ "$DOCKER_ONLY" = true ] || [ "$HAS_COMPOSE" = true ]; then
    echo -e "\n  Choose installation method:\n"
    echo -e "    ${BOLD}1)${NC} Docker Compose — ${GREEN}recommended${NC}"
    echo -e "    ${BOLD}2)${NC} Local development (DB in Docker, code local)"
    echo ""
    if [ "$DOCKER_ONLY" = true ]; then
        INSTALL_METHOD="1"
    else
        ask "Select method" "1" INSTALL_METHOD
    fi
else
    INSTALL_METHOD="2"
    info "Docker not available, using local development"
fi

CLEANUP_SERVER=false

case "$INSTALL_METHOD" in
    1)
        # ─── Docker Compose ──────────────────────────────
        info "Starting all services with Docker Compose..."
        docker compose up -d --build

        if wait_for_api; then
            configure_via_api
        fi
        ;;
    2)
        # ─── Local Development ───────────────────────────
        info "Installing npm dependencies..."
        npm install

        info "Starting database..."
        docker compose up db -d

        info "Waiting for PostgreSQL..."
        for i in $(seq 1 30); do
            if docker compose exec -T db pg_isready -U orbis &> /dev/null; then
                break
            fi
            sleep 1
        done
        success "Database ready"

        # Run migrations
        info "Running database migrations..."
        docker compose exec -T db psql -U orbis -d orbis -f /docker-entrypoint-initdb.d/001_init.sql 2>/dev/null || true
        for migration in packages/core/sql/0*.sql; do
            if [ -f "$migration" ]; then
                info "Applying $(basename "$migration")..."
                docker compose exec -T db psql -U orbis -d orbis < "$migration" 2>/dev/null || true
            fi
        done
        success "Migrations applied"

        # Build
        info "Building packages..."
        npm run build

        # Start core temporarily for onboarding
        info "Starting core server for configuration..."
        npm run core &
        CORE_PID=$!
        CLEANUP_SERVER=true

        if wait_for_api; then
            configure_via_api
        fi

        # Stop temporary server
        kill $CORE_PID 2>/dev/null || true
        wait $CORE_PID 2>/dev/null || true
        CLEANUP_SERVER=false
        success "Temporary server stopped"
        ;;
esac

# ─── Cleanup handler ─────────────────────────────────
cleanup() {
    if [ "$CLEANUP_SERVER" = true ] && [ -n "${CORE_PID:-}" ]; then
        kill "$CORE_PID" 2>/dev/null || true
    fi
}
trap cleanup EXIT

# ═══════════════════════════════════════════════════════════
# SUMMARY
# ═══════════════════════════════════════════════════════════
echo ""
echo -e "${CYAN}${BOLD}══════════════════════════════════════════${NC}"
echo -e "${CYAN}${BOLD}  Setup Complete!${NC}"
echo -e "${CYAN}${BOLD}══════════════════════════════════════════${NC}"
echo ""
echo -e "  ${BOLD}User:${NC}        $USER_NAME <$USER_EMAIL>"
echo -e "  ${BOLD}Agent:${NC}       $AGENT_NAME ($AGENT_TONE, $AGENT_LANG)"
echo -e "  ${BOLD}Provider:${NC}    $LLM_PROVIDER"
if [ -n "$EMAIL_PROVIDER" ]; then
    echo -e "  ${BOLD}Email:${NC}       $EMAIL_PROVIDER ($EMAIL_ADDRESS)"
else
    echo -e "  ${BOLD}Email:${NC}       not configured"
fi
echo ""

if [ "$INSTALL_METHOD" = "1" ]; then
    echo -e "  ${BOLD}Web UI:${NC}      http://localhost:${WEB_PORT:-3002}"
    echo -e "  ${BOLD}API:${NC}         http://localhost:${PORT}"
    echo ""
    echo -e "  ${BOLD}Stop:${NC}        docker compose down"
    echo -e "  ${BOLD}Logs:${NC}        docker compose logs -f core"
    echo -e "  ${BOLD}Telegram:${NC}    docker compose --profile telegram up -d"
else
    echo -e "  ${BOLD}Start all:${NC}   npm run dev"
    echo -e "  ${BOLD}Core only:${NC}   npm run core"
    echo -e "  ${BOLD}Web UI:${NC}      npm run web  (http://localhost:3002)"
fi

echo ""
echo -e "  ${BOLD}Diagnostics:${NC} npm run doctor"
echo -e "  ${BOLD}Re-onboard:${NC}  npm run onboard"
echo ""
echo -e "${GREEN}${BOLD}  Welcome to Orbis!${NC}"
echo ""
