/**
 * DecisionLedger — Hash-chained decision audit trail for every agent turn.
 *
 * Records the full 7-phase decision pipeline per processMessage() call:
 *   1. Perception  — raw input, scan result, PII detection
 *   2. Context     — memory, graph, KB, workspace, learned behaviors (with sizes)
 *   3. Intention   — autonomous planning (created? goal? step count?)
 *   4. Policy      — genome alleles, loaded skills, prompt hash
 *   5. Execution   — iterations, tool calls, security checks, tokens
 *   6. Outcome     — response length, evaluation score, task type
 *   7. Rollback    — reversible actions, rollback status
 *
 * Follows the ExecutionProofEngine pattern:
 * - Non-blocking: entries buffered in memory, batch-flushed every 5s
 * - HMAC-SHA256 hash chain: each entry references previous entry's hash
 * - Incremental API: entry built across processMessage() via record*() calls
 * - Zero latency impact on the agent loop
 */

import { createHmac, randomUUID } from "crypto";
import type { DatabaseClient } from "../db/client.js";

// ─── Types ───────────────────────────────────────────────

export interface LedgerEntry {
    ledgerId: string;
    userId: string;
    sessionId: string;

    // Phase 1: Perception
    triggerType: string;
    rawInput: string | null;
    inputScan: Record<string, unknown>;
    piiDetected: boolean;
    channel: string | null;

    // Phase 2: Context
    contextLayers: Record<string, number>;
    contextBuildMs: number | null;

    // Phase 3: Intention
    planCreated: boolean;
    planSummary: string | null;
    planStepCount: number;

    // Phase 4: Policy
    activeAlleles: Record<string, string>;
    skillsLoaded: string[];
    systemPromptHash: string | null;
    promptTokenEstimate: number | null;

    // Phase 5: Execution
    iterationCount: number;
    toolCalls: ToolCallEntry[];
    securityChecks: SecurityCheckEntry[];
    totalDurationMs: number | null;
    llmCalls: number;
    tokensUsed: Record<string, number>;

    // Phase 6: Outcome
    responseLength: number | null;
    evaluationScore: number | null;
    taskType: string | null;
    thinkingUsed: boolean;

    // Phase 7: Rollback
    reversible: boolean;
    reversibleActions: ReversibleAction[];
    rollbackStatus: string;
    rolledBackAt: Date | null;
    rolledBackBy: string | null;

    // Hash chain
    previousHash: string;
    ledgerHash: string;

    startedAt: Date;
    completedAt: Date | null;
    createdAt: Date;
}

export interface ToolCallEntry {
    name: string;
    riskLevel: string;
    approved: boolean;
    durationMs: number;
    success: boolean;
}

export interface SecurityCheckEntry {
    toolName: string;
    riskLevel: string;
    allowed: boolean;
    reason?: string;
}

export interface ReversibleAction {
    toolName: string;
    description: string;
    reverseCommand?: string;
}

export interface LedgerVerification {
    valid: boolean;
    chainIntact: boolean;
    totalEntries: number;
    brokenAt?: string;
}

export interface LedgerStats {
    totalEntries: number;
    avgEvaluationScore: number | null;
    avgDurationMs: number | null;
    avgIterations: number | null;
    totalToolCalls: number;
    topToolNames: Array<{ name: string; count: number }>;
    triggerBreakdown: Record<string, number>;
}

// ─── Internal Working Entry ──────────────────────────────

interface WorkingEntry {
    ledgerId: string;
    userId: string;
    sessionId: string;
    triggerType: string;
    channel: string | null;
    rawInput: string | null;
    inputScan: Record<string, unknown>;
    piiDetected: boolean;
    contextLayers: Record<string, number>;
    contextBuildMs: number | null;
    planCreated: boolean;
    planSummary: string | null;
    planStepCount: number;
    activeAlleles: Record<string, string>;
    skillsLoaded: string[];
    systemPromptHash: string | null;
    promptTokenEstimate: number | null;
    iterationCount: number;
    toolCalls: ToolCallEntry[];
    securityChecks: SecurityCheckEntry[];
    totalDurationMs: number | null;
    llmCalls: number;
    tokensUsed: Record<string, number>;
    responseLength: number | null;
    evaluationScore: number | null;
    taskType: string | null;
    thinkingUsed: boolean;
    reversible: boolean;
    reversibleActions: ReversibleAction[];
    startedAt: Date;
}

