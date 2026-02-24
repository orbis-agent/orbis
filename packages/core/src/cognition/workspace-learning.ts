/**
 * WorkspaceLearning — Cross-user anonymized intelligence.
 *
 * Aggregates anonymized insights from performance logs across all
 * users in a workspace. Identifies common patterns, best practices,
 * and frequently-encountered failures to help all users benefit
 * from collective experience.
 *
 * - 1 LLM call per aggregation cycle (max 512 tokens, temp 0.3)
 * - Designed to run on scheduler (weekly)
 * - Insights stored in workspace_insights table
 * - Privacy: no user-identifiable information is stored
 */

import type { CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { DatabaseClient } from "../db/client.js";
import { loadPromptTemplate } from "../prompts/template.js";

export class WorkspaceLearning {
    constructor(
        private provider: LLMProvider,
        private db: DatabaseClient,
        private config: CognitionConfig,
    ) {}

    /**
     * Aggregate anonymized insights from recent performance logs.
     * Called by the scheduler on a weekly basis.
     */
    async aggregateInsights(workspaceId: string = "default"): Promise<void> {
        if (!this.config.enableMetaCognition) return;

        try {
            // Gather anonymized patterns
            const patterns = await this.gatherAnonPatterns();
            if (patterns.length === 0) return;

            // Generate workspace-level insights
            const insights = await this.generateWorkspaceInsights(patterns);
            if (!insights || insights.length === 0) return;

            // Store insights
            for (const insight of insights) {
                await this.storeInsight(workspaceId, insight);
            }
        } catch (err) {
            console.error("[WORKSPACE_LEARNING] Aggregation failed:", (err as Error).message);
        }
    }

    /**
     * Build context from workspace insights for the system prompt.
     * Returns relevant workspace insights for the current query.
     */
    async buildWorkspaceContext(workspaceId: string = "default"): Promise<string> {
        if (!this.config.enableMetaCognition) return "";

        try {
            const result = await this.db.query(
                `SELECT insight_type, content, source_count
                 FROM workspace_insights
                 WHERE workspace_id = $1
                 ORDER BY source_count DESC, created_at DESC
                 LIMIT 5`,
                [workspaceId],
            );

            if (result.rows.length === 0) return "";

            const lines = result.rows.map((r: any) =>
                `- [${r.insight_type}] ${r.content} (observed ${r.source_count}x)`,
            );

            return `## Workspace Intelligence\n${lines.join("\n")}`;
        } catch {
            return "";
        }
    }

    /** Gather anonymized performance patterns across all users */
    private async gatherAnonPatterns(): Promise<string[]> {
        const result = await this.db.query(
            `SELECT
                task_type,
                COUNT(DISTINCT user_id) as user_count,
                AVG(score) as avg_score,
                COUNT(*) as total,
                COUNT(*) FILTER (WHERE score < 0.5) as low_score_count,
                ARRAY_AGG(DISTINCT unnest_lessons) FILTER (WHERE unnest_lessons IS NOT NULL) as lessons
             FROM performance_log,
                  LATERAL unnest(lessons) as unnest_lessons
             WHERE created_at > NOW() - INTERVAL '7 days'
               AND task_type IS NOT NULL
             GROUP BY task_type
             HAVING COUNT(DISTINCT user_id) >= 2
             ORDER BY COUNT(*) DESC
             LIMIT 10`,
        );

        return result.rows.map((r: any) =>
            `${r.task_type}: ${r.user_count} users, avg score ${parseFloat(r.avg_score).toFixed(2)}, ${r.total} attempts, ${r.low_score_count} failures. Lessons: ${(r.lessons || []).slice(0, 3).join("; ")}`,
        );
    }

    /** Generate workspace-level insights via LLM */
    private async generateWorkspaceInsights(
        patterns: string[],
    ): Promise<Array<{ type: string; content: string }> | null> {
        const patternSummary = patterns.map(p => `- ${p}`).join("\n");
        const prompt = loadPromptTemplate("workspace-insights", {
            pattern_summary: patternSummary,
        });

        const options: ChatOptions = {
            maxTokens: 512,
            temperature: 0.3,
            system: "You are a workspace analyst. Output only valid JSON. Generate anonymized, helpful insights.",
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
            const parsed = JSON.parse(text) as { insights: Array<{ type: string; content: string }> };
            return parsed.insights.slice(0, 5);
        } catch {
            console.warn("[WORKSPACE_LEARNING] Failed to parse LLM response as JSON");
            return null;
        }
    }

    /** Store a workspace insight */
    private async storeInsight(
        workspaceId: string,
        insight: { type: string; content: string },
    ): Promise<void> {
        // Check if similar insight already exists (update source_count)
        const existing = await this.db.query(
            `SELECT id FROM workspace_insights
             WHERE workspace_id = $1 AND insight_type = $2 AND content ILIKE $3
             LIMIT 1`,
            [workspaceId, insight.type, `%${insight.content.substring(0, 50)}%`],
        );

        if (existing.rows.length > 0) {
            await this.db.query(
                `UPDATE workspace_insights SET source_count = source_count + 1
                 WHERE id = $1`,
                [existing.rows[0].id],
            );
        } else {
            await this.db.query(
                `INSERT INTO workspace_insights (workspace_id, insight_type, content, source_count, created_at)
                 VALUES ($1, $2, $3, 1, NOW())`,
                [workspaceId, insight.type, insight.content],
            );
        }
    }
}
