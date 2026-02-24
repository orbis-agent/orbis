import React, { useState, Suspense, lazy } from "react";
import { Orb } from "../components/orb/Orb.js";
import { Chat } from "../components/chat/Chat.js";
import { ToolApproval } from "../components/chat/ToolApproval.js";
import { useVoice } from "../hooks/useVoice.js";
import { useAgent } from "../hooks/useAgent.js";
import { useAuth } from "../auth/AuthContext.js";
import { Sidebar, type View } from "../components/ui/Sidebar.js";
const DashboardPage = lazy(() => import("../pages/DashboardPage.js").then(m => ({ default: m.DashboardPage })));
const ContactsPage = lazy(() => import("../pages/ContactsPage.js").then(m => ({ default: m.ContactsPage })));
const CalendarPage = lazy(() => import("../pages/CalendarPage.js").then(m => ({ default: m.CalendarPage })));
const InvoicesPage = lazy(() => import("../pages/InvoicesPage.js").then(m => ({ default: m.InvoicesPage })));
const DealsPage = lazy(() => import("../pages/DealsPage.js").then(m => ({ default: m.DealsPage })));

export function App() {
    const [view, setView] = useState<View>("agent");
    const [mode, setMode] = useState<"voice" | "text">("text");
    const { user, logout } = useAuth();
    const agent = useAgent();
    const voice = useVoice(agent.sessionId);

    return (
        <div style={{
            width: "100vw",
            height: "100vh",
            display: "flex",
            background: "#010409",
        }}>
            {/* Sidebar */}
            <Sidebar
                currentView={view}
                onNavigate={setView}
                userName={user?.name || user?.email}
                onLogout={logout}
            />

            {/* Content Area */}
            <div style={{
                flex: 1,
                overflow: "auto",
                background: view === "agent"
                    ? "radial-gradient(ellipse at center, #0d1117 0%, #010409 100%)"
                    : "#0d1117",
            }}>
                {view === "agent" && (
                    <AgentView
                        mode={mode}
                        setMode={setMode}
                        agent={agent}
                        voice={voice}
                    />
                )}
                <Suspense fallback={<div style={{ padding: 40, color: "#8b949e" }}>Loading...</div>}>
                    {view === "dashboard" && <DashboardPage />}
                    {view === "contacts" && <ContactsPage />}
                    {view === "calendar" && <CalendarPage />}
                    {view === "invoices" && <InvoicesPage />}
                    {view === "deals" && <DealsPage />}
                </Suspense>
            </div>
        </div>
    );
}

/** The original Agent view (Orb + Chat) */
function AgentView({
    mode,
    setMode,
    agent,
    voice,
}: {
    mode: "voice" | "text";
    setMode: (m: "voice" | "text") => void;
    agent: ReturnType<typeof useAgent>;
    voice: ReturnType<typeof useVoice>;
}) {
    return (
        <div style={{
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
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
                {voice.state === "idle" && (voice.isAvailable ? "Click the orb to start talking" : "Voice server offline — use text mode")}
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
                    onClick={() => voice.isAvailable && setMode("voice")}
                    style={{
                        padding: "8px 16px",
                        background: mode === "voice" ? "#58a6ff" : "#21262d",
                        color: mode === "voice" ? "#0d1117" : "#8b949e",
                        border: "1px solid #30363d",
                        borderRadius: 8,
                        cursor: voice.isAvailable ? "pointer" : "not-allowed",
                        fontSize: 14,
                        opacity: voice.isAvailable ? 1 : 0.4,
                    }}
                    title={voice.isAvailable ? undefined : "Voice server not running"}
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

            {/* Tool Approval Dialog */}
            {agent.pendingApproval && (
                <ToolApproval
                    approvalId={agent.pendingApproval.approvalId}
                    toolName={agent.pendingApproval.toolName}
                    toolArgs={agent.pendingApproval.toolArgs}
                    riskLevel={agent.pendingApproval.riskLevel}
                    onRespond={agent.respondToApproval}
                />
            )}
        </div>
    );
}
