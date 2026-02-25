-- Migration 013: Decision Ledger + Adaptive Security
-- Hash-chained decision audit trail (7 phases per entry)
-- Trust-based adaptive security gate

-- ─── Decision Ledger ────────────────────────────────────

CREATE TABLE IF NOT EXISTS decision_ledger (
    id BIGSERIAL PRIMARY KEY,
    ledger_id TEXT UNIQUE NOT NULL,        -- "ldg_XXXXXXXX"
    user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,

    -- Phase 1: Perception
    trigger_type TEXT NOT NULL DEFAULT 'user_message',
    raw_input TEXT,
    input_scan JSONB DEFAULT '{}',
    pii_detected BOOLEAN DEFAULT false,
    channel TEXT,

    -- Phase 2: Context
    context_layers JSONB DEFAULT '{}',     -- {memory: 450, graph: 120, ...}
    context_build_ms INTEGER,

    -- Phase 3: Intention
    plan_created BOOLEAN DEFAULT false,
    plan_summary TEXT,
    plan_step_count INTEGER DEFAULT 0,

    -- Phase 4: Policy
    active_alleles JSONB DEFAULT '{}',
    skills_loaded TEXT[] DEFAULT '{}',
    system_prompt_hash TEXT,
    prompt_token_estimate INTEGER,

    -- Phase 5: Execution
    iteration_count INTEGER DEFAULT 0,
    tool_calls JSONB DEFAULT '[]',
    security_checks JSONB DEFAULT '[]',
    total_duration_ms INTEGER,
    llm_calls INTEGER DEFAULT 0,
    tokens_used JSONB DEFAULT '{}',

    -- Phase 6: Outcome
    response_length INTEGER,
    evaluation_score NUMERIC(3,2),
    task_type TEXT,
    thinking_used BOOLEAN DEFAULT false,

    -- Phase 7: Rollback
    reversible BOOLEAN DEFAULT false,
    reversible_actions JSONB DEFAULT '[]',
    rollback_status TEXT DEFAULT 'none',   -- none | pending | completed | failed
    rolled_back_at TIMESTAMPTZ,
    rolled_back_by TEXT,

    -- Hash chain
    previous_hash TEXT NOT NULL DEFAULT 'GENESIS',
    ledger_hash TEXT NOT NULL,

    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_user ON decision_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_session ON decision_ledger(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_trigger ON decision_ledger(trigger_type);
CREATE INDEX IF NOT EXISTS idx_ledger_hash ON decision_ledger(ledger_hash);

-- ─── Security Trust Profiles ─────────────────────────────

CREATE TABLE IF NOT EXISTS security_trust (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    tool_category TEXT NOT NULL,
    trust_score NUMERIC(5,4) DEFAULT 0.5000,
    total_approvals INTEGER DEFAULT 0,
    total_denials INTEGER DEFAULT 0,
    consecutive_approvals INTEGER DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'balanced',  -- spectator | balanced | autonomous
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, tool_category)
);

CREATE INDEX IF NOT EXISTS idx_trust_user ON security_trust(user_id);

-- ─── Security Decision Log ──────────────────────────────

CREATE TABLE IF NOT EXISTS security_decisions (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT,
    ledger_id TEXT,
    tool_name TEXT NOT NULL,
    tool_category TEXT NOT NULL,
    risk_level TEXT NOT NULL,
    decision TEXT NOT NULL,   -- auto_approved | user_approved | user_denied | gate_blocked
    trust_score_at_decision NUMERIC(5,4),
    response_time_ms INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sec_decisions_user ON security_decisions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sec_decisions_ledger ON security_decisions(ledger_id);
