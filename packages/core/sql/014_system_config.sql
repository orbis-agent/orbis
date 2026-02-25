-- System-level configuration (API keys, secrets)
-- Values encrypted with pgcrypto's pgp_sym_encrypt (same pattern as user_email_configs)

CREATE TABLE IF NOT EXISTS system_config (
    id SERIAL PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    encrypted_value TEXT NOT NULL,
    category TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_config_category ON system_config(category);
