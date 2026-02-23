/**
 * Dashboard — CRM overview with key metrics.
 */

import React, { useState, useEffect } from "react";
import { apiFetch } from "../auth/api.js";

interface Stats {
    totalContacts: number;
    upcomingAppointments: number;
    revenueThisMonth: number;
    invoices: Record<string, { count: number; total: number }>;
    pipeline: Record<string, { count: number; value: number }>;
}

export function DashboardPage() {
    const [stats, setStats] = useState<Stats | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        apiFetch<Stats>("/api/crm/stats")
            .then(setStats)
            .catch(() => {})
            .finally(() => setLoading(false));
    }, []);

    if (loading) {
        return <div style={{ color: "#8b949e", padding: 40 }}>Loading dashboard...</div>;
    }

    if (!stats) {
        return <div style={{ color: "#8b949e", padding: 40 }}>Failed to load dashboard data.</div>;
    }

    const openInvoices = (stats.invoices.draft?.count || 0) + (stats.invoices.sent?.count || 0) + (stats.invoices.overdue?.count || 0);
    const pipelineTotal = Object.values(stats.pipeline).reduce((sum, s) => sum + s.value, 0);
    const pipelineCount = Object.values(stats.pipeline).reduce((sum, s) => sum + s.count, 0);

    return (
        <div style={{ padding: "32px 40px", maxWidth: 1000 }}>
            <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 600, marginBottom: 24 }}>
                Dashboard
            </h1>

            {/* Stats Cards */}
            <div style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                gap: 16,
                marginBottom: 32,
            }}>
                <StatCard label="Contacts" value={String(stats.totalContacts)} color="#58a6ff" />
                <StatCard label="Upcoming Appointments" value={String(stats.upcomingAppointments)} color="#3fb950" />
                <StatCard label="Revenue This Month" value={`$${stats.revenueThisMonth.toFixed(2)}`} color="#d2a8ff" />
                <StatCard label="Open Invoices" value={String(openInvoices)} color="#f0883e" />
                <StatCard label="Active Deals" value={`${pipelineCount} ($${pipelineTotal.toFixed(0)})`} color="#f778ba" />
            </div>

            {/* Pipeline Overview */}
            {pipelineCount > 0 && (
                <div style={{
                    background: "#161b22",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 20,
                    marginBottom: 24,
                }}>
                    <h2 style={{ color: "#e6edf3", fontSize: 16, marginBottom: 16 }}>Deal Pipeline</h2>
                    <div style={{ display: "flex", gap: 12 }}>
                        {["lead", "qualified", "proposal", "negotiation"].map(stage => {
                            const data = stats.pipeline[stage];
                            if (!data) return null;
                            return (
                                <div key={stage} style={{
                                    flex: 1,
                                    background: "#0d1117",
                                    border: "1px solid #21262d",
                                    borderRadius: 6,
                                    padding: 12,
                                    textAlign: "center",
                                }}>
                                    <div style={{ color: "#8b949e", fontSize: 11, textTransform: "uppercase", marginBottom: 4 }}>
                                        {stage}
                                    </div>
                                    <div style={{ color: "#e6edf3", fontSize: 18, fontWeight: 600 }}>
                                        {data.count}
                                    </div>
                                    <div style={{ color: "#58a6ff", fontSize: 12 }}>
                                        ${data.value.toFixed(0)}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Invoice Breakdown */}
            {Object.keys(stats.invoices).length > 0 && (
                <div style={{
                    background: "#161b22",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 20,
                }}>
                    <h2 style={{ color: "#e6edf3", fontSize: 16, marginBottom: 16 }}>Invoices</h2>
                    <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                        {Object.entries(stats.invoices).map(([status, data]) => (
                            <div key={status} style={{
                                background: "#0d1117",
                                border: "1px solid #21262d",
                                borderRadius: 6,
                                padding: "8px 16px",
                                minWidth: 100,
                            }}>
                                <div style={{ color: statusColor(status), fontSize: 12, textTransform: "uppercase" }}>
                                    {status}
                                </div>
                                <div style={{ color: "#e6edf3", fontSize: 16, fontWeight: 600 }}>
                                    {data.count}
                                </div>
                                <div style={{ color: "#8b949e", fontSize: 12 }}>
                                    ${data.total.toFixed(2)}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Empty state */}
            {stats.totalContacts === 0 && (
                <div style={{
                    background: "#161b22",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 40,
                    textAlign: "center",
                    marginTop: 24,
                }}>
                    <div style={{ color: "#e6edf3", fontSize: 18, marginBottom: 8 }}>Get started with your CRM</div>
                    <div style={{ color: "#8b949e", fontSize: 14 }}>
                        Talk to the Agent to add contacts, schedule appointments, and create invoices.
                        <br />Try: "Add a contact named Maria Garcia, email maria@example.com"
                    </div>
                </div>
            )}
        </div>
    );
}

function StatCard({ label, value, color }: { label: string; value: string; color: string }) {
    return (
        <div style={{
            background: "#161b22",
            border: "1px solid #21262d",
            borderRadius: 8,
            padding: 20,
        }}>
            <div style={{ color: "#8b949e", fontSize: 12, marginBottom: 8, textTransform: "uppercase" }}>
                {label}
            </div>
            <div style={{ color, fontSize: 24, fontWeight: 700 }}>
                {value}
            </div>
        </div>
    );
}

function statusColor(status: string): string {
    switch (status) {
        case "paid": return "#3fb950";
        case "sent": return "#58a6ff";
        case "draft": return "#8b949e";
        case "overdue": return "#f85149";
        case "cancelled": return "#484f58";
        default: return "#8b949e";
    }
}
