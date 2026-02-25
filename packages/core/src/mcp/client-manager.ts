/**
 * MCP Client Manager — Manages connections to external MCP servers.
 *
 * Each user can configure MCP servers (stdio or HTTP transport).
 * This manager connects to them, discovers their tools, and exposes
 * them as OrbisPlugins so the agent can use them natively.
 *
 * Architecture:
 *   User configures server → MCPClientManager.connect()
 *   → MCP handshake (initialize + listTools)
 *   → Tools converted to ToolDefinition[]
 *   → OrbisPlugin wrapper registered in PluginManager
 *   → Agent uses tools normally (with security gate + approval flow)
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext, ToolCategory, ToolParameter } from "@orbis/shared";
import { logger } from "../logger.js";

const log = logger.child({ module: "mcp" });

const MCP_TOOL_TIMEOUT = 30_000; // 30s per tool call
const MAX_SERVERS_PER_USER = 10;

export interface MCPServerConfig {
    id: string;
    userId: string;
    name: string;
    transport: "stdio" | "http";
    command?: string;
    args?: string[];
    url?: string;
    env?: Record<string, string>;
    enabled: boolean;
}

interface MCPConnection {
    client: Client;
    config: MCPServerConfig;
    tools: ToolDefinition[];
}

/**
 * Convert a JSON Schema type string to ToolParameter type.
 * MCP uses JSON Schema types; Orbis uses a restricted set.
 */
function jsonSchemaTypeToParam(schemaType: unknown): ToolParameter["type"] {
    if (typeof schemaType === "string") {
        switch (schemaType) {
            case "string": return "string";
            case "number":
            case "integer": return "number";
            case "boolean": return "boolean";
            case "array": return "array";
            case "object": return "object";
        }
    }
    return "string"; // default fallback
}

/**
 * Convert an MCP tool's inputSchema to ToolParameter[].
 */
function schemaToParameters(inputSchema: Record<string, unknown>): ToolParameter[] {
    const properties = (inputSchema.properties || {}) as Record<string, Record<string, unknown>>;
    const required = (inputSchema.required || []) as string[];
    const params: ToolParameter[] = [];

    for (const [name, prop] of Object.entries(properties)) {
        params.push({
            name,
            type: jsonSchemaTypeToParam(prop.type),
            description: (prop.description as string) || "",
            required: required.includes(name),
            ...(prop.enum ? { enum: prop.enum as string[] } : {}),
            ...(prop.default !== undefined ? { default: prop.default } : {}),
        });
    }

    return params;
}

/**
 * Sanitize a server name for use as a tool name prefix.
 * Only allow alphanumeric + underscore, max 20 chars.
 */
function sanitizeName(name: string): string {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_|_$/g, "")
        .substring(0, 20);
}

export class MCPClientManager {
    private connections = new Map<string, MCPConnection>();

