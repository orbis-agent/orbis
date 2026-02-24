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
    ToolResult, OrbisEvent, SessionMessage, CognitionConfig,
} from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { MemoryManager } from "../memory/memory-manager.js";
import type { PluginManager } from "../tools/plugin-manager.js";
import type { DatabaseClient } from "../db/client.js";
import { SecurityGate } from "../security/gate.js";
import { scanUserInput, wrapUserContent, sanitizeToolOutput } from "../security/prompt-guard.js";
import { redactPii } from "../security/pii-guard.js";
import { loadSkill, listSkills, getSkillsDirectory } from "../skills/loader.js";
import { SkillScriptRunner } from "../skills/runner.js";
import { PromptComposer, type UserPromptPreferences } from "../prompts/composer.js";
import { EmailConfigService } from "../email/email-config-service.js";
import { generateId, truncate } from "@orbis/shared";
import { loadCognitionConfig, parseThinking, ReflectionEngine, SelfEvaluator, KnowledgeGraph, TaskPlanner, SkillForge, MetaCognition, WorkspaceLearning } from "../cognition/index.js";
import type { ToolCallRecord } from "../cognition/index.js";
import { logger } from "../logger.js";

const agentLog = logger.child({ module: "agent" });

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
                enum: ["preference", "fact", "instruction", "context", "reflection"],
                description: "Category of memory: preference (user likes/dislikes), fact (about the user), instruction (how to do things), context (situation details), reflection (lessons learned)",
            },
        },
        required: ["key", "content", "category"],
    },
};

/** Built-in tool: run_script — execute a CLI script from a loaded skill */
const RUN_SCRIPT_TOOL = {
    name: "run_script",
    description: "Execute a script from a loaded skill. Scripts perform actions like sending emails, reading data, or interacting with external services. Always load the skill first with load_skill to see available scripts and their parameters.",
    input_schema: {
        type: "object",
        properties: {
            skill: {
                type: "string",
                description: "The skill slug (e.g., 'email')",
            },
            script: {
                type: "string",
                description: "The script name (e.g., 'smtp-send')",
            },
            args: {
                type: "object",
                description: "Arguments to pass to the script as JSON",
            },
        },
        required: ["skill", "script"],
    },
};

export class OrbisAgent {
    private security = new SecurityGate();
    private loadedSkills = new Map<string, string>(); // sessionId → skill instructions
    private promptComposer = new PromptComposer();
    private scriptRunner = new SkillScriptRunner(getSkillsDirectory());
    private cognitionConfig: CognitionConfig;
    private reflectionEngine: ReflectionEngine;
    private evaluator: SelfEvaluator;
    private knowledgeGraph: KnowledgeGraph;
    private planner: TaskPlanner;
    private skillForge: SkillForge;
    private metaCognition: MetaCognition;
    private workspaceLearning: WorkspaceLearning;

    constructor(
        private provider: LLMProvider,
        private memory: MemoryManager,
        private plugins: PluginManager,
        private db: DatabaseClient,
    ) {
        this.cognitionConfig = loadCognitionConfig();
        this.reflectionEngine = new ReflectionEngine(provider, memory, this.cognitionConfig);
        this.evaluator = new SelfEvaluator(provider, memory, db, this.cognitionConfig);
        this.knowledgeGraph = new KnowledgeGraph(provider, db, this.cognitionConfig);
        this.planner = new TaskPlanner(provider, this.cognitionConfig);
        this.skillForge = new SkillForge(provider, db, this.cognitionConfig);
        this.metaCognition = new MetaCognition(provider, memory, db, this.cognitionConfig);
        this.workspaceLearning = new WorkspaceLearning(provider, db, this.cognitionConfig);
    }

    /**
     * Set the approval callback for high/critical-risk tools.
     * This is called per-request by the WebSocket handler to wire up
     * the approval flow to the correct client connection.
     */
    setApprovalHandler(handler: (toolName: string, args: Record<string, unknown>) => Promise<boolean>): void {
        this.security.onApprovalRequired(handler);
    }

    /**
     * Clear the approval callback (e.g., after request completes or for REST API).
     */
    clearApprovalHandler(): void {
        this.security.onApprovalRequired(async () => false);
    }

    /** Run meta-cognition analysis (called by scheduler) */
    async runMetaCognition(userId: string) {
        return this.metaCognition.analyze(userId);
    }

