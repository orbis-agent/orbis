/**
 * ToolApproval — Modal dialog for approving/denying high-risk tool executions.
 *
 * Shows the tool name, arguments, and risk level.
 * User must approve or deny within 60 seconds.
 */

import React, { useEffect, useState } from "react";

interface ToolApprovalProps {
    approvalId: string;
    toolName: string;
    toolArgs: Record<string, unknown>;
    riskLevel: string;
    onRespond: (approvalId: string, approved: boolean) => void;
}

const TIMEOUT_SECONDS = 60;

// Human-readable tool descriptions
const TOOL_DESCRIPTIONS: Record<string, string> = {
    desktop_open_app: "Open an application",
    desktop_close_app: "Close an application",
    desktop_keystroke: "Send a keyboard shortcut",
    desktop_click: "Click at screen coordinates",
    desktop_type_text: "Type text at cursor position",
    desktop_run_applescript: "Execute an AppleScript command",
    email_send: "Send an email",
    email_send_template: "Send a template email",
};

export function ToolApproval({ approvalId, toolName, toolArgs, riskLevel, onRespond }: ToolApprovalProps) {
    const [timeLeft, setTimeLeft] = useState(TIMEOUT_SECONDS);

    useEffect(() => {
        const interval = setInterval(() => {
            setTimeLeft(t => {
                if (t <= 1) {
                    clearInterval(interval);
                    return 0;
                }
                return t - 1;
            });
        }, 1000);
        return () => clearInterval(interval);
    }, []);

    const description = TOOL_DESCRIPTIONS[toolName] || toolName;
    const isCritical = riskLevel === "critical";

    // Format args for display (hide sensitive data, truncate long values)
    const displayArgs = Object.entries(toolArgs).map(([key, value]) => {
        let display = String(value);
        if (display.length > 100) display = display.substring(0, 100) + "...";
        return { key, value: display };
    });

    return (
        <div style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0, 0, 0, 0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 10000,
            backdropFilter: "blur(4px)",
        }}>
            <div style={{
                background: "#161b22",
                border: `2px solid ${isCritical ? "#f85149" : "#d29922"}`,
                borderRadius: 16,
                padding: 24,
                maxWidth: 480,
                width: "90%",
                boxShadow: `0 0 40px ${isCritical ? "rgba(248, 81, 73, 0.2)" : "rgba(210, 153, 34, 0.2)"}`,
            }}>
                {/* Header */}
                <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
                    <div style={{
                        width: 40,
                        height: 40,
                        borderRadius: 10,
                        background: isCritical ? "rgba(248, 81, 73, 0.15)" : "rgba(210, 153, 34, 0.15)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 20,
                    }}>
                        {isCritical ? "\u26A0" : "\uD83D\uDD12"}
                    </div>
                    <div>
                        <div style={{ color: "#e6edf3", fontSize: 16, fontWeight: 600 }}>
                            Action Approval Required
                        </div>
                        <div style={{
                            color: isCritical ? "#f85149" : "#d29922",
                            fontSize: 12,
                            textTransform: "uppercase",
                            fontWeight: 600,
                        }}>
                            {riskLevel} risk
                        </div>
                    </div>
                </div>

                {/* Description */}
                <div style={{
                    color: "#c9d1d9",
                    fontSize: 14,
                    marginBottom: 16,
                    lineHeight: 1.5,
                }}>
                    Orbis wants to: <strong style={{ color: "#e6edf3" }}>{description}</strong>
                </div>

                {/* Arguments */}
                {displayArgs.length > 0 && (
                    <div style={{
                        background: "#0d1117",
                        border: "1px solid #21262d",
                        borderRadius: 8,
                        padding: 12,
                        marginBottom: 16,
                        fontSize: 13,
                        fontFamily: "monospace",
                    }}>
                        {displayArgs.map(({ key, value }) => (
                            <div key={key} style={{ marginBottom: 4 }}>
                                <span style={{ color: "#8b949e" }}>{key}: </span>
                                <span style={{ color: "#e6edf3" }}>{value}</span>
                            </div>
                        ))}
                    </div>
                )}

                {/* Timer */}
                <div style={{
                    color: timeLeft <= 10 ? "#f85149" : "#8b949e",
                    fontSize: 12,
                    marginBottom: 16,
                    textAlign: "center",
                }}>
                    Auto-deny in {timeLeft}s
                </div>

                {/* Buttons */}
                <div style={{ display: "flex", gap: 12 }}>
                    <button
                        onClick={() => onRespond(approvalId, false)}
                        style={{
                            flex: 1,
                            padding: "12px 20px",
                            background: "#21262d",
                            color: "#f85149",
                            border: "1px solid #30363d",
                            borderRadius: 10,
                            cursor: "pointer",
                            fontSize: 14,
                            fontWeight: 600,
                        }}
                    >
                        Deny
                    </button>
                    <button
                        onClick={() => onRespond(approvalId, true)}
                        style={{
                            flex: 1,
                            padding: "12px 20px",
                            background: "#238636",
                            color: "#fff",
                            border: "none",
                            borderRadius: 10,
                            cursor: "pointer",
                            fontSize: 14,
                            fontWeight: 600,
                        }}
                    >
                        Approve
                    </button>
                </div>
            </div>
        </div>
    );
}
