# Plan: Simplify Orbis to Single-Tenant (Single Owner)

## Summary

Remove multi-user concepts (registration, admin roles, per-user data filtering) while keeping
web login for security. The goal: one Orbis instance = one owner. Channel contact identifiers
(`tg_`, `wa_`, `dc_`, etc.) stay — they identify people chatting with the agent, not Orbis users.

## Key Insight

There are TWO kinds of "userId" in the codebase:
1. **Owner userId** — the person who installed Orbis, logs into the dashboard (UUID like `usr_abc123`)
2. **Contact userId** — people who message Orbis via channels (`tg_123`, `wa_+1555`, `dc_987`)

We simplify #1 (only one owner, no registration, no roles). We keep #2 (contacts need isolation).

---

## Phase 1: Lock Registration (Backend)

**File: `packages/core/src/auth/auth.ts`**
- In `register()`: Add check at the top — if any user exists, reject with 403 "Registration closed"
- Remove `requireAdmin` middleware (delete the function)
- Remove `role` parameter from `AuthUser` interface — always "admin" (or remove role concept entirely)
- Remove role from `generateTokens()` JWT payload (simplify)
- Keep: `login()`, `refresh()`, `revokeAll()`, `getUser()`, `requireAuth()`, `verifyAccessToken()`

**File: `packages/core/src/server.ts`** (auth routes)
- `/api/auth/register` route: Keep it (setup.sh needs it), but the register() method itself
  rejects if a user already exists
