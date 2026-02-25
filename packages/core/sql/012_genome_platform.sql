-- 012_genome_platform.sql
-- Genome Evolution Platform: Per-user profiles, A/B testing, temporal fitness, gene splicing.

-- ─── Per-User Genome Overrides ─────────────────────────
-- Users can pin variants, customize epsilon, or disable genome per gene.
CREATE TABLE IF NOT EXISTS user_genome_overrides (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    gene TEXT NOT NULL,
    preferred_variant TEXT,              -- pin a specific variant (NULL = auto-select)
    custom_epsilon NUMERIC(3,2),         -- user-specific epsilon (NULL = use global)
    custom_strategy TEXT,                -- user-specific strategy (NULL = use global)
    enabled BOOLEAN DEFAULT true,        -- user can disable genome for specific gene
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, gene)
);
CREATE INDEX IF NOT EXISTS idx_user_genome_user ON user_genome_overrides(user_id);

-- ─── A/B Experiments ───────────────────────────────────
-- Track controlled experiments between two variants with statistical significance.
CREATE TABLE IF NOT EXISTS genome_experiments (
    id BIGSERIAL PRIMARY KEY,
    gene TEXT NOT NULL,
    control_variant TEXT NOT NULL,
    treatment_variant TEXT NOT NULL,
    status TEXT DEFAULT 'running',       -- running | significant | completed | cancelled
    min_samples INTEGER DEFAULT 30,      -- minimum observations per variant before testing
    confidence_level NUMERIC(3,2) DEFAULT 0.95,
    result JSONB DEFAULT '{}',           -- {winner, p_value, effect_size, control_mean, treatment_mean, control_n, treatment_n}
    created_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_experiments_gene ON genome_experiments(gene, status);
CREATE INDEX IF NOT EXISTS idx_experiments_status ON genome_experiments(status) WHERE status = 'running';

-- Individual observations for each experiment
CREATE TABLE IF NOT EXISTS experiment_observations (
    id BIGSERIAL PRIMARY KEY,
    experiment_id BIGINT NOT NULL REFERENCES genome_experiments(id) ON DELETE CASCADE,
    variant TEXT NOT NULL,
    score NUMERIC(5,4) NOT NULL,
    model TEXT,
    task_type TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_observations_exp ON experiment_observations(experiment_id, variant);

-- ─── Temporal Fitness + Gene Splicing ──────────────────
-- Extend prompt_genome with temporal fitness tracking and splice origin tracking.
ALTER TABLE prompt_genome
    ADD COLUMN IF NOT EXISTS temporal_fitness JSONB DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS spliced_from TEXT[];
