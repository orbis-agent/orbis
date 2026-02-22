/**
 * Orbis Agent — The main agent loop.
 *
 * Combines:
 * - OpenClaw: Memory injection, skill loading, context compaction
 * - Jarvis: Tool execution with security gate, approval flow, audit logging
 *
 * The loop: User message → LLM thinks → Tool call → Execute → Result → LLM reasons → ...
 *
 * Context compaction: when conversation exceeds COMPACTION_THRESHOLD messages,
 * older messages are summarized and replaced with a compact summary to keep
 * the context window manageable.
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
import { loadSkill, listSkills } from "../skills/loader.js";
import { generateId, truncate } from "@orbis/shared";

const MAX_ITERATIONS = 25;
const MAX_TOKENS = 8192;
const COMPACTION_THRESHOLD = 30; // messages before compaction kicks in
const COMPACTION_KEEP_RECENT = 10; // keep last N messages uncompacted

/** Built-in tool: load_skill — lets the agent load detailed skill instructions */
const LOAD_SKILL_TOOL = {
    name: "load_skill",
    description: "Load detailed instructions for a specific skill. Use this when the user's request matches an available skill. The skill will provide step-by-step instructions for completing the task.",
    input_schema: {
        type: "object",
        properties: {
            slug: {
                type: "string",
                description: "The skill slug to load (from the available skills list)",
            },
        },
        required: ["slug"],
    },
};

/** Built-in tool: save_memory — lets the agent remember things about the user */
const SAVE_MEMORY_TOOL = {
    name: "save_memory",
    description: "Save important information about the user for future conversations. Use this to remember preferences, facts, instructions, or context that will be useful later.",
    input_schema: {
        type: "object",
        properties: {
            key: {
                type: "string",
                description: "Short key for the memory (e.g., 'favorite_color', 'company_name')",
            },
            content: {
                type: "string",
                description: "The information to remember",
            },
            category: {
                type: "string",
                enum: ["preference", "fact", "instruction", "context"],
                description: "Category of memory: preference (user likes/dislikes), fact (about the user), instruction (how to do things), context (situation details)",
            },
        },
        required: ["key", "content", "category"],
    },
};