// ─── DecisionLedger ──────────────────────────────────────

export class DecisionLedger {
    private secret: string;
    private lastHash = "GENESIS";
    private buffer: LedgerEntry[] = [];
    private flushTimer: ReturnType<typeof setInterval> | null = null;
    private enabled: boolean;
    private working = new Map<string, WorkingEntry>();

    constructor(
        private db: DatabaseClient,
        secret?: string,
    ) {
        this.secret = secret
            || process.env.DECISION_LEDGER_SECRET
            || process.env.JWT_SECRET
            || "orbis-default-ledger-secret";

        this.enabled = process.env.DECISION_LEDGER_ENABLED !== "false";

        if (this.enabled) {
            // Load last hash from DB on startup
            this.loadLastHash().catch(() => {});
            this.flushTimer = setInterval(() => this.flush(), 5000);
            console.log("[LEDGER] Decision ledger started (flush every 5s)");
        }
    }

    isEnabled(): boolean {
        return this.enabled;
    }

    // ─── Phase 1: Begin Entry ────────────────────────────

    /** Start a new decision ledger entry. Returns ledgerId. */
    beginEntry(
        userId: string,
        sessionId: string,
        triggerType: string,
        channel?: string,
    ): string | null {
        if (!this.enabled) return null;

        const ledgerId = `ldg_${randomUUID().replace(/-/g, "").substring(0, 16)}`;

        this.working.set(ledgerId, {
            ledgerId,
            userId,
            sessionId,
            triggerType,
            channel: channel || null,
            rawInput: null,
            inputScan: {},
            piiDetected: false,
            contextLayers: {},
            contextBuildMs: null,
            planCreated: false,
            planSummary: null,
            planStepCount: 0,
            activeAlleles: {},
            skillsLoaded: [],
            systemPromptHash: null,
            promptTokenEstimate: null,
            iterationCount: 0,
            toolCalls: [],
            securityChecks: [],
            totalDurationMs: null,
            llmCalls: 0,
            tokensUsed: {},
            responseLength: null,
            evaluationScore: null,
            taskType: null,
            thinkingUsed: false,
            reversible: false,
            reversibleActions: [],
            startedAt: new Date(),
        });

        return ledgerId;
    }

    // ─── Phase 1: Perception ─────────────────────────────

    recordPerception(
        ledgerId: string,
        rawInput: string,
        scanResult: Record<string, unknown>,
        piiDetected: boolean,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.rawInput = rawInput.substring(0, 500); // truncate for storage
        entry.inputScan = scanResult;
        entry.piiDetected = piiDetected;
    }

    // ─── Phase 2: Context ────────────────────────────────

    recordContext(
        ledgerId: string,
        layers: Record<string, number>,
        buildMs: number,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.contextLayers = layers;
        entry.contextBuildMs = buildMs;
    }

    // ─── Phase 3: Intention ──────────────────────────────

    recordIntention(
        ledgerId: string,
        planCreated: boolean,
        planSummary?: string,
        stepCount?: number,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.planCreated = planCreated;
        entry.planSummary = planSummary || null;
        entry.planStepCount = stepCount || 0;
    }

    // ─── Phase 4: Policy ─────────────────────────────────

    recordPolicy(
        ledgerId: string,
        alleles: Record<string, string>,
        skills: string[],
        promptHash: string | null,
        tokenEstimate?: number,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.activeAlleles = alleles;
        entry.skillsLoaded = skills;
        entry.systemPromptHash = promptHash;
        entry.promptTokenEstimate = tokenEstimate || null;
    }

    // ─── Phase 5: Execution ──────────────────────────────

    recordToolCall(
        ledgerId: string,
        call: ToolCallEntry,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.toolCalls.push(call);
    }

    recordSecurityCheck(
        ledgerId: string,
        check: SecurityCheckEntry,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.securityChecks.push(check);
    }

