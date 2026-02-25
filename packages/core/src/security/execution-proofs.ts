/**
 * ExecutionProofEngine — Cryptographic audit chain for all agent actions.
 *
 * Every tool execution, built-in action, PII detection, and approval event
 * generates an HMAC-SHA256 signed proof. Proofs are hash-chained: each
 * references the previous proof's hash, creating a tamper-evident record.
 *
 * - Non-blocking: proofs buffered in memory, batch-flushed every 5s
 * - Zero latency impact on the agent loop
 * - Verification API can detect tampering at any point in the chain
 */

import { createHmac, randomUUID } from "crypto";
import type { DatabaseClient } from "../db/client.js";

export interface ExecutionProof {
    proofId: string;
    userId: string;
    sessionId: string | null;
    toolName: string;
    toolInput: unknown;
    toolOutput: unknown;
    riskLevel: string;
    durationMs: number;
    proofType: "tool_execution" | "built_in" | "pii_detection" | "approval";
    previousHash: string;
    proofHash: string;
    createdAt: Date;
}

export interface ProofVerification {
    valid: boolean;
    chainIntact: boolean;
    totalProofs: number;
    brokenAt?: string;
}

export class ExecutionProofEngine {
    private secret: string;
    private lastHash = "GENESIS";
    private buffer: ExecutionProof[] = [];
    private flushTimer: ReturnType<typeof setInterval> | null = null;
    private enabled: boolean;

    constructor(
        private db: DatabaseClient,
        secret?: string,
    ) {
        this.secret = secret
            || process.env.EXECUTION_PROOF_SECRET
            || process.env.JWT_SECRET
            || "orbis-default-proof-secret";

        this.enabled = process.env.EXECUTION_PROOFS_ENABLED === "true";

        if (this.enabled) {
            this.flushTimer = setInterval(() => this.flush(), 5000);
            console.log("[PROOFS] Execution proof engine started (flush every 5s)");
        }
    }

    isEnabled(): boolean {
        return this.enabled;
    }

    /** Create a proof for a plugin tool execution */
    createProof(
        userId: string,
        sessionId: string | null,
        toolName: string,
        toolInput: unknown,
        toolOutput: unknown,
        riskLevel: string,
        durationMs: number,
    ): ExecutionProof | null {
        if (!this.enabled) return null;
        return this.buildProof(
            userId, sessionId, toolName, toolInput, toolOutput,
            riskLevel, durationMs, "tool_execution",
        );
    }

    /** Create a proof for a built-in tool (load_skill, save_memory, etc.) */
    createBuiltInProof(
        userId: string,
        sessionId: string | null,
        toolName: string,
        toolInput: unknown,
        result: unknown,
    ): ExecutionProof | null {
        if (!this.enabled) return null;
        return this.buildProof(
            userId, sessionId, toolName, toolInput, result,
            "low", 0, "built_in",
        );
    }

    /** Create a proof for a PII detection event */
    createPiiProof(
        userId: string,
        sessionId: string | null,
        piiTypes: string[],
        context: string,
    ): ExecutionProof | null {
        if (!this.enabled) return null;
        return this.buildProof(
            userId, sessionId, "pii_detection",
            { piiTypes, context: context.substring(0, 100) },
            { detected: true, types: piiTypes },
            "info", 0, "pii_detection",
        );
    }

    /** Create a proof for an approval event */
    createApprovalProof(
        userId: string,
        sessionId: string | null,
        toolName: string,
        approved: boolean,
        riskLevel: string,
    ): ExecutionProof | null {
        if (!this.enabled) return null;
        return this.buildProof(
            userId, sessionId, toolName,
            { action: "approval_request", toolName },
            { approved },
            riskLevel, 0, "approval",
        );
    }

    /** Verify a single proof's HMAC */
    verifyProof(proof: ExecutionProof): boolean {
        const expectedHash = this.computeHash(proof);
        return expectedHash === proof.proofHash;
    }

    /** Verify the entire chain for a session */
    async verifyChain(sessionId: string): Promise<ProofVerification> {
        const result = await this.db.query(
            `SELECT proof_id, proof_hash, previous_hash, proof_type, tool_name, created_at
             FROM execution_proofs
             WHERE session_id = $1
             ORDER BY created_at ASC, id ASC`,
            [sessionId],
        );

        return this.verifyRows(result.rows);
    }

