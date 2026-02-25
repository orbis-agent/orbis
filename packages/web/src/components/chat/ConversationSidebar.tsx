/**
 * ConversationSidebar — Tabbed sidebar with Chat sessions and Knowledge Base.
 */

import React, { useState } from "react";
import type { SessionSummary } from "../../hooks/useSessions.js";
import type { KBDocument } from "../../hooks/useKnowledgeBase.js";
import type { OrbState } from "../../hooks/useOrbState.js";
import { MiniOrb } from "./MiniOrb.js";
import { KnowledgePanel } from "./KnowledgePanel.js";

type SidebarTab = "chats" | "knowledge";

interface ConversationSidebarProps {
    sessions: SessionSummary[];
    activeSessionId: string | null;
    onSelectSession: (id: string) => void;
    onNewChat: () => void;
    isCollapsed: boolean;
    voiceState?: string;
    orbState?: OrbState;
    // Knowledge Base props
    kbDocuments: KBDocument[];
    kbIsLoading: boolean;
    kbIsUploading: boolean;
    kbError: string | null;
    onKbUpload: (file: File) => Promise<void>;
    onKbDelete: (docId: string) => Promise<void>;
}

function groupByDate(sessions: SessionSummary[]): Record<string, SessionSummary[]> {
    const groups: Record<string, SessionSummary[]> = {};
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today.getTime() - 86400000);
    const weekAgo = new Date(today.getTime() - 7 * 86400000);

    for (const s of sessions) {
        const d = new Date(s.updatedAt);
        let group: string;
        if (d >= today) group = "Today";
        else if (d >= yesterday) group = "Yesterday";
        else if (d >= weekAgo) group = "Previous 7 days";
        else group = "Older";

        if (!groups[group]) groups[group] = [];
        groups[group].push(s);
    }
    return groups;
}

export function ConversationSidebar({
    sessions,
    activeSessionId,
    onSelectSession,
    onNewChat,
    isCollapsed,
    voiceState,
    orbState,
    kbDocuments,
    kbIsLoading,
    kbIsUploading,
    kbError,
    onKbUpload,
    onKbDelete,
}: ConversationSidebarProps) {
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<SidebarTab>("chats");
    const grouped = groupByDate(sessions);
    const groupOrder = ["Today", "Yesterday", "Previous 7 days", "Older"];

    if (isCollapsed) return null;

    return (
        <div style={{
            width: 260,
            height: "100%",
            background: "#0d1117",
            borderRight: "1px solid #21262d",
            display: "flex",
            flexDirection: "column",
            flexShrink: 0,
        }}>
            {/* Tab switcher */}
            <div style={{
                display: "flex",
                borderBottom: "1px solid #21262d",
                flexShrink: 0,
            }}>
                {(["chats", "knowledge"] as SidebarTab[]).map(tab => {
                    const isActive = activeTab === tab;
                    return (
                        <button
                            key={tab}
                            onClick={() => setActiveTab(tab)}
                            style={{
                                flex: 1,
                                padding: "10px 0",
                                background: "none",
                                border: "none",
                                borderBottom: isActive ? "2px solid #00e5cc" : "2px solid transparent",
                                color: isActive ? "#e6edf3" : "#8b949e",
                                fontSize: 13,
                                fontWeight: isActive ? 500 : 400,
                                cursor: "pointer",
                                transition: "color 0.15s, border-color 0.15s",
                            }}
                        >
                            {tab === "chats" ? "Chats" : "Knowledge"}
                        </button>
                    );
                })}
            </div>

            {/* Tab content */}
            {activeTab === "chats" ? (
                <>
                    {/* New Chat button */}
                    <div style={{ padding: "12px 12px 8px" }}>
                        <button
                            onClick={onNewChat}
                            style={{
                                width: "100%",
                                padding: "10px 12px",
                                background: "#161b22",
                                border: "1px solid #30363d",
                                borderRadius: 8,
                                color: "#e6edf3",
                                fontSize: 14,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                transition: "background 0.15s",
                            }}
                            onMouseEnter={e => (e.currentTarget.style.background = "#21262d")}
                            onMouseLeave={e => (e.currentTarget.style.background = "#161b22")}
                        >
                            <span style={{ fontSize: 16 }}>+</span>
                            New chat
                        </button>
                    </div>

                    {/* Session list */}
                    <div style={{
                        flex: 1,
                        overflowY: "auto",
                        padding: "4px 8px",
                    }}>
                        {groupOrder.map(group => {
                            const items = grouped[group];
                            if (!items || items.length === 0) return null;
                            return (
                                <div key={group}>
                                    <div style={{
                                        fontSize: 11,
                                        fontWeight: 600,
                                        color: "#484f58",
                                        padding: "12px 8px 4px",
                                        textTransform: "uppercase",
                                        letterSpacing: 0.5,
                                    }}>
                                        {group}
                                    </div>
                                    {items.map(s => {
                                        const isActive = s.id === activeSessionId;
                                        const isHovered = s.id === hoveredId;
                                        return (
                                            <button
                                                key={s.id}
                                                onClick={() => onSelectSession(s.id)}
                                                onMouseEnter={() => setHoveredId(s.id)}
                                                onMouseLeave={() => setHoveredId(null)}
                                                style={{
                                                    width: "100%",
                                                    padding: "8px 10px",
                                                    background: isActive ? "#161b22" : isHovered ? "rgba(22, 27, 34, 0.5)" : "transparent",
                                                    border: "none",
                                                    borderRadius: 6,
                                                    color: isActive ? "#e6edf3" : "#8b949e",
                                                    fontSize: 13,
                                                    cursor: "pointer",
                                                    textAlign: "left",
                                                    overflow: "hidden",
                                                    textOverflow: "ellipsis",
                                                    whiteSpace: "nowrap",
                                                    display: "block",
                                                    transition: "background 0.1s",
                                                    borderLeft: isActive ? "2px solid #00e5cc" : "2px solid transparent",
                                                }}
                                            >
                                                {s.title}
                                            </button>
                                        );
                                    })}
                                </div>
                            );
                        })}

                        {sessions.length === 0 && (
                            <div style={{
                                padding: "24px 8px",
                                textAlign: "center",
                                color: "#484f58",
                                fontSize: 13,
                            }}>
                                No conversations yet
                            </div>
                        )}
                    </div>

                    {/* Bottom: MiniOrb */}
                    <div style={{
                        padding: "12px 16px",
                        borderTop: "1px solid #21262d",
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                    }}>
                        <MiniOrb size={24} state={(voiceState as any) || "idle"} orbState={orbState} />
                        <span style={{ fontSize: 12, color: "#484f58" }}>Orbis Agent</span>
                    </div>
                </>
            ) : (
                <KnowledgePanel
                    documents={kbDocuments}
                    isLoading={kbIsLoading}
                    isUploading={kbIsUploading}
                    error={kbError}
                    onUpload={onKbUpload}
                    onDelete={onKbDelete}
                />
            )}
        </div>
    );
}