- Remove the `rateLimit` from register (it's already locked by the user-exists check)

## Phase 2: Simplify Frontend Auth

**File: `packages/web/src/auth/AuthContext.tsx`**
- Remove `register` method from `AuthContextValue` interface
- Remove `register` function implementation
- Remove `register` from provider value

**File: `packages/web/src/app/main.tsx`**
- Remove `RegisterPage` import
- Remove `"register"` from the `Page` type union
- Remove the `if (page === "register")` branch
- Remove `onNavigateToRegister` prop from `LoginPage`

**File: `packages/web/src/pages/LoginPage.tsx`**
- Remove `onNavigateToRegister` prop
- Remove the "Don't have an account? Create one" footer section
- Update the subtitle from "Sign in to your account" to "Sign in to Orbis"

**File: `packages/web/src/pages/RegisterPage.tsx`**
- Delete this file entirely (no longer used)

## Phase 3: Remove Per-User Filtering from Dashboard Queries

These are API endpoints the owner uses via the web dashboard. In single-tenant, the owner
should see ALL data (including sessions from channels like Telegram, WhatsApp, etc.).

**File: `packages/core/src/server.ts`** (API routes)

| Route | Change |
|-------|--------|
| `GET /api/sessions` | Remove `WHERE s.user_id = $1` — show all sessions |
| `GET /api/audit` | Remove `WHERE user_id = $1` — show all audit entries |
| `GET /api/notifications` | Remove `WHERE user_id = $1` — show all notifications |
| `POST /api/notifications/:id/read` | Remove `AND user_id = $2` — owner can mark any as read |
| `GET /api/memory` | Remove userId param from `memory.list()` — show all |
| `GET /api/memory/search` | Remove userId param from `memory.search()` — search all |
| `GET /api/knowledge` | Remove userId param from `knowledgeBase.listDocuments()` — show all |
| `POST /api/knowledge/upload` | Keep userId in addDocument (still tracks who uploaded) |
| `DELETE /api/knowledge/:id` | Remove userId param from `deleteDocument()` — owner can delete any |
| `GET /api/knowledge/search` | Remove userId param from `search()` — search all |
| `GET /api/preferences/*` | Keep as-is (always the authenticated owner's prefs) |
| `PUT /api/preferences/*` | Keep as-is |
| `GET /api/integrations/config` | Keep (owner's own config) |
| `PUT /api/integrations/config/:id` | Keep (owner's own config) |
| `GET /api/scheduler/tasks` | Remove userId from `listTasks()` — show all |
| `GET /api/scheduler/reminders` | Remove userId from `listReminders()` — show all |

**File: `packages/core/src/memory/memory-manager.ts`**
- `list()`: Remove `WHERE user_id = $1` — list all memories
- `search()`: Remove userId filter — search all memories
- `recall()`: Remove userId filter — recall from all memories
- Keep `set()` userId param — still records who/what created the memory

**File: `packages/core/src/knowledge/knowledge-base.ts`**
- `listDocuments()`: Remove userId filter
- `deleteDocument()`: Remove userId ownership check
- `search()`: Remove userId filter
- Keep userId in `addDocument()` for tracking

**File: `packages/core/src/scheduler/scheduler.ts`**
- `listTasks()`: Remove userId filter
- `listReminders()`: Remove userId filter
- Keep userId in `createTask()` / `createReminder()` for tracking

## Phase 4: Simplify MCP (Remove Per-User Isolation)

**File: `packages/core/src/mcp/client-manager.ts`**
- Remove `userId` from `MCPServerConfig` interface
- Remove `disconnectUser()` method
- `getToolsForUser()` → rename to `getAllTools()` — return ALL connected tools
- Remove per-user server count check in `connect()` (keep global limit of 10)

**File: `packages/core/src/routes/mcp.ts`**
- `GET /servers`: Remove `WHERE user_id = $1` — list ALL MCP servers
- `POST /servers`: Remove `WHERE user_id = $1` from count check, remove `user_id` from INSERT
- `PUT /servers/:id`: Remove `AND user_id = $2` from ownership check
- `DELETE /servers/:id`: Remove `AND user_id = $2`
- `POST /servers/:id/connect`: Remove `AND user_id = $2`
- `POST /servers/:id/disconnect`: Remove `AND user_id = $2`
- `GET /tools`: Use `getAllTools()` instead of `getToolsForUser(userId)`

**File: `packages/core/src/server.ts`** (MCP startup)
- Line 369: When loading MCP servers at startup, remove userId from config
- Line 397: `agent.setMcpManager()` stays

**File: `packages/core/src/agent/agent.ts`** (MCP in agent loop)
- Where it calls `mcpManager.getToolsForUser(userId)` → change to `mcpManager.getAllTools()`

## Phase 5: Relax WebSocket Session Ownership

**File: `packages/core/src/server.ts`** (WebSocket handler)
- Lines 707-719: Remove the session ownership verification check
  (`sessResult.rows[0].user_id !== userId`). In single-tenant, if you're authenticated,
  you're the owner and can access any session.

## Phase 6: Simplify CRM Queries

**File: `packages/core/src/routes/crm.ts`**
- Remove `WHERE user_id = $1` from ALL GET queries (contacts, appointments, invoices, deals, stats)
- Remove `AND user_id = $2` from UPDATE/DELETE queries
- Keep `user_id` in INSERT queries (use `req.userId!` — tracks ownership)

## Phase 7: Simplify Other Services

**File: `packages/core/src/email/email-config-service.ts`**
- `get()` / `resolve()` / `delete()`: Remove userId filter — there's only one email config
- Keep `save()` userId for the INSERT

**File: `packages/core/src/security/adaptive-gate.ts`**
- Keep as-is. Trust scoring per-userId is useful even for contacts (different contacts
  have different trust levels with the agent's tools)

**File: `packages/core/src/ledger/decision-ledger.ts`**
- Keep as-is. Audit trail per-userId tracks which contact triggered which decision

**File: `packages/core/src/cognition/knowledge-graph.ts`**
- Keep as-is. Entity extraction per-contact is the correct behavior

**File: `packages/core/src/security/execution-proofs.ts`**
- Keep as-is. Proofs per-userId track which contact's message triggered tool execution

**File: `packages/core/src/sentinel/context-sentinel.ts`**
- Keep as-is. Sentinel monitors all sessions regardless

## Phase 8: SQL Schema Update

**File: `packages/core/sql/016_single_tenant.sql`** (new migration)
- Make `mcp_servers.user_id` nullable (no longer required)
- No other schema changes needed — user_id columns stay for data tracking,
  we just stop filtering by them in dashboard queries

## What NOT to Change

- **Channel userId generation** (`tg_`, `wa_`, `dc_`, etc.) — contacts stay isolated
- **Agent processMessage()** — still receives userId per contact
- **Sessions table** — still stores user_id per session (for tracking)
- **Cognition layers** — all per-userId (correct for per-contact context)
- **Security gate / adaptive gate** — per-userId trust (correct for contacts)
- **Decision ledger** — per-userId audit (correct)
- **setup.sh** — still creates the owner via `/api/auth/register`
- **WebSocket auth flow** — still requires JWT (security)
- **JWT / refresh tokens** — still needed for web login

## Estimated Impact

- ~15 files modified
- ~1 file deleted (RegisterPage.tsx)
- ~1 file created (migration 016)
- 0 new dependencies
- All existing functionality preserved
- Dashboard now shows ALL data (cross-channel visibility)
