-- 008_security.sql — Security hardening: brute force tracking + security events

-- ─── Login Attempts (brute force protection) ──────────────
CREATE TABLE IF NOT EXISTS login_attempts (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL,
    ip_address TEXT NOT NULL,
    success BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_email_failed
    ON login_attempts(email, created_at DESC)
    WHERE success = false;

CREATE INDEX IF NOT EXISTS idx_login_attempts_ip
    ON login_attempts(ip_address, created_at DESC);

-- ─── Security Events (audit trail) ──────────────────────
CREATE TABLE IF NOT EXISTS security_events (
    id BIGSERIAL PRIMARY KEY,
    event_type TEXT NOT NULL,
    user_id TEXT,
    ip_address TEXT,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_events_type
    ON security_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_user
    ON security_events(user_id, created_at DESC);
