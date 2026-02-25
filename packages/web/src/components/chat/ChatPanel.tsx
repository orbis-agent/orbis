/**
 * ChatPanel — Main chat area with message list, welcome screen, and input.
 * Full-height layout: header + scrollable messages + fixed input.
 */

import React, { useRef, useEffect, useState, useCallback } from "react";
import type { Message } from "../../hooks/useAgent.js";
import type { OrbState } from "../../hooks/useOrbState.js";
import { MessageBubble } from "./MessageBubble.js";
import { ThinkingIndicator } from "./ThinkingIndicator.js";
import { ChatInput } from "./ChatInput.js";
import { MiniOrb } from "./MiniOrb.js";

interface ChatPanelProps {
    messages: Message[];
    isLoading: boolean;
    onSend: (text: string) => void;
    onToggleSidebar?: () => void;
    sidebarCollapsed?: boolean;
    userName?: string;
    voiceState?: string;
    orbState?: OrbState;
    onVoiceToggle?: () => void;
    isListening?: boolean;
    voiceAvailable?: boolean;
    visionActive?: boolean;
    onVisionToggle?: () => void;
}

const SUGGESTIONS = [
    "What's on your mind today?",
    "Search the web for something",
    "Show me my schedule",
    "Let's brainstorm something",
];

function getGreeting(name?: string): { title: string; subtitle: string } {
    const hour = new Date().getHours();
    const firstName = name?.split(" ")[0] || name;
    const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

    if (firstName) {
        return {
            title: `${greeting}, ${firstName}`,
            subtitle: "What are we working on?",
        };
    }
    return {
        title: `${greeting}`,
        subtitle: "I'm Orbis — your AI agent. What can I do for you?",
    };
}

