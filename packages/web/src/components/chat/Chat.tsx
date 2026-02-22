/**
 * Chat component — Text-based fallback interface.
 *
 * Simple, clean chat UI for when voice isn't appropriate.
 */

import React, { useState, useRef, useEffect } from "react";

interface Message {
    role: "user" | "assistant";
    content: string;
    timestamp: Date;
}

interface ChatProps {
    messages: Message[];
    onSend: (text: string) => void;
    isLoading: boolean;
}

export function Chat({ messages, onSend, isLoading }: ChatProps) {
    const [input, setInput] = useState("");
    const messagesEndRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!input.trim() || isLoading) return;
        onSend(input.trim());
        setInput("");
    };

    return (
        <div style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxHeight: 300,
        }}>
            {/* Messages */}
            <div style={{
                flex: 1,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 8,
                padding: 12,
                background: "rgba(13, 17, 23, 0.8)",
                borderRadius: 12,
                border: "1px solid #21262d",
                maxHeight: 200,
            }}>
                {messages.map((msg, i) => (
                    <div
                        key={i}
                        style={{
                            alignSelf: msg.role === "user" ? "flex-end" : "flex-start",
                            background: msg.role === "user" ? "#1f6feb" : "#21262d",
                            color: "#e6edf3",
                            padding: "8px 12px",
                            borderRadius: 12,
                            maxWidth: "80%",
                            fontSize: 14,
                            lineHeight: 1.4,
                        }}
                    >
                        {msg.content}
                    </div>
                ))}
                {isLoading && (
                    <div style={{
                        alignSelf: "flex-start",
                        color: "#8b949e",
                        fontSize: 14,
                        padding: "8px 12px",
                    }}>
                        Thinking...
                    </div>
                )}
                <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <form onSubmit={handleSubmit} style={{ display: "flex", gap: 8 }}>
                <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Type a message..."
                    disabled={isLoading}
                    style={{
                        flex: 1,
                        padding: "10px 16px",
                        background: "#0d1117",
                        border: "1px solid #30363d",
                        borderRadius: 12,
                        color: "#e6edf3",
                        fontSize: 14,
                        outline: "none",
                    }}
                />
                <button
                    type="submit"
                    disabled={!input.trim() || isLoading}
                    style={{
                        padding: "10px 20px",
                        background: input.trim() ? "#1f6feb" : "#21262d",
                        color: input.trim() ? "#fff" : "#484f58",
                        border: "none",
                        borderRadius: 12,
                        cursor: input.trim() ? "pointer" : "default",
                        fontSize: 14,
                    }}
                >
                    Send
                </button>
            </form>
        </div>
    );
}
