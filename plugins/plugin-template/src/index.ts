/**
 * Plugin Template — Use this as a starting point for your own Orbis plugins.
 *
 * A plugin is a collection of tools that the agent can use.
 * Each tool has a name, description, parameters, and an execute function.
 *
 * To create your own plugin:
 * 1. Copy this directory
 * 2. Rename the package in package.json
 * 3. Define your tools below
 * 4. Register the plugin in the core server
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";

const tools: ToolDefinition[] = [
    {
        name: "example_tool",
        description: "An example tool that echoes back the input. Replace this with your own tool.",
        category: "utility",
        riskLevel: "low",
        cost: 0,
        parameters: [
            {
                name: "message",
                type: "string",
                description: "The message to echo back",
                required: true,
            },
        ],
    },
];

const plugin: OrbisPlugin = {
    name: "template",
    version: "0.1.0",
    description: "Template plugin — copy and modify to create your own",
    tools,

    async initialize() {
        console.log("[PLUGIN:template] Initialized");
    },

    async execute(toolName: string, params: Record<string, unknown>, _context: ToolContext): Promise<ToolResult> {
        switch (toolName) {
            case "example_tool":
                return {
                    success: true,
                    data: { echo: params.message, timestamp: new Date().toISOString() },
                };

            default:
                return { success: false, error: `Unknown tool: ${toolName}` };
        }
    },

    async cleanup() {
        console.log("[PLUGIN:template] Cleaned up");
    },
};

export default plugin;
