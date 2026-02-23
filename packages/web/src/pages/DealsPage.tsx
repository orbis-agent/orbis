/**
 * Deals Page — Pipeline view for sales deals.
 */

import React, { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../auth/api.js";

interface Deal {
    id: string;
    title: string;
    value: string;
    stage: string;
    expected_close: string | null;
    notes: string | null;
    contact_name: string | null;
    created_at: string;
}

const STAGES = ["lead", "qualified", "proposal", "negotiation", "won", "lost"];

const STAGE_COLORS: Record<string, string> = {
    lead: "#8b949e",
    qualified: "#58a6ff",
    proposal: "#d2a8ff",
    negotiation: "#f0883e",
    won: "#3fb950",
    lost: "#f85149",
};

export function DealsPage() {
    const [deals, setDeals] = useState<Deal[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);

    const loadDeals = useCallback(async () => {
        setLoading(true);
        try {
            const data = await apiFetch<{ deals: Deal[] }>("/api/crm/deals?limit=100");
            setDeals(data.deals);
        } catch { /* ignore */ }
        setLoading(false);
    }, []);

    useEffect(() => { loadDeals(); }, [loadDeals]);

    const moveDeal = async (dealId: string, newStage: string) => {
        try {
            await apiFetch(`/api/crm/deals/${dealId}`, { method: "PUT", body: { stage: newStage } });
            loadDeals();
        } catch { /* ignore */ }
    };

    const dealsByStage = STAGES.reduce<Record<string, Deal[]>>((acc, stage) => {
        acc[stage] = deals.filter(d => d.stage === stage);
        return acc;
    }, {});

    return (
        <div style={{ padding: "32px 40px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
                <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 600 }}>Deals Pipeline</h1>
                <button
                    onClick={() => setShowForm(!showForm)}
                    style={{
                        padding: "8px 16px",
                        background: "#238636",
                        color: "#fff",
                        border: "none",
                        borderRadius: 6,
                        cursor: "pointer",
                        fontSize: 14,
                    }}
                >
                    {showForm ? "Cancel" : "+ New Deal"}
                </button>
            </div>

            {showForm && (
                <DealForm onSave={() => { setShowForm(false); loadDeals(); }} />
            )}

            {loading ? (
                <div style={{ color: "#8b949e", padding: 20 }}>Loading deals...</div>
            ) : deals.length === 0 ? (
                <div style={{
                    background: "#161b22",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 40,
                    textAlign: "center",
                    color: "#8b949e",
                }}>
                    No deals yet. Try: "Create a deal: Website redesign for $5000"
                </div>
            ) : (
                <div style={{
                    display: "grid",
                    gridTemplateColumns: `repeat(${STAGES.length}, minmax(160px, 1fr))`,
                    gap: 12,
                    overflowX: "auto",
                }}>
                    {STAGES.map(stage => (
                        <div key={stage}>
                            {/* Column Header */}
                            <div style={{
                                padding: "8px 12px",
                                background: "#161b22",
                                borderRadius: "8px 8px 0 0",
                                borderBottom: `2px solid ${STAGE_COLORS[stage]}`,
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                            }}>
                                <span style={{
                                    color: STAGE_COLORS[stage],
                                    fontSize: 12,
                                    fontWeight: 600,
                                    textTransform: "uppercase",
                                }}>
                                    {stage}
                                </span>
                                <span style={{ color: "#484f58", fontSize: 11 }}>
                                    {dealsByStage[stage].length}
                                </span>
                            </div>

                            {/* Deal Cards */}
                            <div style={{
                                background: "#0d1117",
                                borderRadius: "0 0 8px 8px",
                                padding: 8,
                                minHeight: 100,
                                display: "flex",
                                flexDirection: "column",
                                gap: 8,
                            }}>
                                {dealsByStage[stage].map(deal => (
                                    <div key={deal.id} style={{
                                        background: "#161b22",
                                        border: "1px solid #21262d",
                                        borderRadius: 6,
                                        padding: 10,
                                    }}>
                                        <div style={{ color: "#e6edf3", fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                                            {deal.title}
                                        </div>
                                        <div style={{ color: "#3fb950", fontSize: 14, fontWeight: 600, marginBottom: 4 }}>
                                            ${parseFloat(deal.value).toFixed(0)}
                                        </div>
                                        {deal.contact_name && (
                                            <div style={{ color: "#8b949e", fontSize: 11, marginBottom: 6 }}>
                                                {deal.contact_name}
                                            </div>
                                        )}

                                        {/* Move buttons */}
                                        {stage !== "won" && stage !== "lost" && (
                                            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                                {getNextStages(stage).map(next => (
                                                    <button
                                                        key={next}
                                                        onClick={() => moveDeal(deal.id, next)}
                                                        style={{
                                                            padding: "2px 6px",
                                                            background: "transparent",
                                                            border: `1px solid ${STAGE_COLORS[next]}44`,
                                                            color: STAGE_COLORS[next],
                                                            borderRadius: 3,
                                                            cursor: "pointer",
                                                            fontSize: 10,
                                                        }}
                                                    >
                                                        {next === "won" ? "Won" : next === "lost" ? "Lost" : "\u2192 " + next}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function getNextStages(current: string): string[] {
    const idx = STAGES.indexOf(current);
    const next: string[] = [];
    if (idx < STAGES.length - 2) next.push(STAGES[idx + 1]); // Next in pipeline
    if (current !== "won") next.push("won");
    if (current !== "lost") next.push("lost");
    return next;
}

function DealForm({ onSave }: { onSave: () => void }) {
    const [title, setTitle] = useState("");
    const [value, setValue] = useState("");
    const [stage, setStage] = useState("lead");
    const [saving, setSaving] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!title.trim()) return;
        setSaving(true);
        try {
            await apiFetch("/api/crm/deals", {
                method: "POST",
                body: { title, value: parseFloat(value) || 0, stage },
            });
            onSave();
        } catch { /* ignore */ }
        setSaving(false);
    };

    const inputStyle = {
        padding: "8px 12px",
        background: "#0d1117",
        border: "1px solid #30363d",
        borderRadius: 6,
        color: "#e6edf3",
        fontSize: 14,
        outline: "none",
    };

    return (
        <form onSubmit={handleSubmit} style={{
            background: "#161b22",
            border: "1px solid #21262d",
            borderRadius: 8,
            padding: 20,
            marginBottom: 20,
        }}>
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <input placeholder="Deal title *" value={title} onChange={e => setTitle(e.target.value)} required style={{ ...inputStyle, flex: 2 }} />
                <input placeholder="Value ($)" type="number" value={value} onChange={e => setValue(e.target.value)} step="0.01" style={{ ...inputStyle, width: 120 }} />
                <select value={stage} onChange={e => setStage(e.target.value)} style={inputStyle}>
                    {STAGES.filter(s => s !== "won" && s !== "lost").map(s => (
                        <option key={s} value={s}>{s}</option>
                    ))}
                </select>
                <button type="submit" disabled={saving || !title.trim()} style={{
                    padding: "8px 20px",
                    background: title.trim() ? "#238636" : "#21262d",
                    color: "#fff",
                    border: "none",
                    borderRadius: 6,
                    cursor: title.trim() ? "pointer" : "default",
                    fontSize: 14,
                    whiteSpace: "nowrap",
                }}>
                    {saving ? "..." : "Add Deal"}
                </button>
            </div>
        </form>
    );
}