    recordExecution(
        ledgerId: string,
        iterations: number,
        llmCalls: number,
        tokens: Record<string, number>,
        durationMs: number,
        thinkingUsed: boolean,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.iterationCount = iterations;
        entry.llmCalls = llmCalls;
        entry.tokensUsed = tokens;
        entry.totalDurationMs = durationMs;
        entry.thinkingUsed = thinkingUsed;
    }

    // ─── Phase 6: Outcome ────────────────────────────────

    recordOutcome(
        ledgerId: string,
        responseLength: number,
        evaluationScore?: number,
        taskType?: string,
    ): void {
        const entry = this.working.get(ledgerId);
        if (!entry) return;
        entry.responseLength = responseLength;
        entry.evaluationScore = evaluationScore ?? null;
        entry.taskType = taskType ?? null;
    }

    /** Update evaluation score after async SelfEvaluator completes */
    updateEvaluationScore(
        ledgerId: string,
        score: number,
        taskType: string,
    ): void {
        // Try working entry first
        const working = this.working.get(ledgerId);
        if (working) {
            working.evaluationScore = score;
            working.taskType = taskType;
            return;
        }

        // Entry already finalized — update in DB directly (fire-and-forget)
        this.db.query(
            `UPDATE decision_ledger
             SET evaluation_score = $1, task_type = $2
             WHERE ledger_id = $3`,
            [score, taskType, ledgerId],
        ).catch(() => {});
    }

    // ─── Finalize ────────────────────────────────────────

    /** Compute hash, move entry from working to buffer. Returns finalized entry or null. */
    finalizeEntry(ledgerId: string): LedgerEntry | null {
        const w = this.working.get(ledgerId);
        if (!w) return null;

        this.working.delete(ledgerId);

        // Determine reversibility from tool calls
        const reversibleTools = new Set(["email_send", "file_write", "file_delete", "desktop_click", "desktop_type"]);
        const reversibleActions: ReversibleAction[] = w.toolCalls
            .filter(tc => reversibleTools.has(tc.name))
            .map(tc => ({ toolName: tc.name, description: `Executed ${tc.name}` }));

        const entry: LedgerEntry = {
            ...w,
            reversible: reversibleActions.length > 0,
            reversibleActions,
            rollbackStatus: "none",
            rolledBackAt: null,
            rolledBackBy: null,
            previousHash: this.lastHash,
            ledgerHash: "", // computed below
            completedAt: new Date(),
            createdAt: new Date(),
        };

        entry.ledgerHash = this.computeHash(entry);
        this.lastHash = entry.ledgerHash;
        this.buffer.push(entry);

        return entry;
    }

    // ─── Queries ─────────────────────────────────────────

    async listEntries(sessionId: string, limit = 50, offset = 0): Promise<LedgerEntry[]> {
        const result = await this.db.query(
            `SELECT * FROM decision_ledger
             WHERE session_id = $1
             ORDER BY created_at DESC
             LIMIT $2 OFFSET $3`,
            [sessionId, limit, offset],
        );
        return result.rows.map(this.mapRow);
    }

    async getEntry(ledgerId: string): Promise<LedgerEntry | null> {
        const result = await this.db.query(
            `SELECT * FROM decision_ledger WHERE ledger_id = $1`,
            [ledgerId],
        );
        if (result.rows.length === 0) return null;
        return this.mapRow(result.rows[0]);
    }

    async getTimeline(userId: string, limit = 50, offset = 0): Promise<LedgerEntry[]> {
        const result = await this.db.query(
            `SELECT * FROM decision_ledger
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT $2 OFFSET $3`,
            [userId, limit, offset],
        );
        return result.rows.map(this.mapRow);
    }

