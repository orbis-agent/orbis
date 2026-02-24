/**
 * SelfEvaluator — Per-turn self-scoring and lesson extraction.
 *
 * After turns with tool calls, the agent scores itself (0.0–1.0),
 * classifies the task type, and auto-generates "lesson learned"
 * memories from failures.
 *
 * - 1 lightweight LLM call (max 256 tokens, temp 0.2)
 * - Runs async (fire-and-forget) — zero latency impact
 * - Failed tool calls automatically generate failure-lesson memories
 * - inferSatisfaction() uses regex heuristics (no LLM call)
 */

import type { SelfEvaluation, CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { MemoryManager } from "../memory/memory-manager.js";
import type { DatabaseClient } from "../db/client.js";
import { generateId, truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";

export interface ToolCallRecord {
    name: string;
    success: boolean;
    error?: string;
}

export class SelfEvaluator {
    private lastSessionId: string | null = null;

    constructor(
        private provider: LLMProvider,
        private memory: MemoryManager,
        private db: DatabaseClient,
        private config: CognitionConfig,
    ) {}

    /**
     * Determine whether this turn warrants evaluation.
     * Only evaluates when tool calls >= threshold or any tool failed.
     */
    shouldEvaluate(toolCalls: ToolCallRecord[]): boolean {
        if (!this.config.enableEvaluation) return false;
        if (toolCalls.length === 0) return false;

        const anyFailed = toolCalls.some(tc => !tc.success);
        return anyFailed || toolCalls.length >= this.config.evaluationThreshold;
    }

    /**
     * Evaluate a turn and store the result.
     * Designed to be called with fire-and-forget (no await needed).
     */
    async evaluate(
        sessionId: string,
        userId: string,
        userMessage: string,
        assistantResponse: string,
        toolCalls: ToolCallRecord[],
    ): Promise<SelfEvaluation | null> {
        if (!this.shouldEvaluate(toolCalls)) return null;

        this.lastSessionId = sessionId;

        try {
            const evaluation = await this.scorePerformance(
                userMessage, assistantResponse, toolCalls,
            );
            if (!evaluation) return null;

            // Store in performance_log
            await this.storeEvaluation(sessionId, userId, evaluation, toolCalls);

            // Auto-generate lessons from failures
            if (evaluation.score < 0.8) {
                await this.storeFailureLessons(userId, evaluation);
            }

            return evaluation;
        } catch (err) {
            console.error("[EVALUATOR] Evaluation failed:", (err as Error).message);
            return null;
        }
    }

    /**
     * Infer user satisfaction from the user's next message.
     * Uses regex heuristics — no LLM call.
     *
     * Call this after storing the user's new message, passing their text.
     */
    async inferSatisfaction(userMessage: string): Promise<void> {
        if (!this.config.enableEvaluation || !this.lastSessionId) return;

        const satisfaction = this.detectSatisfaction(userMessage);
        if (satisfaction === null) return;

        try {
            await this.db.query(
                `UPDATE performance_log
                 SET user_satisfied = $1
                 WHERE session_id = $2 AND user_satisfied IS NULL
                 ORDER BY created_at DESC LIMIT 1`,
                [satisfaction, this.lastSessionId],
            );
        } catch (err) {
            console.error("[EVALUATOR] Satisfaction update failed:", (err as Error).message);
        }
    }

    /** Detect satisfaction from user message using heuristics */
    private detectSatisfaction(message: string): boolean | null {
        const lower = message.toLowerCase().trim();

        // Positive signals
        const positive = [
            /\bthanks?\b/, /\bthank you\b/, /\bgracias\b/,
            /\bperfect\b/, /\bgreat\b/, /\bexcellent\b/,
            /\bawesome\b/, /\bgood job\b/, /\bwell done\b/,
            /\bnice\b/, /\blove it\b/, /\bexactly\b/,
            /\bperfecto\b/, /\bgenial\b/, /\bexcelente\b/,
        ];

        // Negative signals
        const negative = [
            /\bwrong\b/, /\bincorrect\b/, /\bthat's not\b/,
            /\bno,?\s+(?:that|this|i)\b/, /\bdidn't work\b/,
            /\bnot what i\b/, /\btry again\b/, /\bbroken\b/,
            /\bmal\b/, /\bincorrecto\b/, /\bno funciona\b/,
        ];

        for (const re of positive) {
            if (re.test(lower)) return true;
        }

        for (const re of negative) {
            if (re.test(lower)) return false;
        }

        return null; // Ambiguous — don't update
    }

    /** Use the LLM to score the agent's performance */
    private async scorePerformance(
        userMessage: string,
        assistantResponse: string,
        toolCalls: ToolCallRecord[],
    ): Promise<SelfEvaluation | null> {
        const toolSummary = toolCalls.map(tc =>
            `- ${tc.name}: ${tc.success ? "success" : `FAILED (${tc.error || "unknown"})`}`,
        ).join("\n");

        const prompt = loadPromptTemplate("performance-evaluation", {
            user_message: truncate(userMessage, 300),
            tool_summary: toolSummary,
            assistant_response: truncate(assistantResponse, 300),
        });

        const options: ChatOptions = {
            maxTokens: 256,
            temperature: 0.2,
            system: "You are a performance evaluator. Output only valid JSON, nothing else. Score from 0.0 (total failure) to 1.0 (perfect).",
        };

        const response = await this.provider.chat(
            [{ role: "user", content: prompt }],
            options,
        );

        const text = response.content
            .filter(b => b.type === "text")
            .map(b => b.text || "")
            .join("");

        try {
            const evaluation = JSON.parse(text) as SelfEvaluation;
            // Clamp score to valid range
            evaluation.score = Math.max(0, Math.min(1, evaluation.score));
            return evaluation;
        } catch {
            console.warn("[EVALUATOR] Failed to parse LLM response as JSON");
            return null;
        }
    }

    /** Store evaluation result in performance_log table */
    private async storeEvaluation(
        sessionId: string,
        userId: string,
        evaluation: SelfEvaluation,
        toolCalls: ToolCallRecord[],
    ): Promise<void> {
        const failed = toolCalls.filter(tc => !tc.success).length;
        const toolNames = toolCalls.map(tc => tc.name);

        await this.db.query(
            `INSERT INTO performance_log
             (session_id, user_id, task_type, score, tool_calls_total, tool_calls_failed, tools_used, evaluation, lessons, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
            [
                sessionId,
                userId,
                evaluation.taskType,
                evaluation.score,
                toolCalls.length,
                failed,
                toolNames,
                JSON.stringify(evaluation),
                evaluation.lessonsLearned,
            ],
        );
    }

    /** Store failure lessons as memories for future recall */
    private async storeFailureLessons(
        userId: string,
        evaluation: SelfEvaluation,
    ): Promise<void> {
        const promises: Promise<void>[] = [];

        for (const lesson of evaluation.lessonsLearned) {
            if (lesson.trim()) {
                const key = `lesson_${generateId("les")}`;
                promises.push(
                    this.memory.set(key, lesson, "reflection", userId),
                );
            }
        }

        await Promise.all(promises);
    }
}
