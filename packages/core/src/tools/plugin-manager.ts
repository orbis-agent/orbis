/**
 * Plugin Manager — Load, register, and execute tool plugins.
 *
 * Plugins are self-contained NPM packages that implement OrbisPlugin.
 * The manager handles lifecycle (init, execute, cleanup) and
 * converts tools to the LLM's expected format.
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";
import { ToolError } from "@orbis/shared";
import { eventBus } from "../events/event-bus.js";

export class PluginManager {
    private plugins = new Map<string, OrbisPlugin>();
    private toolToPlugin = new Map<string, string>();  // toolName → pluginName

    /** Register a plugin and its tools.
     *  NOTE: initialize() is NOT called here — the caller (loadPlugins in server.ts)
     *  is responsible for calling initialize() with the correct config/dependencies
     *  before registering. Calling it again with {} would overwrite plugin state. */
    async register(plugin: OrbisPlugin): Promise<void> {
        if (this.plugins.has(plugin.name)) {
            console.warn(`[PLUGINS] Plugin "${plugin.name}" already registered, replacing...`);
        }

        this.plugins.set(plugin.name, plugin);

        // Map each tool to its plugin
        for (const tool of plugin.tools) {
            this.toolToPlugin.set(tool.name, plugin.name);
        }

        eventBus.emit({ type: "plugin.registered", pluginName: plugin.name, toolCount: plugin.tools.length });
        console.log(`[PLUGINS] Registered "${plugin.name}" (${plugin.tools.length} tools)`);
    }

    /** Unregister and cleanup a plugin */
    async unregister(name: string): Promise<void> {
        const plugin = this.plugins.get(name);
        if (!plugin) return;

        if (plugin.cleanup) await plugin.cleanup();

        for (const tool of plugin.tools) {
            this.toolToPlugin.delete(tool.name);
        }
        this.plugins.delete(name);
    }

    /** Execute a tool by name */
    async execute(
        toolName: string,
        params: Record<string, unknown>,
        context: ToolContext,
    ): Promise<ToolResult> {
        const pluginName = this.toolToPlugin.get(toolName);
        if (!pluginName) {
            throw new ToolError(`Tool "${toolName}" not found in any registered plugin`, toolName);
        }

        const plugin = this.plugins.get(pluginName)!;
        const startTime = Date.now();

        try {
            const result = await plugin.execute(toolName, params, context);
            console.log(`[PLUGINS] ${toolName} completed in ${Date.now() - startTime}ms`);
            return result;
        } catch (err) {
            eventBus.emit({ type: "plugin.error", pluginName: pluginName, toolName, error: (err as Error).message });
            console.error(`[PLUGINS] ${toolName} failed:`, (err as Error).message);
            return {
                success: false,
                error: (err as Error).message,
            };
        }
    }

    /** List all registered tools (for LLM tool definitions) */
    listTools(): ToolDefinition[] {
        const tools: ToolDefinition[] = [];
        for (const plugin of this.plugins.values()) {
            tools.push(...plugin.tools);
        }
        return tools;
    }

    /** Get a single tool definition */
    getTool(name: string): ToolDefinition | undefined {
        for (const plugin of this.plugins.values()) {
            const tool = plugin.tools.find(t => t.name === name);
            if (tool) return tool;
        }
        return undefined;
    }

    /** Convert tools to Anthropic's API format.
     *  If allowedMcpToolNames is provided, only MCP tools in the set are included.
     *  Non-MCP tools are always included. */
    toAnthropicFormat(allowedMcpToolNames?: Set<string>): object[] {
        let tools = this.listTools();
        if (allowedMcpToolNames) {
            tools = tools.filter(t =>
                !t.name.startsWith("mcp_") || allowedMcpToolNames.has(t.name),
            );
        }
        return tools.map(tool => ({
            name: tool.name,
            description: tool.description,
            input_schema: {
                type: "object",
                properties: Object.fromEntries(
                    tool.parameters.map(p => [p.name, {
                        type: p.type,
                        description: p.description,
                        ...(p.enum ? { enum: p.enum } : {}),
                        ...(p.default !== undefined ? { default: p.default } : {}),
                    }]),
                ),
                required: tool.parameters.filter(p => p.required).map(p => p.name),
            },
        }));
    }

    /** Cleanup all plugins */
    async cleanupAll(): Promise<void> {
        for (const [name, plugin] of this.plugins) {
            if (plugin.cleanup) {
                try { await plugin.cleanup(); }
                catch (err) { console.error(`[PLUGINS] Cleanup failed for ${name}:`, (err as Error).message); }
            }
        }
        this.plugins.clear();
        this.toolToPlugin.clear();
    }
}
