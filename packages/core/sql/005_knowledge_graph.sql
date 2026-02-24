-- 005_knowledge_graph.sql — Entity-relationship memory layer
-- Adds entity extraction and relationship tracking on top of existing pgvector memories.

-- Entities: people, companies, projects, topics, tools, concepts
CREATE TABLE IF NOT EXISTS entities (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    properties JSONB DEFAULT '{}',
    embedding vector(1536),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, name, entity_type)
);

-- Relationships between entities
CREATE TABLE IF NOT EXISTS relationships (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    source_id BIGINT REFERENCES entities(id) ON DELETE CASCADE,
    target_id BIGINT REFERENCES entities(id) ON DELETE CASCADE,
    relation_type TEXT NOT NULL,
    weight NUMERIC(3,2) DEFAULT 1.0,
    properties JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, source_id, target_id, relation_type)
);

CREATE INDEX IF NOT EXISTS idx_entities_user ON entities(user_id);
CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(user_id, entity_type);
CREATE INDEX IF NOT EXISTS idx_entities_embedding ON entities USING ivfflat (embedding vector_cosine_ops) WITH (lists = 20);
CREATE INDEX IF NOT EXISTS idx_relationships_source ON relationships(source_id);
CREATE INDEX IF NOT EXISTS idx_relationships_target ON relationships(target_id);
