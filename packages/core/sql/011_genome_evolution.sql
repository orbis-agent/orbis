-- 011_genome_evolution.sql — Enhanced Prompt Genome: Multi-dimensional fitness,
-- lineage tracking, model awareness, immune system.

-- ─── Enhance prompt_genome table ─────────────────────────────
-- Add model-aware fitness, task-type fitness, lineage depth, status, and recent scores

ALTER TABLE prompt_genome
    ADD COLUMN IF NOT EXISTS model_fitness JSONB DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS task_fitness JSONB DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS generation INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS recent_scores JSONB DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS retired_at TIMESTAMPTZ;

-- Index for model-aware queries
CREATE INDEX IF NOT EXISTS idx_genome_status ON prompt_genome(gene, status) WHERE status = 'active';

-- ─── Genome Evolution Log (lineage + audit trail) ────────────
CREATE TABLE IF NOT EXISTS genome_evolution_log (
    id BIGSERIAL PRIMARY KEY,
    gene TEXT NOT NULL,
    variant TEXT NOT NULL,
    event_type TEXT NOT NULL,  -- mutation, selection, rollback, immune_block, model_drift, cross_pollination
    model TEXT,
    task_type TEXT,
    fitness_before NUMERIC(5,4),
    fitness_after NUMERIC(5,4),
    details JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evo_log_gene ON genome_evolution_log(gene, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evo_log_type ON genome_evolution_log(event_type, created_at DESC);

-- ─── Genome Health Snapshots (for drift detection) ───────────
CREATE TABLE IF NOT EXISTS genome_health (
    id BIGSERIAL PRIMARY KEY,
    model TEXT NOT NULL,
    avg_fitness NUMERIC(5,4) NOT NULL,
    gene_count INTEGER NOT NULL,
    variant_count INTEGER NOT NULL,
    exploration_rate NUMERIC(5,4) NOT NULL,
    snapshot_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_genome_health_model ON genome_health(model, snapshot_at DESC);
