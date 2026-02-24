-- 004_cognition.sql — Cognitive layers: thinking storage + performance tracking

-- Add thinking column to messages table
ALTER TABLE messages ADD COLUMN IF NOT EXISTS thinking TEXT;

-- Performance log for self-evaluation
CREATE TABLE IF NOT EXISTS performance_log (
    id BIGSERIAL PRIMARY KEY,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    task_type TEXT,
    score NUMERIC(3,2),
    tool_calls_total INTEGER DEFAULT 0,
    tool_calls_failed INTEGER DEFAULT 0,
    tools_used TEXT[],
    evaluation JSONB NOT NULL DEFAULT '{}',
    lessons TEXT[],
    user_satisfied BOOLEAN,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_perf_log_user ON performance_log(user_id, created_at DESC);