export class OrbisAgent {
    private security = new SecurityGate();
    private loadedSkills = new Map<string, string>(); // sessionId → skill instructions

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
             ORDER BY created_at ASC LIMIT 100`,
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

        // Build context with semantic memory recall
        const history = await this.getHistory(sessionId);
        const memoryContext = await this.memory.buildContext(userId, userMessage);
        const pluginTools = this.plugins.toAnthropicFormat();

        // Add built-in tools (skills, memory)
        const tools = [...pluginTools, LOAD_SKILL_TOOL, SAVE_MEMORY_TOOL];

        // Build system prompt with skills and loaded skill instructions
        const skillInstructions = this.loadedSkills.get(sessionId) || "";
        const systemPrompt = this.buildSystemPrompt(memoryContext, skillInstructions);

        // Build message array with context compaction
        const messages = await this.buildMessages(sessionId, history);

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

                // Execute tool calls in parallel when possible
                const toolResults = await this.executeToolCalls(
                    toolCalls, sessionId, userId, emit,
                );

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

    // ─── Context Compaction ─────────────────────────────

    /**
     * Build the messages array for the LLM, applying compaction if needed.
     *
     * When a conversation exceeds COMPACTION_THRESHOLD messages:
     * 1. Summarize the older messages using the LLM
     * 2. Store the summary in context_summaries table
     * 3. Prepend the summary as a system message
     * 4. Only include the most recent COMPACTION_KEEP_RECENT messages
     */
    private async buildMessages(sessionId: string, history: SessionMessage[]): Promise<LLMMessage[]> {
        if (history.length <= COMPACTION_THRESHOLD) {
            // No compaction needed
            return history.map(h => ({
                role: h.role as any,
                content: typeof h.content === "string" ? h.content : JSON.stringify(h.content),
            }));
        }

        // Check if we already have a recent summary
        const existingSummary = await this.getLatestSummary(sessionId);
        const messagesAfterSummary = existingSummary
            ? history.filter(h => h.timestamp > new Date(existingSummary.createdAt))
            : history;

        // If even after existing summary we have too many messages, generate a new summary
        if (messagesAfterSummary.length > COMPACTION_THRESHOLD) {
            const toSummarize = messagesAfterSummary.slice(0, -COMPACTION_KEEP_RECENT);
            const summary = await this.summarizeMessages(toSummarize, existingSummary?.summary);
            await this.storeSummary(sessionId, summary, toSummarize.length);

            const recentMessages = messagesAfterSummary.slice(-COMPACTION_KEEP_RECENT);
            return [
                { role: "user", content: `[Previous conversation summary]\n${summary}` },
                { role: "assistant", content: "I understand the context from our previous conversation. How can I help you now?" },
                ...recentMessages.map(h => ({
                    role: h.role as any,
                    content: typeof h.content === "string" ? h.content : JSON.stringify(h.content),
                })),
            ];
        }

        // Use existing summary + remaining messages
        if (existingSummary) {
            return [
                { role: "user", content: `[Previous conversation summary]\n${existingSummary.summary}` },
                { role: "assistant", content: "I understand the context from our previous conversation. How can I help you now?" },
                ...messagesAfterSummary.map(h => ({
                    role: h.role as any,
                    content: typeof h.content === "string" ? h.content : JSON.stringify(h.content),
                })),
            ];
        }

        // Fallback: just use all messages
        return history.map(h => ({
            role: h.role as any,
            content: typeof h.content === "string" ? h.content : JSON.stringify(h.content),
        }));
    }

    /** Use the LLM to summarize a set of messages */
    private async summarizeMessages(messages: SessionMessage[], previousSummary?: string): Promise<string> {
        const conversationText = messages.map(m => {
            const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
            return `${m.role}: ${truncate(content, 500)}`;
        }).join("\n");

        const prompt = previousSummary
            ? `Here is a previous summary of the conversation:\n${previousSummary}\n\nAnd here are the new messages:\n${conversationText}\n\nCreate an updated, comprehensive summary that captures all key information, decisions, tasks completed, and context needed to continue the conversation. Be concise but thorough. Focus on facts, decisions, and action items.`
            : `Summarize this conversation, capturing all key information, decisions, tasks completed, and context needed to continue. Be concise but thorough. Focus on facts, decisions, and action items.\n\n${conversationText}`;

        try {
            const response = await this.provider.chat(
                [{ role: "user", content: prompt }],
                { maxTokens: 1024, system: "You are a conversation summarizer. Output only the summary, nothing else." },
            );

            const textBlocks = response.content.filter(b => b.type === "text");
            return textBlocks.map(b => b.text || "").join("\n") || "No summary generated.";
        } catch (err) {
            console.error("[AGENT] Compaction failed:", (err as Error).message);
            // Fallback: simple truncation
            return `Conversation with ${messages.length} messages. Last topics discussed: ${
                messages.slice(-5).map(m => {
                    const c = typeof m.content === "string" ? m.content : "";
                    return truncate(c, 100);
                }).join("; ")
            }`;
        }
    }

    private async getLatestSummary(sessionId: string): Promise<{ summary: string; createdAt: string } | null> {
        const result = await this.db.query(
            `SELECT summary, created_at FROM context_summaries
             WHERE session_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [sessionId],
        );
        if (result.rows.length === 0) return null;
        return { summary: result.rows[0].summary, createdAt: result.rows[0].created_at };
    }

    private async storeSummary(sessionId: string, summary: string, messagesCovered: number): Promise<void> {
        await this.db.query(
            `INSERT INTO context_summaries (session_id, summary, messages_covered, created_at)
             VALUES ($1, $2, $3, NOW())`,
            [sessionId, summary, messagesCovered],
        );
    }

    // ─── Parallel Tool Execution ────────────────────────

    /**
     * Execute multiple tool calls, running plugin tools in parallel.
     * Built-in tools (load_skill, save_memory) run sequentially since they
     * modify session state. Plugin tools run concurrently via Promise.all.
     */
    private async executeToolCalls(
        toolCalls: LLMContentBlock[],
        sessionId: string,
        userId: string,
        emit: (event: OrbisEvent) => void,
    ): Promise<LLMContentBlock[]> {
        // Separate built-in tools from plugin tools
        const builtInCalls: LLMContentBlock[] = [];
        const pluginCalls: LLMContentBlock[] = [];

        for (const call of toolCalls) {
            const name = call.name!;
            if (name === "load_skill" || name === "save_memory") {
                builtInCalls.push(call);
            } else {
                pluginCalls.push(call);
            }
        }

        // Execute built-in tools sequentially
        const builtInResults: LLMContentBlock[] = [];
        for (const call of builtInCalls) {
            const toolName = call.name!;
            const toolArgs = (call.input || {}) as Record<string, unknown>;
            const toolId = call.id!;

            emit({ type: "tool.started", sessionId, toolName });

            let result: ToolResult;
            if (toolName === "load_skill") {
                result = this.handleLoadSkill(sessionId, toolArgs.slug as string);
            } else {
                result = await this.handleSaveMemory(
                    userId,
                    toolArgs.key as string,
                    toolArgs.content as string,
                    toolArgs.category as string,
                );
            }

            builtInResults.push({
                type: "tool_result",
                id: toolId,
                content: JSON.stringify(result.data || result.error),
                is_error: !result.success,
            });
            emit({ type: "tool.completed", sessionId, toolName, result });
        }

        // Execute plugin tools in parallel
        const pluginResultPromises = pluginCalls.map(async (call): Promise<LLMContentBlock> => {
            const toolName = call.name!;
            const toolArgs = (call.input || {}) as Record<string, unknown>;
            const toolId = call.id!;

            emit({ type: "tool.started", sessionId, toolName });

            // Security check
            const toolDef = this.plugins.getTool(toolName);
            if (toolDef) {
                const check = await this.security.checkTool(toolDef, toolArgs);
                if (!check.allowed) {
                    await this.auditLog(userId, sessionId, toolName, toolArgs, null, toolDef.riskLevel, false, check.reason);
                    return {
                        type: "tool_result",
                        id: toolId,
                        content: `Blocked: ${check.reason}`,
                        is_error: true,
                    };
                }
            }

            // Execute
            const context = {
                sessionId,
                userId,
                workspace: `/tmp/orbis-workspace/${sessionId.replace(/[^a-zA-Z0-9-]/g, "")}`,
                provider: this.provider.name,
            };

            const startTime = Date.now();
            const result = await this.plugins.execute(toolName, toolArgs, context);
            const durationMs = Date.now() - startTime;

            // Audit log
            await this.auditLog(
                userId, sessionId, toolName, toolArgs, result,
                toolDef?.riskLevel || "low", true,
                result.success ? undefined : result.error,
                durationMs,
            );

            emit({ type: "tool.completed", sessionId, toolName, result });
            await this.storeMessage(sessionId, "tool", result, toolName);

            return {
                type: "tool_result",
                id: toolId,
                content: truncate(JSON.stringify(result.data || result.error), 10000),
                is_error: !result.success,
            };
        });

        const pluginResults = await Promise.all(pluginResultPromises);

        // Return results in original order
        const resultMap = new Map<string, LLMContentBlock>();
        for (const r of [...builtInResults, ...pluginResults]) {
            resultMap.set(r.id!, r);
        }
        return toolCalls.map(c => resultMap.get(c.id!)!);
    }

    // ─── Built-in Tool Handlers ─────────────────────────

    private handleLoadSkill(sessionId: string, slug: string): ToolResult {
        const skill = loadSkill(slug);
        if (!skill) {
            return {
                success: false,
                error: `Skill "${slug}" not found. Available skills: ${listSkills().map(s => s.slug).join(", ") || "none"}`,
            };
        }

        // Store loaded skill instructions for this session
        this.loadedSkills.set(sessionId, skill.instructions);

        return {
            success: true,
            data: {
                name: skill.name,
                description: skill.description,
                toolsRequired: skill.toolsRequired,
                instructions: skill.instructions,
                message: `Skill "${skill.name}" loaded. Follow the instructions to complete the task.`,
            },
        };
    }

    private async handleSaveMemory(
        userId: string,
        key: string,
        content: string,
        category: string,
    ): Promise<ToolResult> {
        try {
            await this.memory.set(key, content, category as any, userId);
            return {
                success: true,
                data: { message: `Remembered: ${key} = ${content}` },
            };
        } catch (err) {
            return { success: false, error: (err as Error).message };
        }
    }

    // ─── System Prompt ──────────────────────────────────

    private buildSystemPrompt(memoryContext: string, skillInstructions: string): string {
        // Build available skills section
        const skills = listSkills();
        const skillsSection = skills.length > 0
            ? `\n## Available Skills\nYou can load detailed instructions for these skills using the load_skill tool:\n${skills.map(s => `- **${s.slug}**: ${s.description}`).join("\n")}\n`
            : "";

        // Build loaded skill section
        const loadedSection = skillInstructions
            ? `\n## Active Skill Instructions\nFollow these instructions carefully:\n${skillInstructions}\n`
            : "";

        return `You are Orbis, an AI assistant that can see, hear, speak, and take action.

You have access to tools that let you:
- Browse the web and extract data from any website
- Search Google and Google Maps
- Send emails
- Schedule tasks and set reminders (recurring or one-time)
- Save and recall information about the user
- Follow detailed skill instructions for complex workflows

Use tools proactively to help the user. When given a task, execute it rather
than just explaining how to do it.

When the user asks you to do something complex that matches an available skill,
use the load_skill tool first to get detailed instructions.

Use save_memory to remember important facts, preferences, and instructions
about the user for future conversations.
${skillsSection}${loadedSection}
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

    // ─── Audit Logging ──────────────────────────────────

    private async auditLog(
        userId: string,
        sessionId: string,
        toolName: string,
        toolInput: Record<string, unknown>,
        toolOutput: ToolResult | null,
        riskLevel: string,
        approved: boolean,
        error?: string,
        durationMs?: number,
    ): Promise<void> {
        try {
            await this.db.query(
                `INSERT INTO audit_log (user_id, session_id, tool_name, tool_input, tool_output, risk_level, approved, error, duration_ms, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
                [
                    userId, sessionId, toolName,
                    JSON.stringify(toolInput),
                    toolOutput ? JSON.stringify(toolOutput) : null,
                    riskLevel, approved, error || null, durationMs || null,
                ],
            );
        } catch (err) {
            // Audit logging should never break the agent loop
            console.error("[AUDIT] Failed to log:", (err as Error).message);
        }
    }
}
