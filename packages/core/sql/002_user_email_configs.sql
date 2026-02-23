-- Per-user email configuration
-- Passwords encrypted with pgcrypto's pgp_sym_encrypt

CREATE TABLE IF NOT EXISTS user_email_configs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,                  -- 'gmail', 'outlook', 'yahoo', 'icloud', 'custom', etc.
    email TEXT NOT NULL,                     -- user's email address
    smtp_host TEXT,                          -- only for 'custom' provider
    smtp_port INTEGER,                       -- only for 'custom' provider
    encrypted_password TEXT NOT NULL,        -- pgp_sym_encrypt(password, key)
    from_name TEXT,                          -- display name for From header
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(user_id)                         -- one config per user
);

CREATE INDEX IF NOT EXISTS idx_user_email_configs_user ON user_email_configs(user_id);
