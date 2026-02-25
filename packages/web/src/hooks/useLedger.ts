/**
 * useLedger — React hook for Decision Ledger Dashboard data.
 *
 * Fetches ledger timeline, stats, trust profiles, and chain verification.
 * Provides actions for rollback and security mode changes.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { apiFetch } from "../auth/api.js";

// ─── Types ──────────────────────────────────────────────

export interface LedgerEntry {
    ledgerId: string;
    userId: string;
    sessionId: string;
    triggerType: string;
    rawInput: string | null;
    inputScan: Record<string, unknown>;
    piiDetected: boolean;
    channel: string | null;
    contextLayers: Record<string, number>;
    contextBuildMs: number | null;
    planCreated: boolean;
    planSummary: string | null;
    planStepCount: number;
    activeAlleles: Record<string, string>;
    skillsLoaded: string[];
    systemPromptHash: string | null;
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
    rollbackStatus: string;
    previousHash: string;
    ledgerHash: string;
    startedAt: string;
    completedAt: string | null;
    createdAt: string;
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

export interface LedgerVerification {
    valid: boolean;
    chainIntact: boolean;
    totalEntries: number;
    brokenAt?: string;
}

export interface TrustProfile {
    userId: string;
    toolCategory: string;
    trustScore: number;
    totalApprovals: number;
    totalDenials: number;
    consecutiveApprovals: number;
    mode: string;
    updatedAt: string;
}

export interface SecurityDecision {
    userId: string;
    toolName: string;
    toolCategory: string;
    riskLevel: string;
    decision: string;
    trustScoreAtDecision: number | null;
    createdAt: string;
}

// ─── Hook ───────────────────────────────────────────────

export function useLedger() {
    const [entries, setEntries] = useState<LedgerEntry[]>([]);
    const [stats, setStats] = useState<LedgerStats | null>(null);
    const [trustProfiles, setTrustProfiles] = useState<TrustProfile[]>([]);
    const [verification, setVerification] = useState<LedgerVerification | null>(null);
    const [decisions, setDecisions] = useState<SecurityDecision[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const mountedRef = useRef(true);

    const fetchAll = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);

            const [timeline, statsData, trust, decs] = await Promise.all([
                apiFetch<{ entries: LedgerEntry[] }>("/api/ledger/user/timeline?limit=50").catch(() => ({ entries: [] })),
                apiFetch<LedgerStats>("/api/ledger/stats").catch(() => null),
                apiFetch<{ profiles: TrustProfile[] }>("/api/ledger/security/trust").catch(() => ({ profiles: [] })),
                apiFetch<{ decisions: SecurityDecision[] }>("/api/ledger/security/decisions?limit=30").catch(() => ({ decisions: [] })),
            ]);

            if (!mountedRef.current) return;

            setEntries(timeline.entries);
            if (statsData) setStats(statsData);
            setTrustProfiles(trust.profiles);
            setDecisions(decs.decisions);
        } catch (err) {
            if (mountedRef.current) {
                setError((err as Error).message);
            }
        } finally {
            if (mountedRef.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        fetchAll();
        return () => { mountedRef.current = false; };
    }, [fetchAll]);

    const fetchEntry = useCallback(async (ledgerId: string): Promise<LedgerEntry | null> => {
        return apiFetch<LedgerEntry>(`/api/ledger/entries/${encodeURIComponent(ledgerId)}`).catch(() => null);
    }, []);

    const verifyChain = useCallback(async (): Promise<LedgerVerification | null> => {
        try {
            const v = await apiFetch<LedgerVerification>("/api/ledger/user/verify");
            setVerification(v);
            return v;
        } catch {
            return null;
        }
    }, []);

    const rollback = useCallback(async (ledgerId: string) => {
        await apiFetch(`/api/ledger/entries/${encodeURIComponent(ledgerId)}/rollback`, { method: "POST" });
        await fetchAll();
    }, [fetchAll]);

    const setSecurityMode = useCallback(async (category: string, mode: string) => {
        await apiFetch(`/api/ledger/security/mode/${encodeURIComponent(category)}`, {
            method: "PUT",
            body: { mode },
        });
        await fetchAll();
    }, [fetchAll]);

    const appendEntry = useCallback((entry: LedgerEntry) => {
        setEntries(prev => [entry, ...prev].slice(0, 100));
    }, []);

    return {
        entries,
        stats,
        trustProfiles,
        verification,
        decisions,
        loading,
        error,
        refresh: fetchAll,
        fetchEntry,
        verifyChain,
        rollback,
        setSecurityMode,
        appendEntry,
    };
}
