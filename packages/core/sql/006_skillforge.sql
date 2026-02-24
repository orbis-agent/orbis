-- 006_skillforge.sql — Self-generated tool persistence
-- Stores tools that the agent creates on-the-fly when no existing tool matches.

CREATE TABLE IF NOT EXISTS forged_skills (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    script_content TEXT NOT NULL,
    parameters JSONB DEFAULT '[]',
    use_count INTEGER DEFAULT 0,
    is_approved BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_forged_skills_user ON forged_skills(user_id);
