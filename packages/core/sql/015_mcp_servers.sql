-- Migration 015: MCP Servers
-- This table is already created in init.sql.
-- This file exists as a migration marker for existing databases.
-- Safe to re-run: uses IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS mcp_servers (
    id TEXT PRIMARY KEY DEFAULT 'mcp_' || substr(md5(random()::text), 1, 12),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    transport TEXT NOT NULL CHECK (transport IN ('stdio', 'http')),
    command TEXT,
    args TEXT[] DEFAULT '{}',
    url TEXT,
    env_encrypted TEXT,
    enabled BOOLEAN DEFAULT true,
    last_connected_at TIMESTAMPTZ,
    last_error TEXT,
    tool_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_servers_user ON mcp_servers(user_id);
