-- 007_workspace_learning.sql — Cross-user workspace intelligence
-- Stores anonymized insights shared across users in a workspace.

CREATE TABLE IF NOT EXISTS workspace_insights (
    id BIGSERIAL PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    insight_type TEXT NOT NULL,
    content TEXT NOT NULL,
    source_count INTEGER DEFAULT 1,
    embedding vector(1536),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_insights_ws ON workspace_insights(workspace_id);
CREATE INDEX IF NOT EXISTS idx_workspace_insights_type ON workspace_insights(workspace_id, insight_type);
