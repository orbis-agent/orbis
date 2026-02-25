import React, { useState, useEffect, Suspense, lazy } from "react";
import { ChatLayout } from "../components/chat/ChatLayout.js";
import { ToolApproval } from "../components/chat/ToolApproval.js";
import { NotificationToast } from "../components/ui/NotificationToast.js";
import { useVoice, type VoicePrefs } from "../hooks/useVoice.js";
import { useAgent } from "../hooks/useAgent.js";
import { useVision, type VisionPrefs } from "../hooks/useVision.js";
import { useOrbState } from "../hooks/useOrbState.js";
import { useAuth } from "../auth/AuthContext.js";
import { Sidebar, type View } from "../components/ui/Sidebar.js";
import { apiFetch } from "../auth/api.js";
const DashboardPage = lazy(() => import("../pages/DashboardPage.js").then(m => ({ default: m.DashboardPage })));
const ContactsPage = lazy(() => import("../pages/ContactsPage.js").then(m => ({ default: m.ContactsPage })));
const CalendarPage = lazy(() => import("../pages/CalendarPage.js").then(m => ({ default: m.CalendarPage })));
const InvoicesPage = lazy(() => import("../pages/InvoicesPage.js").then(m => ({ default: m.InvoicesPage })));
const DealsPage = lazy(() => import("../pages/DealsPage.js").then(m => ({ default: m.DealsPage })));
const SettingsPage = lazy(() => import("../pages/SettingsPage.js").then(m => ({ default: m.SettingsPage })));
const HelpPage = lazy(() => import("../pages/HelpPage.js").then(m => ({ default: m.HelpPage })));
const GenomePage = lazy(() => import("../pages/GenomePage.js").then(m => ({ default: m.GenomePage })));
const LedgerPage = lazy(() => import("../pages/LedgerPage.js").then(m => ({ default: m.LedgerPage })));
const AdminPage = lazy(() => import("../pages/AdminPage.js").then(m => ({ default: m.AdminPage })));

export function App() {
    const [view, setView] = useState<View>("agent");
    const { user, logout } = useAuth();
    const agent = useAgent();

    // Load user voice & vision preferences from the API
    const [voicePrefs, setVoicePrefs] = useState<VoicePrefs | undefined>();
    const [visionPrefs, setVisionPrefs] = useState<VisionPrefs | undefined>();

    useEffect(() => {
        apiFetch<VoicePrefs>("/api/preferences/voice").then(setVoicePrefs).catch(() => {});
        apiFetch<VisionPrefs>("/api/preferences/vision").then(setVisionPrefs).catch(() => {});
    }, []);

    const voice = useVoice(agent.sessionId, agent.sendMessage, agent.messages, voicePrefs);
    const vision = useVision(agent.sessionId, agent.sendVisionFrame, visionPrefs);
    const orbState = useOrbState(voice.state, agent.isLoading, agent.orbSignals);

    return (
        <div style={{
            width: "100vw",
            height: "100vh",
            display: "flex",
            background: "#010409",
        }}>
            {/* Push Notifications — always visible regardless of view */}
            <NotificationToast
                notifications={agent.notifications}
                onDismiss={agent.dismissNotification}
            />

            {/* Tool Approval Dialog — global overlay, visible from ANY view */}
            {agent.pendingApproval && (
                <ToolApproval
                    approvalId={agent.pendingApproval.approvalId}
                    toolName={agent.pendingApproval.toolName}
                    toolArgs={agent.pendingApproval.toolArgs}
                    riskLevel={agent.pendingApproval.riskLevel}
                    onRespond={agent.respondToApproval}
                    error={agent.approvalError}
                />
            )}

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
                overflow: view === "agent" ? "hidden" : "auto",
                background: view === "agent" ? "#010409" : "#0d1117",
            }}>
                {view === "agent" && (
                    <AgentView
                        agent={agent}
                        voice={voice}
                        vision={vision}
                        orbState={orbState}
                        userName={user?.name || user?.email}
                    />
                )}
                <Suspense fallback={<div style={{ padding: 40, color: "#8b949e" }}>Loading...</div>}>
                    {view === "dashboard" && <DashboardPage />}
                    {view === "contacts" && <ContactsPage />}
                    {view === "calendar" && <CalendarPage />}
                    {view === "invoices" && <InvoicesPage />}
                    {view === "deals" && <DealsPage />}
                    {view === "genome" && <GenomePage />}
                    {view === "ledger" && <LedgerPage />}
                    {view === "admin" && <AdminPage />}
                    {view === "settings" && <SettingsPage />}
                    {view === "help" && <HelpPage />}
                </Suspense>
            </div>
        </div>
    );
}

/** Agent view — Full-screen chat layout */
function AgentView({
    agent,
    voice,
    vision,
    orbState,
    userName,
}: {
    agent: ReturnType<typeof useAgent>;
    voice: ReturnType<typeof useVoice>;
    vision: ReturnType<typeof useVision>;
    orbState: ReturnType<typeof useOrbState>;
    userName?: string;
}) {
    return (
        <div style={{
            width: "100%",
            height: "100%",
            position: "relative",
        }}>
            <ChatLayout
                agent={agent}
                voice={voice}
                vision={vision}
                orbState={orbState}
                userName={userName}
            />
        </div>
    );
}