    async getStats(userId: string): Promise<LedgerStats> {
        const result = await this.db.query(
            `SELECT
                COUNT(*) as total_entries,
                AVG(evaluation_score) as avg_score,
                AVG(total_duration_ms) as avg_duration,
                AVG(iteration_count) as avg_iterations
             FROM decision_ledger
             WHERE user_id = $1`,
            [userId],
        );

        const toolResult = await this.db.query(
            `SELECT elem->>'name' as name, COUNT(*) as count
             FROM decision_ledger,
                  jsonb_array_elements(tool_calls) elem
             WHERE user_id = $1
             GROUP BY elem->>'name'
             ORDER BY count DESC
             LIMIT 10`,
            [userId],
        );

        const triggerResult = await this.db.query(
            `SELECT trigger_type, COUNT(*) as count
             FROM decision_ledger
             WHERE user_id = $1
             GROUP BY trigger_type`,
            [userId],
        );

        const row = result.rows[0];
        const triggerBreakdown: Record<string, number> = {};
        for (const r of triggerResult.rows) {
            triggerBreakdown[r.trigger_type] = parseInt(r.count);
        }

        return {
            totalEntries: parseInt(row.total_entries) || 0,
            avgEvaluationScore: row.avg_score ? parseFloat(row.avg_score) : null,
            avgDurationMs: row.avg_duration ? parseFloat(row.avg_duration) : null,
            avgIterations: row.avg_iterations ? parseFloat(row.avg_iterations) : null,
            totalToolCalls: toolResult.rows.reduce((sum: number, r: any) => sum + parseInt(r.count), 0),
            topToolNames: toolResult.rows.map((r: any) => ({ name: r.name, count: parseInt(r.count) })),
            triggerBreakdown,
        };
    }

    /** Verify hash chain for a session */
    async verifyChain(sessionId: string): Promise<LedgerVerification> {
        const result = await this.db.query(
            `SELECT ledger_id, ledger_hash, previous_hash
             FROM decision_ledger
             WHERE session_id = $1
             ORDER BY created_at ASC, id ASC`,
            [sessionId],
        );
        return this.verifyRows(result.rows);
    }

    /** Verify hash chain for a user across all sessions */
    async verifyUserChain(userId: string, limit = 1000): Promise<LedgerVerification> {
        const result = await this.db.query(
            `SELECT ledger_id, ledger_hash, previous_hash
             FROM decision_ledger
             WHERE user_id = $1
             ORDER BY created_at ASC, id ASC
             LIMIT $2`,
            [userId, limit],
        );
        return this.verifyRows(result.rows);
    }

    /** Mark an entry for rollback */
    async markRollback(
        ledgerId: string,
        status: "pending" | "completed" | "failed",
        rolledBackBy: string,
    ): Promise<boolean> {
        const result = await this.db.query(
            `UPDATE decision_ledger
             SET rollback_status = $1,
                 rolled_back_at = NOW(),
                 rolled_back_by = $2
             WHERE ledger_id = $3 AND reversible = true
             RETURNING ledger_id`,
            [status, rolledBackBy, ledgerId],
        );
        return result.rows.length > 0;
    }

    /** Flush remaining entries and stop timer */
    async shutdown(): Promise<void> {
        if (this.flushTimer) {
            clearInterval(this.flushTimer);
            this.flushTimer = null;
        }
        await this.flush();
        console.log("[LEDGER] Decision ledger shut down");
    }

    // ─── Private ─────────────────────────────────────────

    private async loadLastHash(): Promise<void> {
        try {
            const result = await this.db.query(
                `SELECT ledger_hash FROM decision_ledger
                 ORDER BY id DESC LIMIT 1`,
            );
            if (result.rows.length > 0) {
                this.lastHash = result.rows[0].ledger_hash;
            }
        } catch {
            // Table might not exist yet — GENESIS is fine
        }
    }

    private computeHash(entry: LedgerEntry): string {
        const payload = [
            entry.ledgerId,
            entry.userId,
            entry.sessionId,
            entry.triggerType,
            JSON.stringify(entry.contextLayers),
            JSON.stringify(entry.toolCalls),
            String(entry.iterationCount),
            entry.previousHash,
            entry.startedAt.toISOString(),
        ].join("|");

        return createHmac("sha256", this.secret).update(payload).digest("hex");
    }

    private verifyRows(rows: any[]): LedgerVerification {
        if (rows.length === 0) {
            return { valid: true, chainIntact: true, totalEntries: 0 };
        }

        let expectedPrevious = "GENESIS";
        for (const row of rows) {
            if (row.previous_hash !== expectedPrevious) {
                return {
                    valid: false,
                    chainIntact: false,
                    totalEntries: rows.length,
                    brokenAt: row.ledger_id,
                };
            }
            expectedPrevious = row.ledger_hash;
        }

        return { valid: true, chainIntact: true, totalEntries: rows.length };
    }