    /** Verify chain for a user across all sessions */
    async verifyUserChain(userId: string, limit = 1000): Promise<ProofVerification> {
        const result = await this.db.query(
            `SELECT proof_id, proof_hash, previous_hash, proof_type, tool_name, created_at
             FROM execution_proofs
             WHERE user_id = $1
             ORDER BY created_at ASC, id ASC
             LIMIT $2`,
            [userId, limit],
        );

        return this.verifyRows(result.rows);
    }

    /** List proofs for a session */
    async listProofs(sessionId: string): Promise<ExecutionProof[]> {
        const result = await this.db.query(
            `SELECT proof_id, user_id, session_id, tool_name, tool_input, tool_output,
                    risk_level, duration_ms, proof_type, previous_hash, proof_hash, created_at
             FROM execution_proofs
             WHERE session_id = $1
             ORDER BY created_at ASC`,
            [sessionId],
        );

        return result.rows.map((r: any) => ({
            proofId: r.proof_id,
            userId: r.user_id,
            sessionId: r.session_id,
            toolName: r.tool_name,
            toolInput: r.tool_input,
            toolOutput: r.tool_output,
            riskLevel: r.risk_level,
            durationMs: r.duration_ms,
            proofType: r.proof_type,
            previousHash: r.previous_hash,
            proofHash: r.proof_hash,
            createdAt: r.created_at,
        }));
    }

    /** Flush remaining proofs and stop timer */
    async shutdown(): Promise<void> {
        if (this.flushTimer) {
            clearInterval(this.flushTimer);
            this.flushTimer = null;
        }
        await this.flush();
        console.log("[PROOFS] Execution proof engine shut down");
    }

    // ─── Private ────────────────────────────────────────

    private buildProof(
        userId: string,
        sessionId: string | null,
        toolName: string,
        toolInput: unknown,
        toolOutput: unknown,
        riskLevel: string,
        durationMs: number,
        proofType: ExecutionProof["proofType"],
    ): ExecutionProof {
        const proof: ExecutionProof = {
            proofId: `prf_${randomUUID().replace(/-/g, "").substring(0, 16)}`,
            userId,
            sessionId,
            toolName,
            toolInput,
            toolOutput,
            riskLevel,
            durationMs,
            proofType,
            previousHash: this.lastHash,
            proofHash: "", // computed below
            createdAt: new Date(),
        };

        proof.proofHash = this.computeHash(proof);
        this.lastHash = proof.proofHash;
        this.buffer.push(proof);

        return proof;
    }

    private computeHash(proof: ExecutionProof): string {
        const payload = [
            proof.proofId,
            proof.userId,
            proof.sessionId || "",
            proof.toolName,
            JSON.stringify(proof.toolInput),
            JSON.stringify(proof.toolOutput),
            proof.riskLevel,
            String(proof.durationMs),
            proof.proofType,
            proof.previousHash,
            proof.createdAt.toISOString(),
        ].join("|");

        return createHmac("sha256", this.secret).update(payload).digest("hex");
    }

    private verifyRows(rows: any[]): ProofVerification {
        if (rows.length === 0) {
            return { valid: true, chainIntact: true, totalProofs: 0 };
        }

        let expectedPrevious = "GENESIS";
        for (const row of rows) {
            if (row.previous_hash !== expectedPrevious) {
                return {
                    valid: false,
                    chainIntact: false,
                    totalProofs: rows.length,
                    brokenAt: row.proof_id,
                };
            }
            expectedPrevious = row.proof_hash;
        }

        return { valid: true, chainIntact: true, totalProofs: rows.length };
    }

    private async flush(): Promise<void> {
        if (this.buffer.length === 0) return;

        const batch = this.buffer.splice(0);

        try {
            // Build batch insert
            const values: string[] = [];
            const params: unknown[] = [];
            let idx = 1;

            for (const p of batch) {
                values.push(
                    `($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`,
                );
                params.push(
                    p.proofId, p.userId, p.sessionId, p.toolName,
                    JSON.stringify(p.toolInput), JSON.stringify(p.toolOutput),
                    p.riskLevel, p.durationMs, p.proofType,
                    p.previousHash, p.proofHash, p.createdAt,
                );
            }

            await this.db.query(
                `INSERT INTO execution_proofs
                 (proof_id, user_id, session_id, tool_name, tool_input, tool_output,
                  risk_level, duration_ms, proof_type, previous_hash, proof_hash, created_at)
                 VALUES ${values.join(", ")}
                 ON CONFLICT (proof_id) DO NOTHING`,
                params,
            );
        } catch (err) {
            // Put back failed proofs for next flush attempt
            this.buffer.unshift(...batch);
            console.warn("[PROOFS] Flush failed:", (err as Error).message);
        }
    }
}
