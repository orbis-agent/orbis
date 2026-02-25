/**
 * Sidebar — Navigation for the Orbis dashboard.
 *
 * Views: Agent, Dashboard, Contacts, Calendar, Invoices, Deals
 */

import React from "react";

export type View = "agent" | "dashboard" | "contacts" | "calendar" | "invoices" | "deals" | "genome" | "ledger" | "admin" | "settings" | "help";

interface SidebarProps {
    currentView: View;
    onNavigate: (view: View) => void;
    userName?: string;
    onLogout: () => void;
}

const NAV_ITEMS: { view: View; label: string; icon: string }[] = [
    { view: "agent", label: "Agent", icon: "\u25CF" },          // ●
    { view: "dashboard", label: "Dashboard", icon: "\u25A0" },  // ■
    { view: "contacts", label: "Contacts", icon: "\u263A" },    // ☺
    { view: "calendar", label: "Calendar", icon: "\u2637" },    // ☷
    { view: "invoices", label: "Invoices", icon: "\u2263" },    // ≣
    { view: "deals", label: "Deals", icon: "\u2605" },          // ★
    { view: "genome", label: "Genome", icon: "\u2622" },        // ☢ (DNA-like)
    { view: "ledger", label: "Ledger", icon: "\u26D3" },        // ⛓ (chain)
    { view: "admin", label: "Admin", icon: "\u25B8" },          // ▸ (terminal cursor)
    { view: "settings", label: "Ajustes", icon: "\u2699" },    // ⚙
    { view: "help", label: "Help", icon: "?" },
];

export function Sidebar({ currentView, onNavigate, userName, onLogout }: SidebarProps) {
    return (
        <div style={{
            width: 220,
            height: "100vh",
            background: "#0d1117",
            borderRight: "1px solid #21262d",
            display: "flex",
            flexDirection: "column",
            padding: "16px 0",
            flexShrink: 0,
        }}>
            {/* Logo */}
            <div style={{
                padding: "8px 20px 20px",
                borderBottom: "1px solid #21262d",
                marginBottom: 8,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
            }}>
                <img
                    src="/logo.jpg"
                    alt="Orbis"
                    style={{ width: 80, height: 80, borderRadius: 16 }}
                />
                <div style={{ textAlign: "center" }}>
                    <div style={{
                        fontSize: 20,
                        fontWeight: 700,
                        color: "#e6edf3",
                        letterSpacing: 2,
                    }}>
                        Orbis
                    </div>
                    <div style={{
                        fontSize: 10,
                        color: "#484f58",
                        marginTop: 2,
                    }}>
                        AI Agent
                    </div>
                </div>
            </div>

            {/* Navigation */}
            <nav style={{ flex: 1, padding: "8px 0" }}>
                {NAV_ITEMS.map(item => (
                    <button
                        key={item.view}
                        onClick={() => onNavigate(item.view)}
                        style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            width: "100%",
                            padding: "10px 20px",
                            background: currentView === item.view ? "#161b22" : "transparent",
                            color: currentView === item.view ? "#00e5cc" : "#8b949e",
                            border: "none",
                            borderLeft: currentView === item.view ? "2px solid #00e5cc" : "2px solid transparent",
                            cursor: "pointer",
                            fontSize: 14,
                            textAlign: "left",
                            transition: "all 0.15s",
                        }}
                    >
                        <span style={{ fontSize: 16, width: 20, textAlign: "center" }}>{item.icon}</span>
                        {item.label}
                    </button>
                ))}
            </nav>

            {/* User section */}
            <div style={{
                padding: "12px 20px",
                borderTop: "1px solid #21262d",
            }}>
                <div style={{
                    fontSize: 12,
                    color: "#8b949e",
                    marginBottom: 8,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                }}>
                    {userName || "User"}
                </div>
                <button
                    onClick={onLogout}
                    style={{
                        padding: "6px 12px",
                        background: "transparent",
                        color: "#8b949e",
                        border: "1px solid #30363d",
                        borderRadius: 6,
                        cursor: "pointer",
                        fontSize: 12,
                        width: "100%",
                    }}
                >
                    Sign out
                </button>
            </div>
        </div>
    );
}