    private async flush(): Promise<void> {
        if (this.buffer.length === 0) return;

        const batch = this.buffer.splice(0);

        try {
            const values: string[] = [];
            const params: unknown[] = [];
            let idx = 1;

            for (const e of batch) {
                values.push(
                    `($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`,
                );
                params.push(
                    e.ledgerId,
                    e.userId,
                    e.sessionId,
                    e.triggerType,
                    e.rawInput,
                    JSON.stringify(e.inputScan),
                    e.piiDetected,
                    e.channel,
                    JSON.stringify(e.contextLayers),
                    e.contextBuildMs,
                    e.planCreated,
                    e.planSummary,
                    e.planStepCount,
                    JSON.stringify(e.activeAlleles),
                    e.skillsLoaded,
                    e.systemPromptHash,
                    e.promptTokenEstimate,
                    e.iterationCount,
                    JSON.stringify(e.toolCalls),
                    JSON.stringify(e.securityChecks),
                    e.totalDurationMs,
                    e.llmCalls,
                    JSON.stringify(e.tokensUsed),
                    e.responseLength,
                    e.evaluationScore,
                    e.taskType,
                    e.thinkingUsed,
                    e.reversible,
                    JSON.stringify(e.reversibleActions),
                    e.previousHash,
                    e.ledgerHash,
                    e.startedAt,
                    e.completedAt,
                );
            }

            await this.db.query(
                `INSERT INTO decision_ledger
                 (ledger_id, user_id, session_id, trigger_type, raw_input,
                  input_scan, pii_detected, channel, context_layers, context_build_ms,
                  plan_created, plan_summary, plan_step_count, active_alleles,
                  skills_loaded, system_prompt_hash, prompt_token_estimate,
                  iteration_count, tool_calls, security_checks, total_duration_ms,
                  llm_calls, tokens_used, response_length, evaluation_score,
                  task_type, thinking_used, reversible, reversible_actions,
                  previous_hash, ledger_hash, started_at, completed_at)
                 VALUES ${values.join(", ")}
                 ON CONFLICT (ledger_id) DO NOTHING`,
                params,
            );
        } catch (err) {
            // Put back failed entries for next flush attempt
            this.buffer.unshift(...batch);
            console.warn("[LEDGER] Flush failed:", (err as Error).message);
        }
    }

    private mapRow(r: any): LedgerEntry {
        return {
            ledgerId: r.ledger_id,
            userId: r.user_id,
            sessionId: r.session_id,
            triggerType: r.trigger_type,
            rawInput: r.raw_input,
            inputScan: r.input_scan || {},
            piiDetected: r.pii_detected,
            channel: r.channel,
            contextLayers: r.context_layers || {},
            contextBuildMs: r.context_build_ms,
            planCreated: r.plan_created,
            planSummary: r.plan_summary,
            planStepCount: r.plan_step_count,
            activeAlleles: r.active_alleles || {},
            skillsLoaded: r.skills_loaded || [],
            systemPromptHash: r.system_prompt_hash,
            promptTokenEstimate: r.prompt_token_estimate,
            iterationCount: r.iteration_count,
            toolCalls: r.tool_calls || [],
            securityChecks: r.security_checks || [],
            totalDurationMs: r.total_duration_ms,
            llmCalls: r.llm_calls,
            tokensUsed: r.tokens_used || {},
            responseLength: r.response_length,
            evaluationScore: r.evaluation_score ? parseFloat(r.evaluation_score) : null,
            taskType: r.task_type,
            thinkingUsed: r.thinking_used,
            reversible: r.reversible,
            reversibleActions: r.reversible_actions || [],
            rollbackStatus: r.rollback_status,
            rolledBackAt: r.rolled_back_at ? new Date(r.rolled_back_at) : null,
            rolledBackBy: r.rolled_back_by,
            previousHash: r.previous_hash,
            ledgerHash: r.ledger_hash,
            startedAt: new Date(r.started_at),
            completedAt: r.completed_at ? new Date(r.completed_at) : null,
            createdAt: new Date(r.created_at),
        };
    }
}
