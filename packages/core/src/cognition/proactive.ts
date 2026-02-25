/**
 * ProactiveEngine — Pattern detection and proactive suggestions.
 *
 * Analyzes recent conversations to detect follow-up opportunities,
 * approaching deadlines, stalled tasks, and recurring patterns.
 * Generates proactive notifications via the existing notification system.
 *
 * - 1 LLM call per analysis cycle (max 512 tokens, temp 0.3)
 * - Designed to run on scheduler tick (every few minutes)
 * - Generates notifications, not direct messages
 */

import type { CognitionConfig, SessionMessage } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { DatabaseClient } from "../db/client.js";
import { generateId, truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";
import { eventBus } from "../events/event-bus.js";

export interface ProactiveSuggestion {
    type: "follow_up" | "reminder" | "insight" | "recommendation";
    title: string;
    body: string;
    priority: "low" | "medium" | "high";
}

export class ProactiveEngine {
    constructor(
        private provider: LLMProvider,
        private db: DatabaseClient,
        private config: CognitionConfig,
    ) {}

    /**
     * Detect proactive opportunities for a user.
     * Called by the scheduler on a regular interval.
     */
    async detectOpportunities(userId: string, sentinelContext?: string): Promise<ProactiveSuggestion[]> {
        if (!this.config.enableProactive) return [];

        try {
            // Gather recent activity
            const recentSessions = await this.getRecentActivity(userId);
            if (recentSessions.length === 0) return [];

            // Check for stalled tasks
            const stalledTasks = await this.detectStalledTasks(userId);

            // Check for patterns via LLM (with optional sentinel context)
            const suggestions = await this.analyzePatterns(userId, recentSessions, stalledTasks, sentinelContext);
            if (!suggestions || suggestions.length === 0) return [];

            // Store as notifications
            for (const suggestion of suggestions) {
                await this.storeNotification(userId, suggestion);
            }

            return suggestions;
        } catch (err) {
            console.error("[PROACTIVE] Detection failed:", (err as Error).message);
            return [];
        }
    }

    /** Get recent activity summary for a user */
    private async getRecentActivity(userId: string): Promise<string[]> {
        const result = await this.db.query(
            `SELECT DISTINCT ON (s.id) s.id, m.content
             FROM sessions s
             JOIN messages m ON m.session_id = s.id AND m.role = 'user'
             WHERE s.user_id = $1 AND s.created_at > NOW() - INTERVAL '24 hours'
             ORDER BY s.id, m.created_at DESC
             LIMIT 10`,
            [userId],
        );

        return result.rows.map((r: any) => {
            const content = typeof r.content === "string" ? r.content : JSON.stringify(r.content);
            return truncate(content, 200);
        });
    }

    /** Detect tasks that were started but not completed */
    private async detectStalledTasks(userId: string): Promise<string[]> {
        const result = await this.db.query(
            `SELECT name, task_type, payload
             FROM scheduled_tasks
             WHERE user_id = $1 AND status = 'active'
               AND last_run_at < NOW() - INTERVAL '1 day'
             LIMIT 5`,
            [userId],
        );

        return result.rows.map((r: any) => `${r.name} (${r.task_type})`);
    }

    /** Analyze patterns and generate suggestions via LLM */
    private async analyzePatterns(
        userId: string,
        recentActivity: string[],
        stalledTasks: string[],
        sentinelContext?: string,
    ): Promise<ProactiveSuggestion[] | null> {
        const activitySummary = recentActivity.map((a, i) => `${i + 1}. ${a}`).join("\n");
        const stalledSummary = stalledTasks.length > 0
            ? `\nStalled tasks:\n${stalledTasks.map(t => `- ${t}`).join("\n")}`
            : "";

        const prompt = loadPromptTemplate("proactive-analysis", {
            activity_summary: activitySummary,
            stalled_summary: stalledSummary,
            sentinel_context: sentinelContext || "",
        });

        const options: ChatOptions = {
            maxTokens: 512,
            temperature: 0.3,
            system: "You are a proactive assistant. Output only valid JSON. Generate helpful, non-intrusive suggestions.",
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
            const parsed = JSON.parse(text) as { suggestions: ProactiveSuggestion[] };
            return parsed.suggestions.slice(0, 3);
        } catch {
            console.warn("[PROACTIVE] Failed to parse LLM response as JSON");
            return null;
        }
    }

    /** Store a suggestion as a notification and push to connected clients */
    private async storeNotification(userId: string, suggestion: ProactiveSuggestion): Promise<void> {
        const severity = suggestion.priority === "high" ? "warning"
            : suggestion.priority === "medium" ? "info"
            : "info";

        try {
            const notifId = generateId("notif");
            const result = await this.db.query(
                `INSERT INTO notifications (id, user_id, category, type, title, body, severity, is_read, created_at)
                 VALUES ($1, $2, 'agent', $3, $4, $5, $6, false, NOW())
                 ON CONFLICT DO NOTHING
                 RETURNING created_at`,
                [notifId, userId, suggestion.type, suggestion.title, suggestion.body, severity],
            );

            if (result.rows[0]) {
                eventBus.emit({
                    type: "notification.created",
                    notification: {
                        id: notifId,
                        userId,
                        category: "agent" as const,
                        type: suggestion.type,
                        title: suggestion.title,
                        body: suggestion.body,
                        severity: severity as "info" | "warning",
                        isRead: false,
                        createdAt: result.rows[0].created_at,
                    },
                });
            }
        } catch {
            // Notifications table may not exist yet — graceful fallback
        }
    }
}
