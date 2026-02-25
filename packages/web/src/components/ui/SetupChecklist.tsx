/**
 * SetupChecklist — Honest, real-time status of every integration.
 *
 * Shows exactly what's configured and what's missing.
 * Every user must know what they need for the agent to work at 100%.
 */

import React, { useState, useEffect } from "react";
import { apiFetch } from "../../auth/api.js";

// ─── Types ──────────────────────────────────────────────

type CheckStatus = "ready" | "partial" | "missing" | "error";

interface SetupCheck {
    id: string;
    name: string;
    category: "core" | "voice" | "desktop" | "plugins" | "channels" | "security";
    status: CheckStatus;
    message: string;
    action?: string;
    link?: string;
    required: boolean;
    enables?: string;
}

interface SetupStatus {
    overallScore: number;
    totalChecks: number;
    readyCount: number;
    missingCount: number;
    checks: SetupCheck[];
}

// ─── Category Labels ────────────────────────────────────

const CATEGORY_LABELS: Record<string, { label: string; icon: string }> = {
    core: { label: "Esencial", icon: "\u2699\uFE0F" },
    voice: { label: "Voz", icon: "\uD83C\uDF99\uFE0F" },
    desktop: { label: "Desktop", icon: "\uD83D\uDDA5\uFE0F" },
    plugins: { label: "Plugins", icon: "\uD83D\uDD0C" },
    channels: { label: "Canales", icon: "\uD83D\uDCE8" },
    security: { label: "Avanzado", icon: "\uD83D\uDEE1\uFE0F" },
};

// ─── Status Colors ──────────────────────────────────────

const STATUS_COLORS: Record<CheckStatus, { bg: string; text: string; label: string }> = {
    ready: { bg: "#23863622", text: "#3fb950", label: "Listo" },
    partial: { bg: "#d2992222", text: "#d29922", label: "Parcial" },
    missing: { bg: "#f8514922", text: "#f85149", label: "Falta" },
    error: { bg: "#f8514922", text: "#f85149", label: "Error" },
};

// ─── Component ──────────────────────────────────────────