    /** Get the SkillForge instance (for external use) */
    getSkillForge() {
        return this.skillForge;
    }

    /** Get the WorkspaceLearning instance (for scheduler use) */
    getWorkspaceLearning() {
        return this.workspaceLearning;
    }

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
        _channel: SessionChannel,
        onEvent?: (event: OrbisEvent) => void,
    ): Promise<string> {
        const emit = onEvent || (() => {});

        // Prompt injection scan
        const scanResult = scanUserInput(userMessage);
        if (!scanResult.safe) {
            agentLog.warn({ sessionId, detections: scanResult.detections }, "Prompt injection detected");
        }

        // Store user message (with PII redaction)
        await this.storeMessage(sessionId, "user", redactPii(userMessage));

        // Infer satisfaction from user's new message (async, non-blocking)
        this.evaluator.inferSatisfaction(userMessage).catch((err) => {
            agentLog.debug({ err }, "Satisfaction inference failed");
        });

        // Build context with semantic memory recall
        const history = await this.getHistory(sessionId);
        const memoryContext = await this.memory.buildContext(userId, userMessage);
        const pluginTools = this.plugins.toAnthropicFormat();

        // Build knowledge graph context (async, but awaited for prompt)
        const graphContext = await this.knowledgeGraph.buildGraphContext(userId, userMessage);

        // Build workspace intelligence context (cross-user learning)
        const workspaceContext = await this.workspaceLearning.buildWorkspaceContext().catch((err) => {
            agentLog.warn({ err }, "Workspace context build failed");
            return "";
        });

        // Check if the message needs autonomous planning
        const toolNames = pluginTools.map((t: any) => t.name as string);
        const plan = this.planner.shouldPlan(userMessage)
            ? await this.planner.createPlan(userMessage, toolNames)
            : null;
        const planContext = plan ? this.planner.formatPlanForPrompt(plan) : "";

        // Add built-in tools (skills, memory, scripts)
        const tools = [...pluginTools, LOAD_SKILL_TOOL, SAVE_MEMORY_TOOL, RUN_SCRIPT_TOOL];

        // Build modular system prompt (with optional chain-of-thought reasoning)
        const skillInstructions = this.loadedSkills.get(sessionId) || "";
        const userPreferences = await this.getUserPreferences(userId);
        const systemPrompt = this.promptComposer.build({
            memoryContext,
            skillInstructions,
            pluginTools: pluginTools as Record<string, unknown>[],
            userPreferences,
            enableThinking: this.cognitionConfig.enableThinking,
            graphContext,
            planContext,
            workspaceContext,
        });

        // Build message array with context compaction
        const messages = await this.buildMessages(sessionId, history);

        let iteration = 0;
        let finalResponse = "";
        let lastThinking: string | null = null;
        const allToolCalls: ToolCallRecord[] = [];

        try {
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
                    const rawText = textBlocks.map(b => b.text || "").join("\n");

                    // Parse thinking blocks (Layer 1: Chain-of-Thought)
                    if (this.cognitionConfig.enableThinking) {
                        const parsed = parseThinking(rawText);
                        finalResponse = parsed.visibleText;
                        lastThinking = parsed.thinking?.raw || null;
                    } else {
                        finalResponse = rawText;
                    }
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

                    // Track tool calls for evaluation (Layer 3)
                    for (let i = 0; i < toolCalls.length; i++) {
                        const result = toolResults[i];
                        allToolCalls.push({
                            name: toolCalls[i].name!,
                            success: !result.is_error,
                            error: result.is_error ? (result.content as string) : undefined,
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
        } catch (err) {
            // If the LLM call or tool orchestration fails, return a meaningful error
            // instead of crashing the entire request with a 500.
            agentLog.error({ sessionId, iteration, err }, "Agent loop error");
            finalResponse = finalResponse || "I encountered an error while processing your request. Please try again.";
        }

        // Store assistant response (with thinking if available)
        await this.storeMessage(sessionId, "assistant", finalResponse, undefined, lastThinking).catch((err) => {
            agentLog.error({ sessionId, err }, "Failed to store assistant response");
        });

        // Fire-and-forget: Self-Evaluation (Layer 3)
        if (allToolCalls.length > 0) {
            this.evaluator.evaluate(
                sessionId, userId, userMessage, finalResponse, allToolCalls,
            ).catch((err) => {
                agentLog.warn({ sessionId, err }, "Self-evaluation failed");
            });
        }

        // Fire-and-forget: Knowledge Graph entity extraction
        this.knowledgeGraph.extractEntities(
            userId, userMessage, finalResponse,
        ).catch((err) => {
            agentLog.warn({ userId, err }, "Knowledge graph extraction failed");
        });

        // Fire-and-forget: Reflection (Layer 2)
        const updatedHistory = await this.getHistory(sessionId);
        this.reflectionEngine.reflect(
            sessionId, userId, updatedHistory,
        ).catch((err) => {
            agentLog.warn({ sessionId, err }, "Reflection failed");
        });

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
    /** Wrap message content with security boundaries for user messages */
    private wrapContent(h: SessionMessage): string {
        const text = typeof h.content === "string" ? h.content : JSON.stringify(h.content);
        return h.role === "user" ? wrapUserContent(text) : text;
    }

    private async buildMessages(sessionId: string, history: SessionMessage[]): Promise<LLMMessage[]> {
        // Filter out "tool" role messages — these are intermediate results already
        // processed during the original conversation. The Anthropic API only accepts
        // "user" and "assistant" roles. Tool context is captured in assistant messages.
        const conversational = history.filter(h => h.role === "user" || h.role === "assistant");

        if (conversational.length <= COMPACTION_THRESHOLD) {
            // No compaction needed
            return conversational.map(h => ({
                role: h.role as any,
                content: this.wrapContent(h),
            }));
        }

        // Check if we already have a recent summary
        const existingSummary = await this.getLatestSummary(sessionId);
        const messagesAfterSummary = existingSummary
            ? conversational.filter(h => h.timestamp > new Date(existingSummary.createdAt))
            : conversational;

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
                    content: this.wrapContent(h),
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
                    content: this.wrapContent(h),
                })),
            ];
        }

        // Fallback: just use all messages
        return conversational.map(h => ({
            role: h.role as any,
            content: this.wrapContent(h),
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
            if (name === "load_skill" || name === "save_memory" || name === "run_script") {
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
            } else if (toolName === "run_script") {
                result = await this.handleRunScript(
                    userId,
                    toolArgs.skill as string,
                    toolArgs.script as string,
                    (toolArgs.args || {}) as Record<string, unknown>,
                );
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
                tool_use_id: toolId,
                content: JSON.stringify(result.data || result.error),
                is_error: !result.success,
            });
            emit({ type: "tool.completed", sessionId, toolName, result });
        }

        // Resolve email config only if needed (lazy, cached)
        const needsEmailConfig = pluginCalls.some(c => c.name?.startsWith("email_"));
        let resolvedEmailConfig: { host: string; port: number; secure: boolean; user: string; pass: string; fromName?: string } | undefined;
        if (needsEmailConfig) {
            try {
                const emailService = new EmailConfigService(this.db);
                const config = await emailService.resolve(userId);
                resolvedEmailConfig = config || undefined;
            } catch { /* fallback to env vars in plugin */ }
        }

        // Execute plugin tools in parallel — each wrapped in try/catch so a
        // single tool failure never crashes the entire agent loop.
        const pluginResultPromises = pluginCalls.map(async (call): Promise<LLMContentBlock> => {
            const toolName = call.name!;
            const toolArgs = (call.input || {}) as Record<string, unknown>;
            const toolId = call.id!;

            try {
                emit({ type: "tool.started", sessionId, toolName });

                // Security check
                const toolDef = this.plugins.getTool(toolName);
                if (toolDef) {
                    const check = await this.security.checkTool(toolDef, toolArgs);
                    if (!check.allowed) {
                        await this.auditLog(userId, sessionId, toolName, toolArgs, null, toolDef.riskLevel, false, check.reason).catch(() => {});
                        return {
                            type: "tool_result",
                            tool_use_id: toolId,
                            content: `Blocked: ${check.reason}`,
                            is_error: true,
                        };
                    }
                }

                // Execute with per-user email config if available
                const context = {
                    sessionId,
                    userId,
                    workspace: `/tmp/orbis-workspace/${sessionId.replace(/[^a-zA-Z0-9-]/g, "")}`,
                    provider: this.provider.name,
                    emailConfig: resolvedEmailConfig,
                };

                const startTime = Date.now();
                const result = await this.plugins.execute(toolName, toolArgs, context);
                const durationMs = Date.now() - startTime;

                // Audit log (non-blocking — never break tool flow)
                await this.auditLog(
                    userId, sessionId, toolName, toolArgs, result,
                    toolDef?.riskLevel || "low", true,
                    result.success ? undefined : result.error,
                    durationMs,
                ).catch(() => {});

                emit({ type: "tool.completed", sessionId, toolName, result });
                await this.storeMessage(sessionId, "tool", result, toolName).catch(() => {});

                const rawContent = truncate(JSON.stringify(result.data || result.error), 10000);
                return {
                    type: "tool_result",
                    tool_use_id: toolId,
                    content: sanitizeToolOutput(rawContent),
                    is_error: !result.success,
                };
            } catch (err) {
                // Catch-all: return the error to the LLM so it can respond gracefully
                agentLog.error({ toolName, err }, "Tool execution crashed");
                return {
                    type: "tool_result",
                    tool_use_id: toolId,
                    content: `Tool "${toolName}" failed: ${(err as Error).message}`,
                    is_error: true,
                };
            }
        });

        const pluginResults = await Promise.all(pluginResultPromises);

        // Return results in original order (keyed by tool_use_id)
        const resultMap = new Map<string, LLMContentBlock>();
        for (const r of [...builtInResults, ...pluginResults]) {
            resultMap.set(r.tool_use_id!, r);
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

    // ─── Script Execution ─────────────────────────────

    private async handleRunScript(
        userId: string,
        skillSlug: string,
        scriptName: string,
        args: Record<string, unknown>,
    ): Promise<ToolResult> {
        // Load the skill to verify it exists and has scripts
        const skill = loadSkill(skillSlug);
        if (!skill) {
            return {
                success: false,
                error: `Skill "${skillSlug}" not found. Available: ${listSkills().map(s => s.slug).join(", ") || "none"}`,
            };
        }

        if (!skill.scripts || skill.scripts.length === 0) {
            return {
                success: false,
                error: `Skill "${skillSlug}" has no executable scripts.`,
            };
        }

        // Find the requested script
        const script = skill.scripts.find(s => s.name === scriptName);
        if (!script) {
            return {
                success: false,
                error: `Script "${scriptName}" not found in skill "${skillSlug}". Available: ${skill.scripts.map(s => s.name).join(", ")}`,
            };
        }

        // Build env vars — inject per-user email config for email skill
        let env: Record<string, string> | undefined;
        if (skillSlug === "email") {
            try {
                const emailService = new EmailConfigService(this.db);
                const config = await emailService.resolve(userId);
                if (config) {
                    env = {
                        SMTP_HOST: config.host,
                        SMTP_PORT: String(config.port),
                        SMTP_USER: config.user,
                        SMTP_PASS: config.pass,
                        SMTP_FROM_NAME: config.fromName || "Orbis",
                        IMAP_HOST: config.host.replace("smtp.", "imap."),
                        IMAP_PORT: "993",
                        IMAP_USER: config.user,
                        IMAP_PASS: config.pass,
                    };
                }
            } catch {
                // Fall through — script will use env vars or fail gracefully
            }
        }

        // Execute the script
        const scriptPath = `${skillSlug}/${script.file}`;
        try {
            const result = await this.scriptRunner.run(scriptPath, args, env);
            return {
                success: result.success,
                data: result.data,
                error: result.error,
                metadata: {
                    exitCode: result.exitCode,
                    durationMs: result.durationMs,
                    skill: skillSlug,
                    script: scriptName,
                },
            };
        } catch (err) {
            return {
                success: false,
                error: `Script execution failed: ${(err as Error).message}`,
            };
        }
    }

    // ─── User Preferences ─────────────────────────────

    private async getUserPreferences(userId: string): Promise<UserPromptPreferences | undefined> {
        try {
            const result = await this.db.query(
                "SELECT metadata FROM users WHERE id = $1",
                [userId],
            );
            if (result.rows.length === 0) return undefined;
            const metadata = result.rows[0].metadata || {};
            return metadata.promptPreferences || undefined;
        } catch {
            return undefined;
        }
    }

    private async storeMessage(sessionId: string, role: string, content: unknown, toolName?: string, thinking?: string | null) {
        // Redact PII before persisting to database
        const contentStr = JSON.stringify(content);
        const redactedContent = redactPii(contentStr);

        await this.db.query(
            `INSERT INTO messages (session_id, role, content, tool_name, thinking, created_at)
             VALUES ($1, $2, $3, $4, $5, NOW())`,
            [sessionId, role, redactedContent, toolName || null, thinking || null],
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
