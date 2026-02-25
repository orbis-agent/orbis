/**
 * AdaptiveSecurityGate — Trust-based adaptive security that learns from user behavior.
 *
 * Wraps the existing SecurityGate without replacing it:
 * - Maintains per-user, per-category trust scores (EMA)
 * - Three modes: spectator (always ask) | balanced (default) | autonomous (auto-approve most)
 * - Records every security decision for audit trail
 * - Integrates with DecisionLedger for full traceability
 *
 * Trust update formula (EMA):
 *   newScore = 0.9 * oldScore + 0.1 * (approved ? 1.0 : 0.0)
 */

import type { ToolDefinition, RiskLevel, ToolCategory } from "@orbis/shared";
import type { SecurityGate } from "./gate.js";
import type { DatabaseClient } from "../db/client.js";
import type { DecisionLedger } from "../ledger/decision-ledger.js";

// ─── Types ───────────────────────────────────────────────

export type SecurityMode = "spectator" | "balanced" | "autonomous";

export interface TrustProfile {
    userId: string;
    toolCategory: string;
    trustScore: number;
    totalApprovals: number;
    totalDenials: number;
    consecutiveApprovals: number;
    mode: SecurityMode;
    updatedAt: Date;
}

export interface SecurityDecision {
    userId: string;
    sessionId: string | null;
    ledgerId: string | null;
    toolName: string;
    toolCategory: string;
    riskLevel: string;
    decision: "auto_approved" | "user_approved" | "user_denied" | "gate_blocked";
    trustScoreAtDecision: number | null;
    responseTimeMs: number | null;
    createdAt: Date;
}

export interface AdaptiveCheckResult {
    allowed: boolean;
    reason?: string;
    autoApproved?: boolean;
    trustScore?: number;
}

// ─── Constants ───────────────────────────────────────────

const EMA_ALPHA = 0.1;
const BALANCED_AUTO_APPROVE_TRUST = 0.8;
const BALANCED_AUTO_APPROVE_CONSECUTIVE = 10;
const AUTONOMOUS_HIGH_TRUST_THRESHOLD = 0.95;

// ─── AdaptiveSecurityGate ────────────────────────────────

export class AdaptiveSecurityGate {
    private enabled: boolean;

    constructor(
        private db: DatabaseClient,
        private baseGate: SecurityGate,
        private ledger?: DecisionLedger,
    ) {
        this.enabled = process.env.ADAPTIVE_SECURITY_ENABLED !== "false";
    }

    isEnabled(): boolean {
        return this.enabled;
    }

    /** Delegate approval callback to the base SecurityGate */
    onApprovalRequired(cb: (toolName: string, args: Record<string, unknown>) => Promise<boolean>): void {
        this.baseGate.onApprovalRequired(cb);
    }

    /**
     * Check if a tool execution should proceed, using adaptive trust scoring.
     * Falls back to base SecurityGate if adaptive security is disabled.
     */
    async checkTool(
        tool: ToolDefinition,
        args: Record<string, unknown>,
        userId: string,
        sessionId?: string,
        ledgerId?: string,
    ): Promise<AdaptiveCheckResult> {
        if (!this.enabled) {
            const baseResult = await this.baseGate.checkTool(tool, args);
            return { allowed: baseResult.allowed, reason: baseResult.reason };
        }

        const category = tool.category || "utility";
        const riskLevel = tool.riskLevel || "low";

        // Get user's trust profile for this category
        const trust = await this.getTrustProfile(userId, category);
        const mode = trust?.mode || "balanced";
        const trustScore = trust?.trustScore ?? 0.5;
        const consecutiveApprovals = trust?.consecutiveApprovals ?? 0;

        // Base gate always runs first (URL safety, command whitelisting, etc.)
        const baseCheck = await this.baseGate.checkTool(tool, args);
        if (!baseCheck.allowed) {
            await this.recordDecision(
                userId, sessionId || null, ledgerId || null,
                tool.name, category, riskLevel, "gate_blocked",
                trustScore, null,
            );
            return { allowed: false, reason: baseCheck.reason, trustScore };
        }

        // Mode-based auto-approval logic
        const autoApproveResult = this.shouldAutoApprove(
            mode, riskLevel, trustScore, consecutiveApprovals,
        );

        if (autoApproveResult.autoApprove) {
            await this.recordDecision(
                userId, sessionId || null, ledgerId || null,
                tool.name, category, riskLevel, "auto_approved",
                trustScore, null,
            );
            return { allowed: true, autoApproved: true, trustScore };
        }

        // Not auto-approved — tool needs user approval (handled by SecurityGate's callback)
        return {
            allowed: baseCheck.allowed,
            reason: autoApproveResult.reason,
            autoApproved: false,
            trustScore,
        };
    }

    /** Record a user's approval/denial decision and update trust */
    async recordUserDecision(
        userId: string,
        toolName: string,
        toolCategory: string,
        riskLevel: string,
        approved: boolean,
        sessionId?: string,
        ledgerId?: string,
        responseTimeMs?: number,
    ): Promise<void> {
        const trust = await this.getTrustProfile(userId, toolCategory);
        const trustScore = trust?.trustScore ?? 0.5;

        // Record decision
        await this.recordDecision(
            userId, sessionId || null, ledgerId || null,
            toolName, toolCategory, riskLevel,
            approved ? "user_approved" : "user_denied",
            trustScore, responseTimeMs || null,
        );

        // Update trust score (EMA)
        const newScore = (1 - EMA_ALPHA) * trustScore + EMA_ALPHA * (approved ? 1.0 : 0.0);
        const newConsecutive = approved ? (trust?.consecutiveApprovals ?? 0) + 1 : 0;

        await this.db.query(
            `INSERT INTO security_trust (user_id, tool_category, trust_score, total_approvals, total_denials, consecutive_approvals, mode)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (user_id, tool_category) DO UPDATE SET
                trust_score = $3,
                total_approvals = security_trust.total_approvals + $4,
                total_denials = security_trust.total_denials + $5,
                consecutive_approvals = $6,
                updated_at = NOW()`,
            [
                userId, toolCategory, newScore,
                approved ? 1 : 0, approved ? 0 : 1,
                newConsecutive,
                trust?.mode || "balanced",
            ],
        );
    }

