/**
 * ChatInput — Auto-growing textarea with send and voice buttons.
 * Enter sends, Shift+Enter inserts newline.
 */

import React, { useState, useRef, useEffect, useCallback } from "react";

interface ChatInputProps {
    onSend: (text: string) => void;
    isLoading: boolean;
    onVoiceToggle?: () => void;
    isListening?: boolean;
    voiceAvailable?: boolean;
    voiceState?: string;
}

export function ChatInput({ onSend, isLoading, onVoiceToggle, isListening, voiceAvailable, voiceState }: ChatInputProps) {
    const [input, setInput] = useState("");
    const [focused, setFocused] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    // Auto-grow textarea
    useEffect(() => {
        const el = textareaRef.current;
        if (el) {
            el.style.height = "auto";
            el.style.height = Math.min(el.scrollHeight, 200) + "px";
        }
    }, [input]);

    const handleSend = useCallback(() => {
        const text = input.trim();
        if (!text || isLoading) return;
        onSend(text);
        setInput("");
        // Reset height
        if (textareaRef.current) {
            textareaRef.current.style.height = "auto";
        }
    }, [input, isLoading, onSend]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    return (
        <div style={{
            padding: "16px 24px 24px",
            background: "#010409",
            borderTop: "1px solid #21262d",
        }}>
            <div style={{
                maxWidth: 720,
                margin: "0 auto",
                display: "flex",
                alignItems: "flex-end",
                gap: 8,
                background: "#0d1117",
                border: `1px solid ${focused ? "#58a6ff" : "#30363d"}`,
                borderRadius: 12,
                padding: "8px 12px",
                transition: "border-color 0.15s",
            }}>
                {/* Textarea */}
                <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    placeholder="Message Orbis..."
                    disabled={isLoading}
                    rows={1}
                    style={{
                        flex: 1,
                        background: "transparent",
                        border: "none",
                        outline: "none",
                        color: "#e6edf3",
                        fontSize: 14,
                        lineHeight: 1.5,
                        resize: "none",
                        fontFamily: "inherit",
                        maxHeight: 200,
                        padding: "4px 0",
                    }}
                />

                {/* Voice button */}
                {voiceAvailable && onVoiceToggle && (() => {
                    const active = isListening; // true when voice mode is on (any state except idle)
                    const stateLabel = voiceState === "listening" ? "Listening..." :
                                       voiceState === "processing" ? "Thinking..." :
                                       voiceState === "speaking" ? "Speaking..." : "Voice";
                    const bgColor = voiceState === "listening" ? "#f85149" :
                                    voiceState === "speaking" ? "#58a6ff" :
                                    voiceState === "processing" ? "#d29922" :
                                    "#21262d";
                    return (
                        <button
                            onClick={onVoiceToggle}
                            style={{
                                height: 36,
                                borderRadius: 18,
                                border: "none",
                                background: bgColor,
                                color: active ? "#fff" : "#8b949e",
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 6,
                                fontSize: 13,
                                fontWeight: 500,
                                flexShrink: 0,
                                padding: active ? "0 14px" : "0 10px",
                                transition: "all 0.15s",
                            }}
                            title={active ? "Stop voice mode" : "Start voice mode (continuous)"}
                        >
                            <span style={{ fontSize: 15 }}>{active ? "■" : "🎤"}</span>
                            {active && <span>{stateLabel}</span>}
                        </button>
                    );
                })()}

                {/* Send button */}
                <button
                    onClick={handleSend}
                    disabled={!input.trim() || isLoading}
                    style={{
                        width: 36,
                        height: 36,
                        borderRadius: "50%",
                        border: "none",
                        background: input.trim() && !isLoading ? "#58a6ff" : "#21262d",
                        color: input.trim() && !isLoading ? "#010409" : "#484f58",
                        cursor: input.trim() && !isLoading ? "pointer" : "default",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 18,
                        flexShrink: 0,
                        transition: "background 0.15s",
                    }}
                >
                    ↑
                </button>
            </div>

            {/* Hint text */}
            <div style={{
                maxWidth: 720,
                margin: "6px auto 0",
                fontSize: 11,
                color: "#484f58",
                textAlign: "center",
            }}>
                Enter to send · Shift+Enter for new line
            </div>
        </div>
    );
}
