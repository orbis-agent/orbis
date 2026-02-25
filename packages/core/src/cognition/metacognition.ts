/**
 * MetaCognition — The agent that improves itself.
 *
 * Periodically reviews performance_log entries to detect patterns,
 * identify weaknesses, and generate actionable behavior adaptations.
 * Adaptations are stored as high-priority memories that the agent
 * retrieves via semantic recall in future interactions.
 *
 * - 1 LLM call per analysis (max 512 tokens, temp 0.3)
 * - Designed to run on scheduler (daily or weekly)
 * - Stores insights as memories with category "reflection"
 */

import type { CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { MemoryManager } from "../memory/memory-manager.js";
import type { DatabaseClient } from "../db/client.js";
import { generateId } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";

interface PerformancePattern {
    taskType: string;
    avgScore: number;
    totalAttempts: number;
    failureRate: number;
    commonTools: string[];
}

export interface MetaInsight {
    pattern: string;
    recommendation: string;
    priority: "high" | "medium" | "low";
}

export class MetaCognition {
    private genomeMutator?: { mutate(insights: MetaInsight[]): Promise<unknown> };

    constructor(
        private provider: LLMProvider,
        private memory: MemoryManager,
        private db: DatabaseClient,
        private config: CognitionConfig,
    ) {}

    /** Set the genome mutator (called after construction to avoid circular deps) */
    setGenomeMutator(mutator: { mutate(insights: MetaInsight[]): Promise<unknown> }): void {
        this.genomeMutator = mutator;
    }

    /**
     * Run a full meta-cognition cycle for a user.
     * Analyzes recent performance and generates behavioral adaptations.
     * Designed to be called by the scheduler.
     */
    async analyze(userId: string): Promise<MetaInsight[]> {
        if (!this.config.enableMetaCognition) return [];

        try {
            // Gather performance patterns from the last 7 days
            const patterns = await this.gatherPatterns(userId);
            if (patterns.length === 0) return [];

            // Generate insights via LLM
            const insights = await this.generateInsights(patterns);
            if (!insights || insights.length === 0) return [];

            // Store insights as high-priority memories
            await this.applyAdaptations(userId, insights);

            // Trigger genome mutations from insights (fire-and-forget)
            if (this.genomeMutator && insights.length > 0) {
                this.genomeMutator.mutate(insights).catch(err =>
                    console.warn("[METACOGNITION] Genome mutation failed:", (err as Error).message),
                );
            }

            return insights;
        } catch (err) {
            console.error("[METACOGNITION] Analysis failed:", (err as Error).message);
            return [];
        }
    }

    /** Gather performance patterns from the last 7 days */
    private async gatherPatterns(userId: string): Promise<PerformancePattern[]> {
        const result = await this.db.query(
            `SELECT
                task_type,
                AVG(score) as avg_score,
                COUNT(*) as total_attempts,
                COUNT(*) FILTER (WHERE score < 0.5) as failures,
                ARRAY_AGG(DISTINCT unnest_tools) as common_tools
             FROM performance_log,
                  LATERAL unnest(tools_used) as unnest_tools
             WHERE user_id = $1
               AND created_at > NOW() - INTERVAL '7 days'
               AND task_type IS NOT NULL
             GROUP BY task_type
             HAVING COUNT(*) >= 2
             ORDER BY AVG(score) ASC
             LIMIT 10`,
            [userId],
        );

        return result.rows.map((r: any) => ({
            taskType: r.task_type,
            avgScore: parseFloat(r.avg_score),
            totalAttempts: parseInt(r.total_attempts),
            failureRate: parseInt(r.failures) / parseInt(r.total_attempts),
            commonTools: r.common_tools || [],
        }));
    }

    /** Generate insights from performance patterns via LLM */
    private async generateInsights(patterns: PerformancePattern[]): Promise<MetaInsight[] | null> {
        const patternSummary = patterns.map(p =>
            `- ${p.taskType}: avg score ${p.avgScore.toFixed(2)}, ${p.totalAttempts} attempts, ${(p.failureRate * 100).toFixed(0)}% failure rate, tools: ${p.commonTools.join(", ")}`,
        ).join("\n");

        const prompt = loadPromptTemplate("performance-analysis", {
            pattern_summary: patternSummary,
        });

        const options: ChatOptions = {
            maxTokens: 512,
            temperature: 0.3,
            system: "You are a performance analyst. Output only valid JSON. Generate specific, actionable improvement recommendations.",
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
            const parsed = JSON.parse(text) as { insights: MetaInsight[] };
            return parsed.insights.slice(0, 5);
        } catch {
            console.warn("[METACOGNITION] Failed to parse LLM response as JSON");
            return null;
        }
    }

    /** Store insights as memories for future recall */
    private async applyAdaptations(userId: string, insights: MetaInsight[]): Promise<void> {
        const promises: Promise<void>[] = [];

        for (const insight of insights) {
            if (insight.recommendation.trim()) {
                const key = `meta_${insight.priority}_${generateId("mc")}`;
                const content = `[Self-improvement] ${insight.pattern}: ${insight.recommendation}`;
                promises.push(
                    this.memory.set(key, content, "reflection", userId),
                );
            }
        }

        await Promise.all(promises);
    }
}
