/**
 * MessageBubble — Single message display with avatar + content.
 * Claude-style: full-width column layout, not chat bubbles.
 */

import React from "react";
import { MarkdownRenderer } from "./MarkdownRenderer.js";
import { ToolIndicator, type ToolEvent } from "./ToolIndicator.js";

interface MessageBubbleProps {
    role: "user" | "assistant";
    content: string;
    timestamp: Date;
    toolEvents?: ToolEvent[];
    userName?: string;
    isStreaming?: boolean;
}

export function MessageBubble({ role, content, toolEvents, userName, isStreaming }: MessageBubbleProps) {
    const isUser = role === "user";

    // Strip <thinking>...</thinking> tags from assistant messages
    const displayContent = isUser
        ? content
        : content.replace(/<thinking>[\s\S]*?<\/thinking>/g, "").trim();

    if (!displayContent && (!toolEvents || toolEvents.length === 0)) return null;

    return (
        <div style={{
            display: "flex",
            gap: 12,
            padding: "20px 24px",
            maxWidth: 720,
            margin: "0 auto",
            width: "100%",
            boxSizing: "border-box",
            background: isUser ? "#0d1117" : "transparent",
            borderBottom: "1px solid rgba(33, 38, 45, 0.5)",
        }}>
            {/* Avatar */}
            <div style={{
                width: 28,
                height: 28,
                borderRadius: "50%",
                background: isUser
                    ? "#1f6feb"
                    : "linear-gradient(135deg, #58a6ff, #7c3aed)",
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 13,
                fontWeight: 600,
                color: "#fff",
                marginTop: 2,
            }}>
                {isUser ? (userName ? userName[0].toUpperCase() : "U") : "O"}
            </div>

            {/* Content */}
            <div style={{ flex: 1, minWidth: 0 }}>
                {/* Role label */}
                <div style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: isUser ? "#e6edf3" : "#c9d1d9",
                    marginBottom: 4,
                }}>
                    {isUser ? (userName || "You") : "Orbis"}
                </div>

                {/* Tool usage (assistant only) */}
                {!isUser && toolEvents && toolEvents.length > 0 && (
                    <ToolIndicator events={toolEvents} />
                )}

                {/* Message content */}
                {isUser ? (
                    <div style={{
                        fontSize: 14,
                        lineHeight: 1.6,
                        color: "#e6edf3",
                        whiteSpace: "pre-wrap",
                    }}>
                        {displayContent}
                    </div>
                ) : (
                    <>
                        <MarkdownRenderer content={displayContent} />
                        {isStreaming && (
                            <span
                                style={{
                                    display: "inline-block",
                                    width: 8,
                                    height: 16,
                                    background: "#58a6ff",
                                    borderRadius: 1,
                                    marginLeft: 2,
                                    verticalAlign: "text-bottom",
                                    animation: "orbis-cursor-blink 600ms steps(2) infinite",
                                }}
                            />
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
