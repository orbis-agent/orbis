/**
 * MutationTriggers — Detects when to trigger genome mutations
 * Created by Luis Alfredo Velasquez Duran (Germany, 2025)
 *
 * Implements the trigger logic for PGA's three-layer mutation system:
 * - Layer 0: Never mutates (immutable)
 * - Layer 1: Slow mutation (high validation required)
 * - Layer 2: Fast mutation (daily adaptation)
 */

import type { DatabaseClient } from "../db/client.js";
import type { ToolCallRecord } from "../cognition/evaluator.js";
import { eventBus } from "../events/event-bus.js";

// ─── Types ──────────────────────────────────────────────

export interface MutationProposal {
    layer: 0 | 1 | 2;
    gene: string;
    reason: string;
    confidence: number;
    evidence: Record<string, any>;
    priority: "low" | "medium" | "high" | "critical";
}

export interface SuccessPattern {
    gene: string;
    consecutiveSuccesses: number;
    avgScore: number;
    recentScores: number[];
}

export interface FeedbackSignal {
    userId: string;
    gene: string;
    sentiment: "positive" | "negative" | "neutral";
    taskType?: string;
    timestamp: Date;
}

// ─── MutationTriggers ───────────────────────────────────

export class MutationTriggers {
    constructor(private db: DatabaseClient) {}

    /**
     * Check all trigger conditions and return mutation proposals
     */
    async checkTriggers(userId?: string): Promise<MutationProposal[]> {
        const proposals: MutationProposal[] = [];

        // Layer 1 Triggers (Operative Genes)
        proposals.push(...(await this.checkLayer1Triggers()));

        // Layer 2 Triggers (Epigenomes) - user-specific
        if (userId) {
            proposals.push(...(await this.checkLayer2Triggers(userId)));
        }

        return proposals.sort((a, b) => {
            const priorityOrder = { critical: 4, high: 3, medium: 2, low: 1 };
            return priorityOrder[b.priority] - priorityOrder[a.priority];
        });
    }

    // ─── Layer 1 Triggers (Operative Genes) ─────────────

    private async checkLayer1Triggers(): Promise<MutationProposal[]> {
        const proposals: MutationProposal[] = [];

        // Trigger 1: Consecutive Successes
        const successPatterns = await this.detectSuccessPatterns();
        for (const pattern of successPatterns) {
            if (pattern.consecutiveSuccesses >= 5 && pattern.avgScore >= 0.85) {
                proposals.push({
                    layer: 1,
                    gene: pattern.gene,
                    reason: "consecutive_success",
                    confidence: 0.9,
                    evidence: {
                        consecutiveSuccesses: pattern.consecutiveSuccesses,
                        avgScore: pattern.avgScore,
                        recentScores: pattern.recentScores,
                    },
                    priority: "high",
                });
            }
        }

        // Trigger 2: Weekly MetaCognition (check if due)
        const lastMetaCog = await this.getLastMetaCognitionTime();
        const hoursSince = (Date.now() - lastMetaCog.getTime()) / (1000 * 60 * 60);
        if (hoursSince >= 168) {
            // 7 days
            proposals.push({
                layer: 1,
                gene: "all",
                reason: "weekly_metacognition",
                confidence: 0.7,
                evidence: { hoursSinceLastRun: hoursSince },
                priority: "medium",
            });
        }

        // Trigger 3: Repeated Positive Feedback
        const feedbackPatterns = await this.detectFeedbackPatterns();
        for (const pattern of feedbackPatterns) {
            if (pattern.positiveCount >= 10 && pattern.positiveRate >= 0.9) {
                proposals.push({
                    layer: 1,
                    gene: pattern.gene,
                    reason: "repeated_positive_feedback",
                    confidence: 0.8,
                    evidence: {
                        positiveCount: pattern.positiveCount,
                        positiveRate: pattern.positiveRate,
                    },
                    priority: "medium",
                });
            }
        }

        return proposals;
    }

    // ─── Layer 2 Triggers (Epigenomes) ──────────────────

    private async checkLayer2Triggers(userId: string): Promise<MutationProposal[]> {
        const proposals: MutationProposal[] = [];

        // Trigger 1: Explicit User Feedback (immediate)
        const recentFeedback = await this.getRecentFeedback(userId, 1); // Last 1 hour
        for (const fb of recentFeedback) {
            if (fb.sentiment === "negative") {
                proposals.push({
                    layer: 2,
                    gene: fb.gene || "communication-style",
                    reason: "explicit_negative_feedback",
                    confidence: 1.0,
                    evidence: { feedback: fb },
                    priority: "critical",
                });
            } else if (fb.sentiment === "positive") {
                proposals.push({
                    layer: 2,
                    gene: fb.gene || "communication-style",
                    reason: "explicit_positive_feedback",
                    confidence: 0.9,
                    evidence: { feedback: fb },
                    priority: "high",
                });
            }
        }

        // Trigger 2: Detected Pattern (3+ repetitions)
        const userPatterns = await this.detectUserPatterns(userId);
        for (const pattern of userPatterns) {
            if (pattern.repetitions >= 3) {
                proposals.push({
                    layer: 2,
                    gene: pattern.gene,
                    reason: "detected_pattern",
                    confidence: 0.7,
                    evidence: {
                        repetitions: pattern.repetitions,
                        pattern: pattern.description,
                    },
                    priority: "medium",
                });
            }
        }

        // Trigger 3: Time-Based Evolution (daily)
        const lastEvolution = await this.getLastEvolutionTime(userId);
        const hoursSinceEvolution = (Date.now() - lastEvolution.getTime()) / (1000 * 60 * 60);
        if (hoursSinceEvolution >= 24) {
            const interactionCount = await this.getInteractionCount(userId, 24);
            if (interactionCount >= 5) {
                proposals.push({
                    layer: 2,
                    gene: "all",
                    reason: "daily_evolution",
                    confidence: 0.6,
                    evidence: {
                        hoursSinceLastEvolution: hoursSinceEvolution,
                        recentInteractions: interactionCount,
                    },
                    priority: "low",
                });
            }
        }

        return proposals;
    }