    constructor(private db: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> }) {}

    /**
     * Connect to an MCP server and discover its tools.
     * Returns the discovered ToolDefinition[] array.
     */
    async connect(config: MCPServerConfig): Promise<ToolDefinition[]> {
        // Disconnect existing connection for this server if any
        if (this.connections.has(config.id)) {
            await this.disconnect(config.id);
        }

        // Check per-user limit
        const userServerCount = Array.from(this.connections.values())
            .filter(c => c.config.userId === config.userId).length;
        if (userServerCount >= MAX_SERVERS_PER_USER) {
            throw new Error(`Maximum ${MAX_SERVERS_PER_USER} MCP servers per user`);
        }

        log.info({ serverId: config.id, name: config.name, transport: config.transport }, "Connecting to MCP server");

        let transport;
        if (config.transport === "stdio") {
            if (!config.command) throw new Error("command is required for stdio transport");
            transport = new StdioClientTransport({
                command: config.command,
                args: config.args || [],
                env: config.env || undefined,
                stderr: "pipe",
            });
        } else {
            if (!config.url) throw new Error("url is required for http transport");
            transport = new StreamableHTTPClientTransport(new URL(config.url));
        }

        const client = new Client(
            { name: "orbis", version: "1.0.0" },
            { capabilities: {} },
        );

        try {
            await client.connect(transport);
        } catch (err) {
            // Update DB with error
            await this.db.query(
                `UPDATE mcp_servers SET last_error = $1, updated_at = now() WHERE id = $2`,
                [(err as Error).message, config.id],
            ).catch(() => {});
            throw new Error(`MCP connection failed: ${(err as Error).message}`, { cause: err });
        }

        // Discover tools
        let mcpTools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> = [];
        try {
            const result = await client.listTools();
            mcpTools = (result.tools || []) as typeof mcpTools;
        } catch (err) {
            await client.close().catch(() => {});
            throw new Error(`MCP listTools failed: ${(err as Error).message}`, { cause: err });
        }

        // Convert MCP tools to ToolDefinition[]
        const prefix = `mcp_${sanitizeName(config.name)}`;
        const tools: ToolDefinition[] = mcpTools.map((mcpTool) => ({
            name: `${prefix}_${mcpTool.name}`,
            description: mcpTool.description || `MCP tool: ${mcpTool.name}`,
            category: "utility" as ToolCategory,
            parameters: schemaToParameters(mcpTool.inputSchema || {}),
            riskLevel: "medium" as const,
            cost: 1,
            timeout: MCP_TOOL_TIMEOUT,
        }));

        // Store connection
        this.connections.set(config.id, { client, config, tools });

        // Update DB
        await this.db.query(
            `UPDATE mcp_servers SET last_connected_at = now(), last_error = NULL, tool_count = $1, updated_at = now() WHERE id = $2`,
            [tools.length, config.id],
        ).catch(err => log.warn({ err, serverId: config.id }, "Failed to update mcp_servers"));

        log.info({ serverId: config.id, name: config.name, toolCount: tools.length }, "MCP server connected");
        return tools;
    }

    /**
     * Execute an MCP tool call.
     * The toolName includes the mcp_{serverName}_ prefix.
     */
    async callTool(serverId: string, mcpToolName: string, args: Record<string, unknown>): Promise<ToolResult> {
        const conn = this.connections.get(serverId);
        if (!conn) {
            return { success: false, error: `MCP server ${serverId} not connected` };
        }

        try {
            const result = await conn.client.callTool({
                name: mcpToolName,
                arguments: args,
            });

            // Extract text content from MCP result
            const content = (result as any).content;
            if (Array.isArray(content)) {
                const textParts = content
                    .filter((c: any) => c.type === "text")
                    .map((c: any) => c.text);
                const text = textParts.join("\n");

                return {
                    success: !(result as any).isError,
                    data: text || JSON.stringify(content),
                    error: (result as any).isError ? text : undefined,
                };
            }

            return { success: true, data: JSON.stringify(result) };
        } catch (err) {
            log.error({ serverId, mcpToolName, err }, "MCP tool call failed");
            return { success: false, error: (err as Error).message };
        }
    }

    /**
     * Disconnect from an MCP server.
     */
    async disconnect(serverId: string): Promise<void> {
        const conn = this.connections.get(serverId);
        if (!conn) return;

        try {
            await conn.client.close();
        } catch (err) {
            log.warn({ serverId, err }, "Error closing MCP connection");
        }
        this.connections.delete(serverId);
        log.info({ serverId }, "MCP server disconnected");
    }

    /**
     * Disconnect all servers for a user.
     */
    async disconnectUser(userId: string): Promise<void> {
        const userServers = Array.from(this.connections.entries())
            .filter(([, conn]) => conn.config.userId === userId);
        for (const [serverId] of userServers) {
            await this.disconnect(serverId);
        }
    }

    /**
     * Get all discovered tools for a specific user.
     */
    getToolsForUser(userId: string): ToolDefinition[] {
        const tools: ToolDefinition[] = [];
        for (const conn of this.connections.values()) {
            if (conn.config.userId === userId) {
                tools.push(...conn.tools);
            }
        }
        return tools;
    }

    /**
     * Check if a tool name belongs to an MCP server.
     * Returns the serverId and original MCP tool name if found.
     */
    resolveToolName(toolName: string): { serverId: string; mcpToolName: string } | null {
        for (const [serverId, conn] of this.connections) {
            const prefix = `mcp_${sanitizeName(conn.config.name)}_`;
            if (toolName.startsWith(prefix)) {
                return { serverId, mcpToolName: toolName.substring(prefix.length) };
            }
        }
        return null;
    }

    /**
     * Create an OrbisPlugin wrapper for all MCP tools of a given server.
     * This plugin can be registered with PluginManager.
     */
    createPluginForServer(serverId: string): OrbisPlugin | null {
        const conn = this.connections.get(serverId);
        if (!conn || conn.tools.length === 0) return null;

        const prefix = `mcp_${sanitizeName(conn.config.name)}_`;
        const pluginName = `mcp-${sanitizeName(conn.config.name)}`;
        const callTool = this.callTool.bind(this);
        const disconnect = this.disconnect.bind(this);

        return {
            name: pluginName,
            version: "1.0.0",
            description: `MCP server: ${conn.config.name}`,
            tools: conn.tools,
            async execute(toolName: string, params: Record<string, unknown>, _context: ToolContext): Promise<ToolResult> {
                // Strip prefix to get original MCP tool name
                const mcpToolName = toolName.startsWith(prefix)
                    ? toolName.substring(prefix.length)
                    : toolName;
                return callTool(serverId, mcpToolName, params);
            },
            async cleanup() {
                await disconnect(serverId);
            },
        };
    }

    /**
     * Get connection status for a server.
     */
    getStatus(serverId: string): { connected: boolean; toolCount: number } {
        const conn = this.connections.get(serverId);
        return {
            connected: !!conn,
            toolCount: conn?.tools.length || 0,
        };
    }

    /**
     * Get all connected server IDs.
     */
    getConnectedServers(): string[] {
        return Array.from(this.connections.keys());
    }

    /**
     * Disconnect all MCP servers (for shutdown).
     */
    async disconnectAll(): Promise<void> {
        const serverIds = Array.from(this.connections.keys());
        for (const serverId of serverIds) {
            await this.disconnect(serverId);
        }
    }
}
