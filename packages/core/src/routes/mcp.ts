/**
 * MCP Routes — REST API for managing MCP server connections.
 *
 * Endpoints:
 * - GET    /api/mcp/servers              — List user's MCP servers
 * - POST   /api/mcp/servers              — Add a new MCP server
 * - PUT    /api/mcp/servers/:id          — Update MCP server config
 * - DELETE /api/mcp/servers/:id          — Delete an MCP server
 * - POST   /api/mcp/servers/:id/connect  — Connect/reconnect to a server
 * - POST   /api/mcp/servers/:id/disconnect — Disconnect from a server
 * - GET    /api/mcp/tools                — List all MCP tools for the user
 */

import { Router } from "express";
import type { AuthenticatedRequest } from "../auth/auth.js";
import type { MCPClientManager, MCPServerConfig } from "../mcp/client-manager.js";
import type { PluginManager } from "../tools/plugin-manager.js";

export function createMcpRouter(
    mcpManager: MCPClientManager,
    plugins: PluginManager,
    db: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> },
): Router {
    const router = Router();

    // GET /api/mcp/servers — list all MCP servers for the user
    router.get("/servers", async (req: AuthenticatedRequest, res) => {
        try {
            const result = await db.query(
                `SELECT id, name, transport, command, args, url, enabled,
                        last_connected_at, last_error, tool_count, created_at, updated_at
                 FROM mcp_servers WHERE user_id = $1
                 ORDER BY created_at DESC`,
                [req.userId!],
            );

            const servers = result.rows.map(row => ({
                ...row,
                connected: mcpManager.getStatus(row.id).connected,
            }));

            res.json(servers);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // POST /api/mcp/servers — create a new MCP server
    router.post("/servers", async (req: AuthenticatedRequest, res) => {
        try {
            const { name, transport, command, args, url, env } = req.body;

            // Validation
            if (!name || typeof name !== "string") {
                res.status(400).json({ error: "name is required" });
                return;
            }
            if (!transport || !["stdio", "http"].includes(transport)) {
                res.status(400).json({ error: "transport must be 'stdio' or 'http'" });
                return;
            }
            if (transport === "stdio" && !command) {
                res.status(400).json({ error: "command is required for stdio transport" });
                return;
            }
            if (transport === "http" && !url) {
                res.status(400).json({ error: "url is required for http transport" });
                return;
            }

            // Check server limit
            const countResult = await db.query(
                "SELECT COUNT(*) as cnt FROM mcp_servers WHERE user_id = $1",
                [req.userId!],
            );
            if (parseInt(countResult.rows[0].cnt, 10) >= 10) {
                res.status(400).json({ error: "Maximum 10 MCP servers per user" });
                return;
            }

            // Insert into DB
            const insertResult = await db.query(
                `INSERT INTO mcp_servers (user_id, name, transport, command, args, url, env_encrypted)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 RETURNING id, name, transport, command, args, url, enabled, tool_count, created_at`,
                [
                    req.userId!,
                    name.trim(),
                    transport,
                    command || null,
                    args || [],
                    url || null,
                    env ? JSON.stringify(env) : null,
                ],
            );

            const server = insertResult.rows[0];

            // Try to connect immediately
            const config: MCPServerConfig = {
                id: server.id,
                userId: req.userId!,
                name: server.name,
                transport: server.transport,
                command: server.command,
                args: server.args || [],
                url: server.url,
                env: env || undefined,
                enabled: true,
            };

            let tools: any[] = [];
            let connectError: string | null = null;
            try {
                tools = await mcpManager.connect(config);
                // Register as plugin so agent can use the tools
                const plugin = mcpManager.createPluginForServer(server.id);
                if (plugin) {
                    await plugins.register(plugin);
                }
            } catch (err) {
                connectError = (err as Error).message;
            }

            res.status(201).json({
                ...server,
                connected: !connectError,
                connectError,
                tools: tools.map(t => ({ name: t.name, description: t.description })),
            });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // PUT /api/mcp/servers/:id — update MCP server config
    router.put("/servers/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const serverId = String(req.params.id);
            const { name, transport, command, args, url, env, enabled } = req.body;

            // Verify ownership
            const existing = await db.query(
                "SELECT id, name FROM mcp_servers WHERE id = $1 AND user_id = $2",
                [serverId, req.userId!],
            );
            if (existing.rows.length === 0) {
                res.status(404).json({ error: "Server not found" });
                return;
            }

            // Build update query
            const updates: string[] = [];
            const values: unknown[] = [];
            let paramIdx = 1;

            if (name !== undefined) { updates.push(`name = $${paramIdx++}`); values.push(name); }
            if (transport !== undefined) { updates.push(`transport = $${paramIdx++}`); values.push(transport); }
            if (command !== undefined) { updates.push(`command = $${paramIdx++}`); values.push(command); }
            if (args !== undefined) { updates.push(`args = $${paramIdx++}`); values.push(args); }
            if (url !== undefined) { updates.push(`url = $${paramIdx++}`); values.push(url); }
            if (env !== undefined) { updates.push(`env_encrypted = $${paramIdx++}`); values.push(JSON.stringify(env)); }
            if (enabled !== undefined) { updates.push(`enabled = $${paramIdx++}`); values.push(enabled); }
            updates.push(`updated_at = now()`);

            if (updates.length === 1) {
                res.status(400).json({ error: "No fields to update" });
                return;
            }

            values.push(serverId);
            const result = await db.query(
                `UPDATE mcp_servers SET ${updates.join(", ")} WHERE id = $${paramIdx}
                 RETURNING id, name, transport, command, args, url, enabled, tool_count, updated_at`,
                values,
            );

            // Disconnect old connection if config changed
            await mcpManager.disconnect(serverId);
            const oldName = existing.rows[0].name;
            const oldPluginName = `mcp-${oldName.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").substring(0, 20)}`;
            await plugins.unregister(oldPluginName).catch(() => {});

            res.json(result.rows[0]);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // DELETE /api/mcp/servers/:id — delete an MCP server
    router.delete("/servers/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const serverId = String(req.params.id);

            // Verify ownership
            const existing = await db.query(
                "SELECT id, name FROM mcp_servers WHERE id = $1 AND user_id = $2",
                [serverId, req.userId!],
            );
            if (existing.rows.length === 0) {
                res.status(404).json({ error: "Server not found" });
                return;
            }

            // Disconnect and unregister plugin
            await mcpManager.disconnect(serverId);
            const serverName = existing.rows[0].name;
            const pluginName = `mcp-${serverName.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").substring(0, 20)}`;
            await plugins.unregister(pluginName).catch(() => {});

            // Delete from DB
            await db.query("DELETE FROM mcp_servers WHERE id = $1", [serverId]);

            res.json({ ok: true });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // POST /api/mcp/servers/:id/connect — connect/reconnect
    router.post("/servers/:id/connect", async (req: AuthenticatedRequest, res) => {
        try {
            const serverId = String(req.params.id);

            const result = await db.query(
                `SELECT id, user_id, name, transport, command, args, url, env_encrypted, enabled
                 FROM mcp_servers WHERE id = $1 AND user_id = $2`,
                [serverId, req.userId!],
            );
            if (result.rows.length === 0) {
                res.status(404).json({ error: "Server not found" });
                return;
            }

            const row = result.rows[0];
            const config: MCPServerConfig = {
                id: row.id,
                userId: row.user_id,
                name: row.name,
                transport: row.transport,
                command: row.command,
                args: row.args || [],
                url: row.url,
                env: row.env_encrypted ? JSON.parse(row.env_encrypted) : undefined,
                enabled: row.enabled,
            };

            const tools = await mcpManager.connect(config);

            // Register plugin
            const plugin = mcpManager.createPluginForServer(serverId);
            if (plugin) {
                await plugins.register(plugin);
            }

            res.json({
                connected: true,
                toolCount: tools.length,
                tools: tools.map(t => ({ name: t.name, description: t.description })),
            });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // POST /api/mcp/servers/:id/disconnect — disconnect
    router.post("/servers/:id/disconnect", async (req: AuthenticatedRequest, res) => {
        try {
            const serverId = String(req.params.id);

            const existing = await db.query(
                "SELECT id, name FROM mcp_servers WHERE id = $1 AND user_id = $2",
                [serverId, req.userId!],
            );
            if (existing.rows.length === 0) {
                res.status(404).json({ error: "Server not found" });
                return;
            }

            await mcpManager.disconnect(serverId);

            // Unregister plugin
            const serverName = existing.rows[0].name;
            const pluginName = `mcp-${serverName.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").substring(0, 20)}`;
            await plugins.unregister(pluginName).catch(() => {});

            res.json({ connected: false });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/mcp/tools — list all MCP tools for the user
    router.get("/tools", (req: AuthenticatedRequest, res) => {
        const tools = mcpManager.getToolsForUser(req.userId!);
        res.json(tools.map(t => ({
            name: t.name,
            description: t.description,
            category: t.category,
            parameters: t.parameters,
            riskLevel: t.riskLevel,
        })));
    });

    return router;
}
