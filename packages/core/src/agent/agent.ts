/**
 * Orbis Agent — The main agent loop.
 *
 * Combines:
 * - OpenClaw: Memory injection, skill loading, context compaction
 * - Jarvis: Tool execution with security gate, approval flow, audit logging
 *
 * The loop: User message → LLM thinks → Tool call → Execute → Result → LLM reasons → ...
 */

import type {
    LLMMessage, LLMContentBlock, SessionChannel,
    ToolResult, OrbisEvent, SessionMessage,
} from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { MemoryManager } from "../memory/memory-manager.js";
import type { PluginManager } from "../tools/plugin-manager.js";
import type { DatabaseClient } from "../db/client.js";
import { SecurityGate } from "../security/gate.js";
import { generateId, truncate } from "@orbis/shared";

const MAX_ITERATIONS = 25;
const MAX_TOKENS = 8192;

export class OrbisAgent {
    private security = new SecurityGate();

    constructor(
        private provider: LLMProvider,
        private memory: MemoryManager,
        private plugins: PluginManager,
        private db: DatabaseClient,
    ) {}

    /** Create a new session */
    async createSession(userId: string, channel: SessionChannel) {
        const id = generateId("sess");
        await this.db.query(
            `INSERT INTO sessions (id, user_id, channel, status, created_at, updated_at)
             VALUES ($1, $2, $3, 'active', NOW(), NOW())`,
            [id, userId, channel],
        );
        return { id, userId, channel, status: "active" as const };
    }

    /** Get session message history */
    async getHistory(sessionId: string): Promise<SessionMessage[]> {
        const result = await this.db.query(
            `SELECT role, content, tool_name, created_at
             FROM messages WHERE session_id = $1
             ORDER BY created_at ASC LIMIT 50`,
            [sessionId],
        );
        return result.rows.map((r: any) => ({
            role: r.role,
            content: r.content,
            toolName: r.tool_name,
            timestamp: new Date(r.created_at),
        }));
    }

    /** Process a user message through the agent loop */
    async processMessage(
        sessionId: string,
        userId: string,
        userMessage: string,
        channel: SessionChannel,
        onEvent?: (event: OrbisEvent) => void,
    ): Promise<string> {
        const emit = onEvent || (() => {});

        // Store user message
        await this.storeMessage(sessionId, "user", userMessage);

        // Build context
        const history = await this.getHistory(sessionId);
        const memoryContext = await this.memory.buildContext(userId);
        const tools = this.plugins.toAnthropicFormat();

        // Build system prompt
        const systemPrompt = this.buildSystemPrompt(memoryContext);

        // Build message array
        const messages: LLMMessage[] = history.map(h => ({
            role: h.role as any,
            content: typeof h.content === "string" ? h.content : JSON.stringify(h.content),
        }));

        let iteration = 0;
        let finalResponse = "";

        while (iteration < MAX_ITERATIONS) {
            iteration++;

            const options: ChatOptions = {
                maxTokens: MAX_TOKENS,
                system: systemPrompt,
                tools: tools.length > 0 ? tools : undefined,
            };

            const response = await this.provider.chat(messages, options);

            // Case 1: Final answer (no tool use)
            if (response.stop_reason === "end_turn" || response.stop_reason === "stop") {
                const textBlocks = response.content.filter(b => b.type === "text");
                finalResponse = textBlocks.map(b => b.text || "").join("\n");
                break;
            }

            // Case 2: Tool use
            if (response.stop_reason === "tool_use") {
                messages.push({ role: "assistant", content: response.content as any });

                const toolCalls = response.content.filter(b => b.type === "tool_use");
                const toolResults: LLMContentBlock[] = [];

                for (const call of toolCalls) {
                    const toolName = call.name!;
                    const toolArgs = (call.input || {}) as Record<string, unknown>;
                    const toolId = call.id!;

                    emit({
                        type: "tool.started",
                        sessionId,
                        toolName,
                    });

                    // Security check
                    const toolDef = this.plugins.getTool(toolName);
                    if (toolDef) {
                        const check = await this.security.checkTool(toolDef, toolArgs);
                        if (!check.allowed) {
                            toolResults.push({
                                type: "tool_result",
                                id: toolId,
                                content: `Blocked: ${check.reason}`,
                                is_error: true,
                            });
                            continue;
                        }
                    }

                    // Execute tool
                    const context = {
                        sessionId,
                        userId,
                        workspace: `/tmp/orbis-workspace/${sessionId.replace(/[^a-zA-Z0-9-]/g, "")}`,
                        provider: this.provider.name,
                    };

                    const result = await this.plugins.execute(toolName, toolArgs, context);

                    emit({
                        type: "tool.completed",
                        sessionId,
                        toolName,
                        result,
                    });

                    // Store tool result
                    await this.storeMessage(sessionId, "tool", result, toolName);

                    toolResults.push({
                        type: "tool_result",
                        id: toolId,
                        content: truncate(JSON.stringify(result.data || result.error), 10000),
                        is_error: !result.success,
                    });
                }

                messages.push({ role: "user", content: toolResults as any });
                continue;
            }

            // Unexpected stop reason
            const textBlocks = response.content.filter(b => b.type === "text");
            finalResponse = textBlocks.map(b => b.text || "").join("\n") || "I encountered an issue. Please try again.";
            break;
        }

        // Store assistant response
        await this.storeMessage(sessionId, "assistant", finalResponse);

        return finalResponse;
    }

    private buildSystemPrompt(memoryContext: string): string {
        return `You are Orbis, an AI assistant that can see, hear, speak, and take action.

You have access to tools that let you browse the web, search for information,
send emails, analyze data, and much more. Use them proactively to help the user.

Be concise, helpful, and action-oriented. When given a task, execute it rather
than just explaining how to do it.

${memoryContext}

Current date: ${new Date().toISOString().split("T")[0]}`;
    }

    private async storeMessage(sessionId: string, role: string, content: unknown, toolName?: string) {
        await this.db.query(
            `INSERT INTO messages (session_id, role, content, tool_name, created_at)
             VALUES ($1, $2, $3, $4, NOW())`,
            [sessionId, role, JSON.stringify(content), toolName || null],
        );
    }
}