export function ChatPanel({
    messages,
    isLoading,
    onSend,
    onToggleSidebar,
    sidebarCollapsed,
    userName,
    voiceState,
    orbState,
    onVoiceToggle,
    isListening,
    voiceAvailable,
    visionActive,
    onVisionToggle,
}: ChatPanelProps) {
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const [showScrollBtn, setShowScrollBtn] = useState(false);
    const [userScrolled, setUserScrolled] = useState(false);

    // Auto-scroll to bottom when new messages arrive (unless user scrolled up)
    useEffect(() => {
        if (!userScrolled) {
            messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
        }
    }, [messages, isLoading, userScrolled]);

    const handleScroll = useCallback(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        const scrolledUp = distFromBottom > 100;
        setShowScrollBtn(scrolledUp);
        setUserScrolled(scrolledUp);
    }, []);

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
        setUserScrolled(false);
        setShowScrollBtn(false);
    };

    const isEmpty = messages.length === 0;

    return (
        <div style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            height: "100%",
            background: "#010409",
            minWidth: 0,
        }}>
            {/* Header */}
            <div style={{
                height: 48,
                display: "flex",
                alignItems: "center",
                padding: "0 16px",
                borderBottom: "1px solid #21262d",
                background: "#0d1117",
                flexShrink: 0,
                gap: 12,
            }}>
                {/* Sidebar toggle (when collapsed) */}
                {sidebarCollapsed && onToggleSidebar && (
                    <button
                        onClick={onToggleSidebar}
                        style={{
                            background: "none",
                            border: "none",
                            color: "#8b949e",
                            cursor: "pointer",
                            fontSize: 18,
                            padding: "4px 8px",
                        }}
                    >
                        ☰
                    </button>
                )}
                <MiniOrb size={24} state={(voiceState as any) || "idle"} orbState={orbState} />
                <span style={{ color: "#e6edf3", fontSize: 14, fontWeight: 500 }}>
                    Orbis
                </span>
                <div style={{ flex: 1 }} />
                {onVisionToggle && (
                    <button
                        onClick={onVisionToggle}
                        style={{
                            background: "none",
                            border: "none",
                            color: visionActive ? "#3fb950" : "#484f58",
                            cursor: "pointer",
                            fontSize: 16,
                            padding: "4px 8px",
                            display: "flex",
                            alignItems: "center",
                            gap: 4,
                            transition: "color 0.15s",
                        }}
                        title={visionActive ? "Camera active — click to disable" : "Enable camera"}
                    >
                        {visionActive && (
                            <span style={{
                                width: 6,
                                height: 6,
                                borderRadius: "50%",
                                background: "#3fb950",
                                display: "inline-block",
                            }} />
                        )}
                        <span style={{ fontSize: 15 }}>
                            {visionActive ? "📷" : "📷"}
                        </span>
                    </button>
                )}
            </div>

            {/* Messages area */}
            <div
                ref={scrollContainerRef}
                onScroll={handleScroll}
                style={{
                    flex: 1,
                    overflowY: "auto",
                    position: "relative",
                }}
            >
                {isEmpty ? (
                    /* Welcome screen */
                    (() => {
                        const greet = getGreeting(userName);
                        return (
                    <div style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        height: "100%",
                        padding: 24,
                        gap: 24,
                    }}>
                        <MiniOrb size={120} state="idle" orbState={orbState} />
                        <h2 style={{
                            color: "#e6edf3",
                            fontSize: 24,
                            fontWeight: 500,
                            margin: 0,
                        }}>
                            {greet.title}
                        </h2>
                        <p style={{
                            color: "#8b949e",
                            fontSize: 14,
                            margin: 0,
                            maxWidth: 400,
                            textAlign: "center",
                            lineHeight: 1.5,
                        }}>
                            {greet.subtitle}
                        </p>
                        <div style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: 8,
                            justifyContent: "center",
                            maxWidth: 500,
                        }}>
                            {SUGGESTIONS.map(s => (
                                <button
                                    key={s}
                                    onClick={() => onSend(s)}
                                    style={{
                                        padding: "8px 14px",
                                        background: "#161b22",
                                        border: "1px solid #30363d",
                                        borderRadius: 20,
                                        color: "#c9d1d9",
                                        fontSize: 13,
                                        cursor: "pointer",
                                        transition: "background 0.15s, border-color 0.15s",
                                    }}
                                    onMouseEnter={e => {
                                        e.currentTarget.style.background = "#21262d";
                                        e.currentTarget.style.borderColor = "#00e5cc";
                                    }}
                                    onMouseLeave={e => {
                                        e.currentTarget.style.background = "#161b22";
                                        e.currentTarget.style.borderColor = "#30363d";
                                    }}
                                >
                                    {s}
                                </button>
                            ))}
                        </div>
                    </div>
                        );
                    })()
                ) : (
                    /* Message list */
                    <div style={{ padding: "16px 0" }}>
                        {messages.map((msg, i) => (
                            <MessageBubble
                                key={i}
                                role={msg.role}
                                content={msg.content}
                                timestamp={msg.timestamp}
                                toolEvents={msg.toolEvents}
                                userName={userName}
                                isStreaming={msg.isStreaming}
                            />
                        ))}
                        {isLoading && !messages.some(m => m.isStreaming) && <ThinkingIndicator />}
                        <div ref={messagesEndRef} />
                    </div>
                )}

                {/* Scroll to bottom button */}
                {showScrollBtn && (
                    <button
                        onClick={scrollToBottom}
                        style={{
                            position: "sticky",
                            bottom: 16,
                            left: "50%",
                            transform: "translateX(-50%)",
                            display: "block",
                            margin: "0 auto",
                            padding: "8px 16px",
                            background: "#21262d",
                            border: "1px solid #30363d",
                            borderRadius: 20,
                            color: "#c9d1d9",
                            fontSize: 12,
                            cursor: "pointer",
                            zIndex: 10,
                        }}
                    >
                        ↓ Scroll to bottom
                    </button>
                )}
            </div>

            {/* Input */}
            <ChatInput
                onSend={onSend}
                isLoading={isLoading}
                onVoiceToggle={onVoiceToggle}
                isListening={isListening}
                voiceAvailable={voiceAvailable}
                voiceState={voiceState}
            />
        </div>
    );
}