    // ─── Detection Methods ──────────────────────────────

    private async detectSuccessPatterns(): Promise<SuccessPattern[]> {
        const result = await this.db.query(
            `SELECT
                gene,
                COUNT(*) as consecutive_successes,
                AVG(fitness_delta) as avg_score,
                ARRAY_AGG(fitness_delta ORDER BY created_at DESC) FILTER (WHERE fitness_delta IS NOT NULL) as recent_scores
             FROM mutation_log
             WHERE deployed = true
                AND created_at > NOW() - INTERVAL '7 days'
             GROUP BY gene
             HAVING COUNT(*) >= 3`,
        );

        return result.rows.map(row => ({
            gene: row.gene,
            consecutiveSuccesses: parseInt(row.consecutive_successes),
            avgScore: parseFloat(row.avg_score),
            recentScores: row.recent_scores || [],
        }));
    }

    private async detectFeedbackPatterns(): Promise<
        Array<{ gene: string; positiveCount: number; positiveRate: number }>
    > {
        const result = await this.db.query(
            `SELECT
                gene,
                COUNT(*) FILTER (WHERE sentiment = 'positive') as positive_count,
                COUNT(*) as total_count,
                COUNT(*) FILTER (WHERE sentiment = 'positive')::float / COUNT(*)::float as positive_rate
             FROM feedback_signals
             WHERE created_at > NOW() - INTERVAL '30 days'
                AND gene IS NOT NULL
             GROUP BY gene
             HAVING COUNT(*) >= 10`,
        );

        return result.rows.map(row => ({
            gene: row.gene,
            positiveCount: parseInt(row.positive_count),
            positiveRate: parseFloat(row.positive_rate),
        }));
    }

    private async detectUserPatterns(
        userId: string,
    ): Promise<Array<{ gene: string; repetitions: number; description: string }>> {
        // Detect patterns like: user always corrects verbosity, prefers casual tone, etc.
        const result = await this.db.query(
            `SELECT
                trait as gene,
                COUNT(*) as repetitions,
                new_value as description
             FROM user_dna_evolution
             WHERE user_id = $1
                AND created_at > NOW() - INTERVAL '7 days'
             GROUP BY trait, new_value
             HAVING COUNT(*) >= 3`,
            [userId],
        );

        return result.rows.map(row => ({
            gene: row.gene,
            repetitions: parseInt(row.repetitions),
            description: row.description,
        }));
    }

    private async getRecentFeedback(userId: string, hours: number): Promise<FeedbackSignal[]> {
        const result = await this.db.query(
            `SELECT user_id, gene, sentiment, task_type, created_at
             FROM feedback_signals
             WHERE user_id = $1
                AND created_at > NOW() - INTERVAL '${hours} hours'
             ORDER BY created_at DESC`,
            [userId],
        );

        return result.rows.map(row => ({
            userId: row.user_id,
            gene: row.gene,
            sentiment: row.sentiment,
            taskType: row.task_type,
            timestamp: row.created_at,
        }));
    }

    private async getLastMetaCognitionTime(): Promise<Date> {
        const result = await this.db.query(
            `SELECT MAX(created_at) as last_time
             FROM mutation_log
             WHERE mutation_type = 'metacognition'`,
        );

        return result.rows[0]?.last_time || new Date(0);
    }

    private async getLastEvolutionTime(userId: string): Promise<Date> {
        const result = await this.db.query(
            `SELECT last_evolved FROM user_dna WHERE user_id = $1`,
            [userId],
        );

        return result.rows[0]?.last_evolved || new Date(0);
    }

    private async getInteractionCount(userId: string, hours: number): Promise<number> {
        const result = await this.db.query(
            `SELECT COUNT(*) as count
             FROM introspection_log
             WHERE user_id = $1
                AND created_at > NOW() - INTERVAL '${hours} hours'`,
            [userId],
        );

        return parseInt(result.rows[0]?.count || "0");
    }

    /**
     * Record explicit user feedback for Layer 2 evolution
     */
    async recordFeedback(feedback: FeedbackSignal): Promise<void> {
        await this.db.query(
            `INSERT INTO feedback_signals (user_id, gene, sentiment, task_type)
             VALUES ($1, $2, $3, $4)`,
            [feedback.userId, feedback.gene, feedback.sentiment, feedback.taskType],
        );

        eventBus.emit({
            type: "pga.feedback_recorded",
            userId: feedback.userId,
            sentiment: feedback.sentiment,
        } as any);
    }
}
