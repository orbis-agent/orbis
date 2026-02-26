-- 020_pga_layers.sql — PGA Three-Layer Architecture
-- Genomic Self-Evolving Prompts (PGA)
-- Created by Luis Alfredo Velasquez Duran (Germany, 2025)

-- ─── Layer Structure Table ────────────────────────────────
CREATE TABLE IF NOT EXISTS prompt_layers (
    id BIGSERIAL PRIMARY KEY,
    layer INTEGER NOT NULL CHECK (layer IN (0, 1, 2)),
    gene TEXT NOT NULL,
    variant TEXT NOT NULL,
    content TEXT NOT NULL,
    fitness NUMERIC(5,4) DEFAULT 0.5000,
    sample_count INTEGER DEFAULT 0,
    mutation_rate TEXT NOT NULL CHECK (mutation_rate IN ('immutable', 'slow', 'fast')),
    parent_variant TEXT,
    generation INTEGER DEFAULT 0,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'retired', 'immune_blocked')),
    sandbox_tested BOOLEAN DEFAULT FALSE,
    sandbox_score NUMERIC(5,4),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    retired_at TIMESTAMPTZ,
    UNIQUE(layer, gene, variant)
);

CREATE INDEX IF NOT EXISTS idx_layers_active ON prompt_layers(layer, gene, status) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_layers_fitness ON prompt_layers(layer, gene, fitness DESC);

-- ─── User DNA Table ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_dna (
    user_id TEXT PRIMARY KEY,
    traits JSONB NOT NULL DEFAULT '{}',
    confidence JSONB NOT NULL DEFAULT '{}',
    generation INTEGER DEFAULT 0,
    adaptation_rate NUMERIC(5,4) DEFAULT 0.5000,
    stability_score NUMERIC(5,4) DEFAULT 0.5000,
    last_evolved TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_dna_evolved ON user_dna(last_evolved DESC);

-- ─── DNA Evolution Log ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_dna_evolution (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    trait TEXT NOT NULL,
    previous_value NUMERIC(5,4),
    new_value NUMERIC(5,4),
    evidence JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dna_evo_user ON user_dna_evolution(user_id, created_at DESC);

-- ─── Mutation Log ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS mutation_log (
    id BIGSERIAL PRIMARY KEY,
    layer INTEGER NOT NULL,
    gene TEXT NOT NULL,
    variant TEXT NOT NULL,
    mutation_type TEXT NOT NULL CHECK (mutation_type IN ('targeted', 'exploratory', 'splice', 'cross_pollination')),
    parent_variant TEXT,
    trigger_reason TEXT,
    sandbox_score NUMERIC(5,4),
    fitness_before NUMERIC(5,4),
    fitness_after NUMERIC(5,4),
    deployed BOOLEAN DEFAULT FALSE,
    rollback_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mutation_log_gene ON mutation_log(gene, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mutation_log_deployed ON mutation_log(deployed, created_at DESC);

-- ─── Feedback Signals ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS feedback_signals (
    id BIGSERIAL PRIMARY KEY,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    signal_type TEXT NOT NULL CHECK (signal_type IN ('explicit', 'implicit', 'contextual')),
    source TEXT NOT NULL,  -- 'thumbs_up', 'thumbs_down', 'retry', 'edit_distance', etc.
    value NUMERIC(5,4) NOT NULL,
    confidence NUMERIC(5,4) DEFAULT 1.0,
    context JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feedback_session ON feedback_signals(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback_signals(user_id, created_at DESC);

-- ─── Introspection Log ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS introspection_log (
    id BIGSERIAL PRIMARY KEY,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    confidence NUMERIC(5,4) NOT NULL,
    confusion NUMERIC(5,4) NOT NULL,
    reasoning TEXT,
    asked_for_feedback BOOLEAN DEFAULT FALSE,
    active_layer_0_genes TEXT[] DEFAULT '{}',
    active_layer_1_genes TEXT[] DEFAULT '{}',
    active_layer_2_genes TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_introspection_session ON introspection_log(session_id);
CREATE INDEX IF NOT EXISTS idx_introspection_user ON introspection_log(user_id, created_at DESC);

-- ─── Layer Configuration ───────────────────────────────────
CREATE TABLE IF NOT EXISTS layer_config (
    layer INTEGER PRIMARY KEY CHECK (layer IN (0, 1, 2)),
    enabled BOOLEAN DEFAULT TRUE,
    mutation_enabled BOOLEAN DEFAULT TRUE,
    min_samples_for_mutation INTEGER DEFAULT 5,
    mutation_cooldown_hours INTEGER DEFAULT 2,
    sandbox_required BOOLEAN DEFAULT FALSE,
    immune_enabled BOOLEAN DEFAULT FALSE,
    epsilon_explore NUMERIC(5,4) DEFAULT 0.1000,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Insert default configs
INSERT INTO layer_config (layer, mutation_enabled, sandbox_required, immune_enabled, epsilon_explore)
VALUES
    (0, FALSE, FALSE, FALSE, 0.0000),  -- Layer 0: Immutable
    (1, TRUE, TRUE, TRUE, 0.0500),      -- Layer 1: Slow, high validation
    (2, TRUE, FALSE, FALSE, 0.2000)     -- Layer 2: Fast, low validation
ON CONFLICT (layer) DO NOTHING;
