/**
 * LedgerPage — Decision Ledger + Adaptive Security Dashboard.
 *
 * 5 sections: Overview Cards, Decision Timeline, Entry Detail,
 * Chain Integrity, Trust Dashboard.
 */

import React, { useState, useCallback } from "react";
import { useLedger } from "../hooks/useLedger.js";
import type { LedgerEntry } from "../hooks/useLedger.js";

// ─── Theme ──────────────────────────────────────────────

const C = {
    bg: "#0d1117",
    card: "#161b22",
    border: "#21262d",
    text: "#e6edf3",
    textSec: "#8b949e",
    textTert: "#484f58",
    cyan: "#00e5cc",
    green: "#3fb950",
    red: "#f85149",
    orange: "#f0883e",
    purple: "#d2a8ff",
    yellow: "#d29922",
};

// ─── Helpers ────────────────────────────────────────────

function timeAgo(dateStr: string): string {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

function riskColor(level: string): string {
    switch (level) {
        case "low": return C.green;
        case "medium": return C.yellow;
        case "high": return C.orange;
        case "critical": return C.red;
        default: return C.textSec;
    }
}

function scoreColor(score: number | null): string {
    if (score === null) return C.textSec;
    if (score >= 0.8) return C.green;
    if (score >= 0.5) return C.yellow;
    return C.red;
}

function modeColor(mode: string): string {
    switch (mode) {
        case "spectator": return C.purple;
        case "balanced": return C.cyan;
        case "autonomous": return C.orange;
        default: return C.textSec;
    }
}

// ─── Shared Styles ──────────────────────────────────────

const cardStyle: React.CSSProperties = {
    background: C.card,
    border: `1px solid ${C.border}`,
    borderRadius: 8,
    padding: 16,
};

const badgeStyle = (color: string): React.CSSProperties => ({
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: 12,
    fontSize: 11,
    fontWeight: 600,
    color: C.bg,
    background: color,
});

// ─── LedgerPage ─────────────────────────────────────────

export function LedgerPage() {
    const {
        entries, stats, trustProfiles, verification,
        decisions, loading, error, refresh,
        fetchEntry, verifyChain, rollback, setSecurityMode,
    } = useLedger();

    const [selectedEntry, setSelectedEntry] = useState<LedgerEntry | null>(null);
    const [verifying, setVerifying] = useState(false);

    const handleVerify = useCallback(async () => {
        setVerifying(true);
        await verifyChain();
        setVerifying(false);
    }, [verifyChain]);

    const handleEntryClick = useCallback(async (ledgerId: string) => {
        const entry = await fetchEntry(ledgerId);
        setSelectedEntry(entry);
    }, [fetchEntry]);

    if (loading) {
        return (
            <div style={{ padding: 40, color: C.textSec, fontFamily: "monospace" }}>
                Loading ledger data...
            </div>
        );
    }

    if (error) {
        return (
            <div style={{ padding: 40, color: C.red, fontFamily: "monospace" }}>
                Error: {error}
            </div>
        );
    }

    return (
        <div style={{
            padding: "24px 32px",
            fontFamily: "'Inter', -apple-system, sans-serif",
            color: C.text,
            maxWidth: 1200,
        }}>
            {/* Header */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24 }}>
                <div>
                    <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0, color: C.text }}>
                        Decision Ledger
                    </h1>
                    <p style={{ fontSize: 13, color: C.textSec, margin: "4px 0 0" }}>
                        Hash-chained audit trail of every agent decision
                    </p>
                </div>
                <button
                    onClick={refresh}
                    style={{
                        background: C.card, border: `1px solid ${C.border}`,
                        color: C.textSec, padding: "6px 14px", borderRadius: 6,
                        cursor: "pointer", fontSize: 12,
                    }}
                >
                    Refresh
                </button>
            </div>

            {/* Overview Cards */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 24 }}>
                <StatCard label="Total Decisions" value={stats?.totalEntries ?? 0} />
                <StatCard
                    label="Avg Score"
                    value={stats?.avgEvaluationScore != null ? stats.avgEvaluationScore.toFixed(2) : "N/A"}
                    color={scoreColor(stats?.avgEvaluationScore ?? null)}
                />
                <StatCard
                    label="Avg Duration"
                    value={stats?.avgDurationMs != null ? `${Math.round(stats.avgDurationMs)}ms` : "N/A"}
                />
                <StatCard label="Total Tool Calls" value={stats?.totalToolCalls ?? 0} />
            </div>

            {/* Chain Integrity */}
            <div style={{ ...cardStyle, marginBottom: 24, display: "flex", alignItems: "center", gap: 16 }}>
                <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Chain Integrity</div>
                    {verification ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span style={{
                                width: 10, height: 10, borderRadius: "50%",
                                background: verification.valid ? C.green : C.red,
                                display: "inline-block",
                            }} />
                            <span style={{ fontSize: 13, color: verification.valid ? C.green : C.red }}>
                                {verification.valid ? "Chain intact" : `Broken at ${verification.brokenAt}`}
                            </span>
                            <span style={{ fontSize: 12, color: C.textSec, marginLeft: 8 }}>
                                ({verification.totalEntries} entries)
                            </span>
                        </div>
                    ) : (
                        <span style={{ fontSize: 12, color: C.textSec }}>Not verified yet</span>
                    )}
                </div>
                <button
                    onClick={handleVerify}
                    disabled={verifying}
                    style={{
                        background: C.cyan, color: C.bg,
                        border: "none", padding: "6px 16px", borderRadius: 6,
                        cursor: verifying ? "wait" : "pointer",
                        fontSize: 12, fontWeight: 600,
                        opacity: verifying ? 0.6 : 1,
                    }}
                >
                    {verifying ? "Verifying..." : "Verify Chain"}
                </button>
            </div>

            {/* Main Content: Timeline + Detail */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 24 }}>
                {/* Decision Timeline */}
                <div style={cardStyle}>
                    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Decision Timeline</div>
                    <div style={{ maxHeight: 480, overflowY: "auto" }}>
                        {entries.length === 0 ? (
                            <div style={{ color: C.textSec, fontSize: 12, padding: 16, textAlign: "center" }}>
                                No decisions recorded yet
                            </div>
                        ) : entries.map(entry => (
                            <div
                                key={entry.ledgerId}
                                onClick={() => handleEntryClick(entry.ledgerId)}
                                style={{
                                    padding: "10px 12px",
                                    borderBottom: `1px solid ${C.border}`,
                                    cursor: "pointer",
                                    background: selectedEntry?.ledgerId === entry.ledgerId ? "#1c2128" : "transparent",
                                    transition: "background 0.15s",
                                }}
                            >
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                        <span style={{ fontSize: 12, fontWeight: 600 }}>
                                            {entry.triggerType}
                                        </span>
                                        {entry.toolCalls.length > 0 && (
                                            <span style={{ fontSize: 11, color: C.cyan }}>
                                                {entry.toolCalls.length} tool{entry.toolCalls.length > 1 ? "s" : ""}
                                            </span>
                                        )}
                                    </div>
                                    <span style={{ fontSize: 11, color: C.textTert }}>
                                        {timeAgo(entry.createdAt)}
                                    </span>
                                </div>
                                <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                                    {entry.evaluationScore != null && (
                                        <span style={{ fontSize: 11, color: scoreColor(entry.evaluationScore) }}>
                                            {entry.evaluationScore.toFixed(2)}
                                        </span>
                                    )}
                                    {entry.totalDurationMs != null && (
                                        <span style={{ fontSize: 11, color: C.textSec }}>
                                            {entry.totalDurationMs}ms
                                        </span>
                                    )}
                                    {entry.thinkingUsed && (
                                        <span style={{ fontSize: 11, color: C.purple }}>thinking</span>
                                    )}
                                    {entry.planCreated && (
                                        <span style={{ fontSize: 11, color: C.orange }}>planned</span>
                                    )}
                                    {entry.reversible && (
                                        <span style={{ fontSize: 11, color: C.yellow }}>reversible</span>
                                    )}
                                </div>
                                {entry.rawInput && (
                                    <div style={{ fontSize: 11, color: C.textTert, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                        {entry.rawInput.substring(0, 80)}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </div>

                {/* Entry Detail */}
                <div style={cardStyle}>
                    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Entry Detail</div>
                    {selectedEntry ? (
                        <EntryDetail entry={selectedEntry} onRollback={rollback} />
                    ) : (
                        <div style={{ color: C.textSec, fontSize: 12, padding: 16, textAlign: "center" }}>
                            Select an entry from the timeline
                        </div>
                    )}
                </div>
            </div>

            {/* Trust Dashboard */}
            <div style={cardStyle}>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Adaptive Security</div>
                {trustProfiles.length === 0 ? (
                    <div style={{ color: C.textSec, fontSize: 12, padding: 16, textAlign: "center" }}>
                        No trust profiles yet. Approve or deny tools to build trust.
                    </div>
                ) : (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
                        {trustProfiles.map(profile => (
                            <TrustCard
                                key={profile.toolCategory}
                                profile={profile}
                                onModeChange={setSecurityMode}
                            />
                        ))}
                    </div>
                )}

                {/* Recent Security Decisions */}
                {decisions.length > 0 && (
                    <div style={{ marginTop: 16 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: C.textSec }}>
                            Recent Decisions
                        </div>
                        <div style={{ maxHeight: 200, overflowY: "auto" }}>
                            {decisions.slice(0, 10).map((d, i) => (
                                <div key={i} style={{
                                    display: "flex", alignItems: "center", gap: 8,
                                    padding: "6px 0", borderBottom: `1px solid ${C.border}`,
                                    fontSize: 12,
                                }}>
                                    <span style={{ ...badgeStyle(decisionColor(d.decision)), minWidth: 80, textAlign: "center" }}>
                                        {d.decision.replace("_", " ")}
                                    </span>
                                    <span style={{ color: C.text, fontWeight: 500 }}>{d.toolName}</span>
                                    <span style={{ color: riskColor(d.riskLevel) }}>{d.riskLevel}</span>
                                    {d.trustScoreAtDecision != null && (
                                        <span style={{ color: C.textSec }}>trust: {d.trustScoreAtDecision.toFixed(2)}</span>
                                    )}
                                    <span style={{ color: C.textTert, marginLeft: "auto" }}>
                                        {timeAgo(d.createdAt)}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

// ─── Subcomponents ──────────────────────────────────────

function StatCard({ label, value, color }: { label: string; value: string | number; color?: string }) {
    return (
        <div style={cardStyle}>
            <div style={{ fontSize: 11, color: C.textSec, marginBottom: 4 }}>{label}</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: color || C.text }}>
                {value}
            </div>
        </div>
    );
}

function EntryDetail({ entry, onRollback }: { entry: LedgerEntry; onRollback: (id: string) => void }) {
    const phases = [
        {
            name: "Perception",
            color: C.cyan,
            items: [
                { k: "Trigger", v: entry.triggerType },
                { k: "Input", v: entry.rawInput?.substring(0, 100) || "N/A" },
                { k: "PII Detected", v: entry.piiDetected ? "Yes" : "No" },
                { k: "Channel", v: entry.channel || "N/A" },
            ],
        },
        {
            name: "Context",
            color: C.purple,
            items: Object.entries(entry.contextLayers).map(([k, v]) => ({
                k: k.charAt(0).toUpperCase() + k.slice(1),
                v: `${v} chars`,
            })).concat([
                { k: "Build Time", v: entry.contextBuildMs ? `${entry.contextBuildMs}ms` : "N/A" },
            ]),
        },
        {
            name: "Intention",
            color: C.orange,
            items: [
                { k: "Plan Created", v: entry.planCreated ? "Yes" : "No" },
                ...(entry.planSummary ? [{ k: "Goal", v: entry.planSummary }] : []),
                ...(entry.planStepCount > 0 ? [{ k: "Steps", v: String(entry.planStepCount) }] : []),
            ],
        },
        {
            name: "Policy",
            color: C.yellow,
            items: [
                { k: "Alleles", v: Object.keys(entry.activeAlleles).length > 0 ? Object.entries(entry.activeAlleles).map(([g, v]) => `${g}:${v}`).join(", ") : "none" },
                { k: "Skills", v: entry.skillsLoaded.length > 0 ? entry.skillsLoaded.join(", ") : "none" },
                { k: "Prompt Hash", v: entry.systemPromptHash || "N/A" },
            ],
        },
        {
            name: "Execution",
            color: C.green,
            items: [
                { k: "Iterations", v: String(entry.iterationCount) },
                { k: "Tools", v: entry.toolCalls.map(t => `${t.name}(${t.success ? "ok" : "fail"})`).join(", ") || "none" },
                { k: "Duration", v: entry.totalDurationMs ? `${entry.totalDurationMs}ms` : "N/A" },
                { k: "Thinking", v: entry.thinkingUsed ? "Yes" : "No" },
            ],
        },
        {
            name: "Outcome",
            color: C.cyan,
            items: [
                { k: "Response Length", v: entry.responseLength ? `${entry.responseLength} chars` : "N/A" },
                { k: "Score", v: entry.evaluationScore != null ? entry.evaluationScore.toFixed(2) : "N/A" },
                { k: "Task Type", v: entry.taskType || "N/A" },
            ],
        },
    ];

    return (
        <div style={{ maxHeight: 480, overflowY: "auto" }}>
            <div style={{ fontSize: 11, color: C.textTert, marginBottom: 8, fontFamily: "monospace" }}>
                {entry.ledgerId} &middot; hash: {entry.ledgerHash.substring(0, 12)}...
            </div>

            {phases.map(phase => (
                <div key={phase.name} style={{
                    marginBottom: 12,
                    borderLeft: `3px solid ${phase.color}`,
                    paddingLeft: 12,
                }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: phase.color, marginBottom: 4 }}>
                        {phase.name}
                    </div>
                    {phase.items.map((item, i) => (
                        <div key={i} style={{ display: "flex", gap: 8, fontSize: 11, marginBottom: 2 }}>
                            <span style={{ color: C.textSec, minWidth: 80 }}>{item.k}:</span>
                            <span style={{ color: C.text, wordBreak: "break-word" }}>{item.v}</span>
                        </div>
                    ))}
                </div>
            ))}

            {/* Security Checks */}
            {entry.securityChecks.length > 0 && (
                <div style={{ marginBottom: 12, borderLeft: `3px solid ${C.red}`, paddingLeft: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.red, marginBottom: 4 }}>
                        Security
                    </div>
                    {entry.securityChecks.map((check, i) => (
                        <div key={i} style={{ fontSize: 11, marginBottom: 2 }}>
                            <span style={{ color: check.allowed ? C.green : C.red }}>
                                {check.allowed ? "\u2713" : "\u2717"}
                            </span>{" "}
                            <span style={{ color: C.text }}>{check.toolName}</span>{" "}
                            <span style={{ color: riskColor(check.riskLevel) }}>({check.riskLevel})</span>
                            {check.reason && <span style={{ color: C.textSec }}> — {check.reason}</span>}
                        </div>
                    ))}
                </div>
            )}

            {/* Rollback */}
            {entry.reversible && entry.rollbackStatus === "none" && (
                <button
                    onClick={() => onRollback(entry.ledgerId)}
                    style={{
                        background: "transparent",
                        border: `1px solid ${C.orange}`,
                        color: C.orange,
                        padding: "4px 12px",
                        borderRadius: 6,
                        cursor: "pointer",
                        fontSize: 11,
                        marginTop: 8,
                    }}
                >
                    Initiate Rollback
                </button>
            )}
            {entry.rollbackStatus !== "none" && (
                <div style={{ fontSize: 11, color: C.yellow, marginTop: 8 }}>
                    Rollback status: {entry.rollbackStatus}
                </div>
            )}
        </div>
    );
}

function TrustCard({ profile, onModeChange }: { profile: { toolCategory: string; trustScore: number; totalApprovals: number; totalDenials: number; consecutiveApprovals: number; mode: string }; onModeChange: (cat: string, mode: string) => void }) {
    const barWidth = Math.max(0, Math.min(100, profile.trustScore * 100));

    return (
        <div style={{ ...cardStyle, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{profile.toolCategory}</span>
                <span style={badgeStyle(modeColor(profile.mode))}>{profile.mode}</span>
            </div>
            {/* Trust bar */}
            <div style={{ height: 6, background: C.border, borderRadius: 3, marginBottom: 8 }}>
                <div style={{
                    height: "100%",
                    width: `${barWidth}%`,
                    background: barWidth > 80 ? C.green : barWidth > 50 ? C.yellow : C.red,
                    borderRadius: 3,
                    transition: "width 0.3s",
                }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: C.textSec, marginBottom: 8 }}>
                <span>Trust: {(profile.trustScore * 100).toFixed(0)}%</span>
                <span>{profile.totalApprovals} approved / {profile.totalDenials} denied</span>
            </div>
            {/* Mode toggle */}
            <div style={{ display: "flex", gap: 4 }}>
                {(["spectator", "balanced", "autonomous"] as const).map(mode => (
                    <button
                        key={mode}
                        onClick={() => onModeChange(profile.toolCategory, mode)}
                        style={{
                            flex: 1,
                            padding: "3px 0",
                            fontSize: 10,
                            fontWeight: profile.mode === mode ? 600 : 400,
                            background: profile.mode === mode ? modeColor(mode) : "transparent",
                            color: profile.mode === mode ? C.bg : C.textSec,
                            border: `1px solid ${profile.mode === mode ? modeColor(mode) : C.border}`,
                            borderRadius: 4,
                            cursor: "pointer",
                        }}
                    >
                        {mode}
                    </button>
                ))}
            </div>
        </div>
    );
}

function decisionColor(decision: string): string {
    switch (decision) {
        case "auto_approved": return C.green;
        case "user_approved": return C.cyan;
        case "user_denied": return C.red;
        case "gate_blocked": return C.orange;
        default: return C.textSec;
    }
}