    // ─── Mode Management ─────────────────────────────────

    async getUserMode(userId: string, toolCategory: string): Promise<SecurityMode> {
        const trust = await this.getTrustProfile(userId, toolCategory);
        return trust?.mode || "balanced";
    }

    async setUserMode(userId: string, toolCategory: string, mode: SecurityMode): Promise<void> {
        await this.db.query(
            `INSERT INTO security_trust (user_id, tool_category, mode)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, tool_category) DO UPDATE SET
                mode = $3,
                updated_at = NOW()`,
            [userId, toolCategory, mode],
        );
    }

    // ─── Trust Profiles ──────────────────────────────────

    async getTrustProfiles(userId: string): Promise<TrustProfile[]> {
        const result = await this.db.query(
            `SELECT * FROM security_trust WHERE user_id = $1 ORDER BY tool_category`,
            [userId],
        );
        return result.rows.map(this.mapTrustRow);
    }

    async getTrustProfile(userId: string, toolCategory: string): Promise<TrustProfile | null> {
        const result = await this.db.query(
            `SELECT * FROM security_trust WHERE user_id = $1 AND tool_category = $2`,
            [userId, toolCategory],
        );
        if (result.rows.length === 0) return null;
        return this.mapTrustRow(result.rows[0]);
    }

    // ─── Decision History ────────────────────────────────

    async getDecisions(userId: string, limit = 50, offset = 0): Promise<SecurityDecision[]> {
        const result = await this.db.query(
            `SELECT * FROM security_decisions
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT $2 OFFSET $3`,
            [userId, limit, offset],
        );
        return result.rows.map(this.mapDecisionRow);
    }

    // ─── Private ─────────────────────────────────────────

    private shouldAutoApprove(
        mode: SecurityMode,
        riskLevel: string,
        trustScore: number,
        consecutiveApprovals: number,
    ): { autoApprove: boolean; reason?: string } {
        // Spectator mode: never auto-approve
        if (mode === "spectator") {
            return { autoApprove: false, reason: "Spectator mode: all tools require approval" };
        }

        // Balanced mode: auto-approve low always, medium if trusted
        if (mode === "balanced") {
            if (riskLevel === "low") {
                return { autoApprove: true };
            }
            if (riskLevel === "medium") {
                if (trustScore >= BALANCED_AUTO_APPROVE_TRUST && consecutiveApprovals >= BALANCED_AUTO_APPROVE_CONSECUTIVE) {
                    return { autoApprove: true };
                }
                return { autoApprove: false, reason: `Trust score ${trustScore.toFixed(2)} below auto-approve threshold` };
            }
            // high + critical always need approval in balanced
            return { autoApprove: false, reason: `${riskLevel} risk requires approval in balanced mode` };
        }

        // Autonomous mode: auto-approve low + medium, high if very trusted, critical always asks
        if (mode === "autonomous") {
            if (riskLevel === "low" || riskLevel === "medium") {
                return { autoApprove: true };
            }
            if (riskLevel === "high") {
                if (trustScore >= AUTONOMOUS_HIGH_TRUST_THRESHOLD) {
                    return { autoApprove: true };
                }
                return { autoApprove: false, reason: `High risk requires trust >= ${AUTONOMOUS_HIGH_TRUST_THRESHOLD}` };
            }
            // Critical always needs approval
            return { autoApprove: false, reason: "Critical risk always requires approval" };
        }

        return { autoApprove: false, reason: "Unknown mode" };
    }

    private async recordDecision(
        userId: string,
        sessionId: string | null,
        ledgerId: string | null,
        toolName: string,
        toolCategory: string,
        riskLevel: string,
        decision: string,
        trustScore: number | null,
        responseTimeMs: number | null,
    ): Promise<void> {
        try {
            await this.db.query(
                `INSERT INTO security_decisions
                 (user_id, session_id, ledger_id, tool_name, tool_category,
                  risk_level, decision, trust_score_at_decision, response_time_ms)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                [userId, sessionId, ledgerId, toolName, toolCategory,
                 riskLevel, decision, trustScore, responseTimeMs],
            );
        } catch (err) {
            console.warn("[ADAPTIVE-GATE] Failed to record decision:", (err as Error).message);
        }
    }

    private mapTrustRow(r: any): TrustProfile {
        return {
            userId: r.user_id,
            toolCategory: r.tool_category,
            trustScore: parseFloat(r.trust_score),
            totalApprovals: r.total_approvals,
            totalDenials: r.total_denials,
            consecutiveApprovals: r.consecutive_approvals,
            mode: r.mode as SecurityMode,
            updatedAt: new Date(r.updated_at),
        };
    }

    private mapDecisionRow(r: any): SecurityDecision {
        return {
            userId: r.user_id,
            sessionId: r.session_id,
            ledgerId: r.ledger_id,
            toolName: r.tool_name,
            toolCategory: r.tool_category,
            riskLevel: r.risk_level,
            decision: r.decision,
            trustScoreAtDecision: r.trust_score_at_decision ? parseFloat(r.trust_score_at_decision) : null,
            responseTimeMs: r.response_time_ms,
            createdAt: new Date(r.created_at),
        };
    }
}
