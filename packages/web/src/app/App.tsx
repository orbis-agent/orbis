import React, { useState } from "react";
import { Orb } from "../components/orb/Orb.js";
import { Chat } from "../components/chat/Chat.js";
import { useVoice } from "../hooks/useVoice.js";
import { useAgent } from "../hooks/useAgent.js";

export function App() {
    const [mode, setMode] = useState<"voice" | "text">("voice");
    const agent = useAgent();
    const voice = useVoice(agent.sessionId);

    return (
        <div style={{
            width: "100vw",
            height: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            background: "radial-gradient(ellipse at center, #0d1117 0%, #010409 100%)",
            position: "relative",
        }}>
            {/* The Orb — always visible */}
            <div style={{ width: "100%", height: "60%", position: "relative" }}>
                <Orb
                    state={voice.state}
                    isListening={voice.isListening}
                    isSpeaking={voice.isSpeaking}
                    onClick={() => voice.isListening ? voice.stop() : voice.start()}
                />
            </div>

            {/* Status */}
            <div style={{
                padding: "12px 24px",
                color: "#8b949e",
                fontSize: "14px",
                textAlign: "center",
            }}>
                {voice.state === "idle" && "Click the orb to start talking"}
                {voice.state === "listening" && "Listening..."}
                {voice.state === "processing" && "Thinking..."}
                {voice.state === "speaking" && "Speaking..."}
                {voice.transcript && (
                    <div style={{ marginTop: 8, color: "#c9d1d9", fontStyle: "italic" }}>
                        &quot;{voice.transcript}&quot;
                    </div>
                )}
            </div>

            {/* Mode toggle */}
            <div style={{
                position: "absolute",
                bottom: 24,
                display: "flex",
                gap: 12,
            }}>
                <button
                    onClick={() => setMode("voice")}
                    style={{
                        padding: "8px 16px",
                        background: mode === "voice" ? "#58a6ff" : "#21262d",
                        color: mode === "voice" ? "#0d1117" : "#8b949e",
                        border: "1px solid #30363d",
                        borderRadius: 8,
                        cursor: "pointer",
                        fontSize: 14,
                    }}
                >
                    Voice
                </button>
                <button
                    onClick={() => setMode("text")}
                    style={{
                        padding: "8px 16px",
                        background: mode === "text" ? "#58a6ff" : "#21262d",
                        color: mode === "text" ? "#0d1117" : "#8b949e",
                        border: "1px solid #30363d",
                        borderRadius: 8,
                        cursor: "pointer",
                        fontSize: 14,
                    }}
                >
                    Text
                </button>
            </div>

            {/* Chat panel (text mode) */}
            {mode === "text" && (
                <div style={{
                    position: "absolute",
                    bottom: 72,
                    left: "50%",
                    transform: "translateX(-50%)",
                    width: "90%",
                    maxWidth: 600,
                }}>
                    <Chat
                        messages={agent.messages}
                        onSend={agent.sendMessage}
                        isLoading={agent.isLoading}
                    />
                </div>
            )}
        </div>
    );
}
