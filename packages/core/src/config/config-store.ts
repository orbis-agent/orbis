/**
 * ConfigStore — Encrypted API key management with DB persistence.
 *
 * Keys are stored encrypted in `system_config` using pgp_sym_encrypt (same
 * pattern as EmailConfigService). On initialization, all keys are decrypted
 * and loaded into process.env so existing code works without changes.
 *
 * Only whitelisted keys can be set via the API (security).
 */

import type { DatabaseClient } from "../db/client.js";
import { logger } from "../logger.js";

const log = logger.child({ module: "config-store" });

// ─── Allowed Keys (whitelist) ────────────────────────────

export interface KeyMeta {
    label: string;
    category: string;
    placeholder: string;
    helpUrl?: string;
}

export const ALLOWED_KEYS: Record<string, KeyMeta> = {
    // LLM
    ANTHROPIC_API_KEY:    { label: "Anthropic API Key",   category: "llm",        placeholder: "sk-ant-api03-...", helpUrl: "https://console.anthropic.com/settings/keys" },
    OPENAI_API_KEY:       { label: "OpenAI API Key",      category: "llm",        placeholder: "sk-...",           helpUrl: "https://platform.openai.com/api-keys" },
    GROQ_API_KEY:         { label: "Groq API Key",        category: "llm",        placeholder: "gsk_...",          helpUrl: "https://console.groq.com/keys" },
    // Voice
    ELEVENLABS_API_KEY:   { label: "ElevenLabs API Key",  category: "voice",      placeholder: "xi-...",           helpUrl: "https://elevenlabs.io/api" },
    ELEVENLABS_VOICE_ID:  { label: "ElevenLabs Voice ID", category: "voice",      placeholder: "voice id..." },
    DEEPGRAM_API_KEY:     { label: "Deepgram API Key",    category: "voice",      placeholder: "dg-...",           helpUrl: "https://console.deepgram.com/" },
    // Search
    GOOGLE_API_KEY:       { label: "Google API Key",      category: "search",     placeholder: "AIza..." },
    GOOGLE_CX:            { label: "Google Search CX",    category: "search",     placeholder: "abc123..." },
    // AI
    REPLICATE_API_TOKEN:  { label: "Replicate Token",     category: "ai",         placeholder: "r8_...",           helpUrl: "https://replicate.com/account/api-tokens" },
    // Automation
    N8N_API_KEY:          { label: "n8n API Key",         category: "automation", placeholder: "n8n-api-..." },
    N8N_BASE_URL:         { label: "n8n Base URL",        category: "automation", placeholder: "http://localhost:5678" },
    // Channels
    TELEGRAM_BOT_TOKEN:   { label: "Telegram Bot Token",  category: "channel",    placeholder: "123456:ABC...",    helpUrl: "https://t.me/BotFather" },
    DISCORD_BOT_TOKEN:    { label: "Discord Bot Token",   category: "channel",    placeholder: "MTk...",           helpUrl: "https://discord.com/developers/applications" },
    DISCORD_CLIENT_ID:    { label: "Discord Client ID",   category: "channel",    placeholder: "123..." },
    SLACK_BOT_TOKEN:      { label: "Slack Bot Token",     category: "channel",    placeholder: "xoxb-...",         helpUrl: "https://api.slack.com/apps" },
    SLACK_APP_TOKEN:      { label: "Slack App Token",     category: "channel",    placeholder: "xapp-..." },
    SLACK_SIGNING_SECRET: { label: "Slack Signing Secret", category: "channel",   placeholder: "abc123..." },
};

// ─── Category Labels ─────────────────────────────────────

export const CATEGORY_LABELS: Record<string, string> = {
    llm:        "Modelos de IA",
    voice:      "Voz",
    search:     "Búsqueda",
    ai:         "IA Generativa",
    automation: "Automatización",
    channel:    "Canales",
};

// ─── Types ───────────────────────────────────────────────

export interface ConfigKeyInfo {
    key: string;
    label: string;
    isSet: boolean;
    maskedValue: string;
    placeholder: string;
    helpUrl?: string;
    source: "db" | "env" | "none";
}

export interface ConfigKeyGroup {
    category: string;
    label: string;
    keys: ConfigKeyInfo[];
}

// ─── Helpers ─────────────────────────────────────────────

function getEncryptionKey(): string {
    const key = process.env.EMAIL_ENCRYPTION_KEY || process.env.JWT_SECRET;
    if (!key) throw new Error("No encryption key available. Set EMAIL_ENCRYPTION_KEY or JWT_SECRET.");
    return key;
}