export function SetupChecklist({ compact = false }: { compact?: boolean }) {
    const [status, setStatus] = useState<SetupStatus | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [expandedCategory, setExpandedCategory] = useState<string | null>(null);

    useEffect(() => {
        apiFetch<SetupStatus>("/api/setup/status")
            .then(setStatus)
            .catch(err => setError(err instanceof Error ? err.message : "Error"))
            .finally(() => setLoading(false));
    }, []);

    if (loading) {
        return (
            <div style={{
                background: "#161b22", border: "1px solid #21262d", borderRadius: 8,
                padding: 24, marginBottom: 24,
            }}>
                <div style={{ color: "#8b949e", fontSize: 14 }}>Verificando configuración...</div>
            </div>
        );
    }

    if (error || !status) {
        return (
            <div style={{
                background: "#161b22", border: "1px solid #f8514940", borderRadius: 8,
                padding: 24, marginBottom: 24,
            }}>
                <div style={{ color: "#f85149", fontSize: 14 }}>
                    No se pudo verificar la configuración: {error}
                </div>
            </div>
        );
    }

    // Group checks by category
    const categories = [...new Set(status.checks.map(c => c.category))];
    const grouped = categories.map(cat => ({
        category: cat,
        ...CATEGORY_LABELS[cat],
        checks: status.checks.filter(c => c.category === cat),
        readyCount: status.checks.filter(c => c.category === cat && c.status === "ready").length,
        totalCount: status.checks.filter(c => c.category === cat).length,
    }));

    // Score color
    const scoreColor = status.overallScore >= 80 ? "#3fb950"
        : status.overallScore >= 50 ? "#d29922"
        : "#f85149";

    const missingChecks = status.checks.filter(c => c.status !== "ready");

    return (
        <div style={{
            background: "#161b22", border: "1px solid #21262d", borderRadius: 8,
            padding: 24, marginBottom: 24,
        }}>
            {/* Header */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                    <div style={{ color: "#e6edf3", fontSize: 16, fontWeight: 600 }}>
                        Estado del Sistema
                    </div>
                    <div style={{ color: "#484f58", fontSize: 12, marginTop: 4 }}>
                        Todo lo que el agente necesita para funcionar al 100%
                    </div>
                </div>
                <div style={{ textAlign: "center" }}>
                    <div style={{
                        width: 56, height: 56, borderRadius: "50%",
                        border: `3px solid ${scoreColor}`,
                        display: "flex", alignItems: "center", justifyContent: "center",
                        background: `${scoreColor}11`,
                    }}>
                        <span style={{ color: scoreColor, fontSize: 18, fontWeight: 700 }}>
                            {status.overallScore}%
                        </span>
                    </div>
                    <div style={{ color: "#484f58", fontSize: 10, marginTop: 4 }}>
                        {status.readyCount}/{status.totalChecks}
                    </div>
                </div>
            </div>

            {/* Quick summary if missing stuff */}
            {missingChecks.length > 0 && !compact && (
                <div style={{
                    background: "#f8514910", border: "1px solid #f8514930",
                    borderRadius: 6, padding: "12px 16px", marginBottom: 20,
                }}>
                    <div style={{ color: "#f85149", fontSize: 13, fontWeight: 500, marginBottom: 8 }}>
                        {missingChecks.length} {missingChecks.length === 1 ? "cosa falta" : "cosas faltan"} para funcionar al 100%
                    </div>
                    {missingChecks.filter(c => c.action).slice(0, 3).map(c => (
                        <div key={c.id} style={{ color: "#8b949e", fontSize: 12, marginBottom: 4, paddingLeft: 8 }}>
                            &bull; <strong style={{ color: "#e6edf3" }}>{c.name}</strong>: {c.action}
                            {c.enables && (
                                <span style={{ color: "#484f58" }}> &mdash; habilita: {c.enables}</span>
                            )}
                        </div>
                    ))}
                    {missingChecks.filter(c => c.action).length > 3 && (
                        <div style={{ color: "#484f58", fontSize: 11, paddingLeft: 8, marginTop: 4 }}>
                            y {missingChecks.filter(c => c.action).length - 3} más...
                        </div>
                    )}
                </div>
            )}

            {/* Category rows */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {grouped.map(g => {
                    const isExpanded = expandedCategory === g.category;
                    const allReady = g.readyCount === g.totalCount;

                    return (
                        <div key={g.category} style={{
                            background: "#0d1117", border: "1px solid #21262d",
                            borderRadius: 8, overflow: "hidden",
                        }}>
                            {/* Category header */}
                            <div
                                onClick={() => setExpandedCategory(isExpanded ? null : g.category)}
                                style={{
                                    display: "flex", justifyContent: "space-between", alignItems: "center",
                                    padding: "12px 16px", cursor: "pointer",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                    <span style={{ fontSize: 16 }}>{g.icon}</span>
                                    <span style={{ color: "#e6edf3", fontSize: 14, fontWeight: 500 }}>{g.label}</span>
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span style={{
                                        padding: "2px 10px", borderRadius: 12, fontSize: 11,
                                        background: allReady ? "#23863622" : "#f8514915",
                                        color: allReady ? "#3fb950" : "#8b949e",
                                    }}>
                                        {g.readyCount}/{g.totalCount}
                                    </span>
                                    <span style={{
                                        color: "#484f58", fontSize: 10,
                                        transform: isExpanded ? "rotate(180deg)" : "rotate(0)",
                                        transition: "transform 0.2s",
                                    }}>{"\u25BC"}</span>
                                </div>
                            </div>

                            {/* Expanded checks */}
                            {isExpanded && (
                                <div style={{ borderTop: "1px solid #21262d", padding: "8px 16px 12px" }}>
                                    {g.checks.map(check => {
                                        const s = STATUS_COLORS[check.status];
                                        return (
                                            <div key={check.id} style={{
                                                padding: "10px 0",
                                                borderBottom: "1px solid #161b2280",
                                            }}>
                                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                            <span style={{ color: "#e6edf3", fontSize: 13, fontWeight: 500 }}>
                                                                {check.name}
                                                            </span>
                                                            {check.required && (
                                                                <span style={{ color: "#f85149", fontSize: 10 }}>REQUERIDO</span>
                                                            )}
                                                        </div>
                                                        <div style={{ color: "#8b949e", fontSize: 12, marginTop: 4 }}>
                                                            {check.message}
                                                        </div>
                                                        {check.action && (
                                                            <div style={{
                                                                color: "#d29922", fontSize: 12, marginTop: 6,
                                                                background: "#d2992210", padding: "6px 10px", borderRadius: 4,
                                                            }}>
                                                                {check.action}
                                                                {check.link && !check.link.startsWith("/") && (
                                                                    <a
                                                                        href={check.link}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        style={{
                                                                            color: "#00e5cc", marginLeft: 8,
                                                                            fontSize: 11, textDecoration: "none",
                                                                        }}
                                                                    >
                                                                        Ir &rarr;
                                                                    </a>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <span style={{
                                                        padding: "2px 8px", borderRadius: 4, fontSize: 10,
                                                        background: s.bg, color: s.text,
                                                        flexShrink: 0, marginLeft: 12,
                                                    }}>
                                                        {s.label}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
