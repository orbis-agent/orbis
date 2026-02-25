-- 010_guardian.sql — Security-First Autonomous Operator + Guardian
-- Tables: prompt_genome, execution_proofs, sentinel_events

-- ─── Prompt Genome (self-evolving prompt variants) ─────────────
CREATE TABLE IF NOT EXISTS prompt_genome (
    id BIGSERIAL PRIMARY KEY,
    gene TEXT NOT NULL,
    variant TEXT NOT NULL,
    content TEXT NOT NULL,
    fitness NUMERIC(5,4) DEFAULT 0.5000,
    sample_count INTEGER DEFAULT 0,
    is_default BOOLEAN DEFAULT false,
    parent_variant TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(gene, variant)
);

CREATE INDEX IF NOT EXISTS idx_genome_gene ON prompt_genome(gene, fitness DESC);
CREATE INDEX IF NOT EXISTS idx_genome_selection ON prompt_genome(gene, sample_count, fitness DESC);

-- ─── Execution Proofs (cryptographic audit chain) ──────────────
CREATE TABLE IF NOT EXISTS execution_proofs (
    id BIGSERIAL PRIMARY KEY,
    proof_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    session_id TEXT,
    tool_name TEXT NOT NULL,
    tool_input JSONB,
    tool_output JSONB,
    risk_level TEXT DEFAULT 'low',
    duration_ms INTEGER,
    proof_type TEXT NOT NULL DEFAULT 'tool_execution',
    previous_hash TEXT NOT NULL,
    proof_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proofs_session ON execution_proofs(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_proofs_user ON execution_proofs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_proofs_hash ON execution_proofs(proof_hash);

-- ─── Sentinel Events (system awareness) ────────────────────────
CREATE TABLE IF NOT EXISTS sentinel_events (
    id BIGSERIAL PRIMARY KEY,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    source TEXT NOT NULL,
    user_id TEXT,
    description TEXT NOT NULL,
    metadata JSONB DEFAULT '{}',
    acknowledged BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sentinel_events_user ON sentinel_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sentinel_events_type ON sentinel_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sentinel_unack ON sentinel_events(acknowledged, created_at DESC)
    WHERE acknowledged = false;