function maskValue(value: string): string {
    if (!value) return "";
    if (value.length <= 8) return "***";
    if (value.length <= 16) return value.substring(0, 4) + "..." + value.substring(value.length - 4);
    return value.substring(0, 6) + "..." + value.substring(value.length - 6);
}

// ─── ConfigStore ─────────────────────────────────────────

export class ConfigStore {
    /** Original env values (before DB override) for fallback on delete */
    private originalEnv = new Map<string, string | undefined>();
    /** Keys that are stored in DB */
    private dbKeys = new Set<string>();

    constructor(private db: DatabaseClient) {}

    /** Load all keys from DB, decrypt, and set into process.env */
    async initialize(): Promise<void> {
        try {
            // Ensure table exists
            await this.db.query(`
                CREATE TABLE IF NOT EXISTS system_config (
                    id SERIAL PRIMARY KEY,
                    key TEXT NOT NULL UNIQUE,
                    encrypted_value TEXT NOT NULL,
                    category TEXT NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            `);

            const encKey = getEncryptionKey();
            const result = await this.db.query(
                `SELECT key, pgp_sym_decrypt(encrypted_value::bytea, $1) as value
                 FROM system_config`,
                [encKey],
            );

            let loaded = 0;
            for (const row of result.rows) {
                if (row.key && row.value && ALLOWED_KEYS[row.key]) {
                    // Save original env value for fallback
                    this.originalEnv.set(row.key, process.env[row.key]);
                    // Set into process.env (overrides .env file)
                    process.env[row.key] = row.value;
                    this.dbKeys.add(row.key);
                    loaded++;
                }
            }

            if (loaded > 0) {
                log.info(`Loaded ${loaded} API keys from database into environment`);
            }
        } catch (err) {
            // Non-fatal: if DB has no system_config table yet, just continue
            log.warn({ err }, "Could not load config from database — using .env only");
        }
    }

    /** Save or update a key (validates whitelist, encrypts, updates process.env) */
    async set(key: string, value: string): Promise<void> {
        if (!ALLOWED_KEYS[key]) {
            throw new Error(`Key "${key}" is not in the allowed list`);
        }
        if (!value || !value.trim()) {
            throw new Error("Value cannot be empty");
        }

        const encKey = getEncryptionKey();
        const category = ALLOWED_KEYS[key].category;

        // Save original env value if first time
        if (!this.originalEnv.has(key)) {
            this.originalEnv.set(key, process.env[key]);
        }

        await this.db.query(
            `INSERT INTO system_config (key, encrypted_value, category, updated_at)
             VALUES ($1, pgp_sym_encrypt($2, $3), $4, NOW())
             ON CONFLICT (key) DO UPDATE SET
                encrypted_value = pgp_sym_encrypt($2, $3),
                category = $4,
                updated_at = NOW()`,
            [key, value.trim(), encKey, category],
        );

        // Update process.env immediately (no restart needed)
        process.env[key] = value.trim();
        this.dbKeys.add(key);

        log.info(`API key "${key}" updated via Settings UI`);
    }

    /** Delete a key from DB and restore original env value */
    async delete(key: string): Promise<void> {
        if (!ALLOWED_KEYS[key]) {
            throw new Error(`Key "${key}" is not in the allowed list`);
        }

        await this.db.query("DELETE FROM system_config WHERE key = $1", [key]);

        // Restore original .env value (or undefined)
        const original = this.originalEnv.get(key);
        if (original !== undefined) {
            process.env[key] = original;
        } else {
            delete process.env[key];
        }
        this.dbKeys.delete(key);

        log.info(`API key "${key}" removed from database`);
    }

    /** List all keys grouped by category with masked values */
    list(): ConfigKeyGroup[] {
        const groups = new Map<string, ConfigKeyInfo[]>();

        for (const [key, meta] of Object.entries(ALLOWED_KEYS)) {
            const envValue = process.env[key];
            const isSet = !!envValue;
            const source = this.dbKeys.has(key) ? "db" as const : isSet ? "env" as const : "none" as const;

            const info: ConfigKeyInfo = {
                key,
                label: meta.label,
                isSet,
                maskedValue: isSet ? maskValue(envValue!) : "",
                placeholder: meta.placeholder,
                helpUrl: meta.helpUrl,
                source,
            };

            const existing = groups.get(meta.category) || [];
            existing.push(info);
            groups.set(meta.category, existing);
        }

        const result: ConfigKeyGroup[] = [];
        for (const [category, keys] of groups) {
            result.push({
                category,
                label: CATEGORY_LABELS[category] || category,
                keys,
            });
        }

        return result;
    }
}
