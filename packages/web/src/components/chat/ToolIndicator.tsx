/**
 * ToolIndicator — Collapsible section showing tools used during a response.
 */

import React, { useState } from "react";

export interface ToolEvent {
    type: "started" | "completed";
    toolName: string;
    timestamp: Date;
    duration?: number;
    result?: { success: boolean };
}

interface ToolIndicatorProps {
    events: ToolEvent[];
}

export function ToolIndicator({ events }: ToolIndicatorProps) {
    const [expanded, setExpanded] = useState(false);

    const completed = events.filter(e => e.type === "completed");
    const inProgress = events.filter(e => e.type === "started" && !completed.some(c => c.toolName === e.toolName));

    if (events.length === 0) return null;

    const totalTools = new Set(events.map(e => e.toolName)).size;
    const label = inProgress.length > 0
        ? `Using ${inProgress[0].toolName}...`
        : `Used ${totalTools} tool${totalTools !== 1 ? "s" : ""}`;

    return (
        <div style={{ margin: "4px 0 8px" }}>
            <button
                onClick={() => setExpanded(!expanded)}
                style={{
                    background: "none",
                    border: "none",
                    color: "#8b949e",
                    cursor: "pointer",
                    fontSize: 12,
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "2px 0",
                }}
            >
                <span style={{
                    display: "inline-block",
                    transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
                    transition: "transform 0.15s",
                    fontSize: 10,
                }}>
                    ▶
                </span>
                {label}
            </button>
            {expanded && (
                <div style={{
                    marginTop: 4,
                    paddingLeft: 16,
                    borderLeft: "1px solid #21262d",
                    fontSize: 12,
                    color: "#8b949e",
                }}>
                    {[...new Set(events.map(e => e.toolName))].map(name => {
                        const comp = completed.find(c => c.toolName === name);
                        const isRunning = inProgress.some(s => s.toolName === name);
                        return (
                            <div key={name} style={{ padding: "2px 0", display: "flex", alignItems: "center", gap: 6 }}>
                                <span style={{ color: isRunning ? "#d29922" : comp?.result?.success !== false ? "#3fb950" : "#f85149" }}>
                                    {isRunning ? "◌" : comp?.result?.success !== false ? "✓" : "✗"}
                                </span>
                                <span>{name}</span>
                                {comp?.duration && (
                                    <span style={{ color: "#484f58" }}>
                                        ({(comp.duration / 1000).toFixed(1)}s)
                                    </span>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
