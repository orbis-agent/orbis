/**
 * Migration 016: Single-Tenant Simplification
 *
 * Makes user_id columns nullable in tables where per-user filtering
 * has been removed. The owner is tracked via auth, but data tables
 * no longer require user_id for filtering in single-tenant mode.
 */

-- MCP servers no longer require user_id (global tools for the owner)
ALTER TABLE mcp_servers
    ALTER COLUMN user_id DROP NOT NULL;

-- Update existing NULL user_id to a sentinel value for compatibility
-- (Not strictly necessary, but helps with data integrity)
COMMENT ON COLUMN mcp_servers.user_id IS 'Legacy column - NULL for single-tenant installations';

-- No other schema changes needed
-- Other tables keep user_id for tracking which contact/channel the data belongs to
