/**
 * ChatLayout — Root layout for the full-screen chat interface.
 * Renders: ConversationSidebar (with Chats/Knowledge tabs) + ChatPanel side by side.
 */

import React, { useState, useCallback, useEffect } from "react";
import type { useAgent } from "../../hooks/useAgent.js";
import type { useVoice } from "../../hooks/useVoice.js";
import type { useVision } from "../../hooks/useVision.js";
import type { OrbState } from "../../hooks/useOrbState.js";
import { useSessions } from "../../hooks/useSessions.js";
import { useKnowledgeBase } from "../../hooks/useKnowledgeBase.js";
import { ConversationSidebar } from "./ConversationSidebar.js";
import { ChatPanel } from "./ChatPanel.js";

interface ChatLayoutProps {
    agent: ReturnType<typeof useAgent>;
    voice: ReturnType<typeof useVoice>;
    vision: ReturnType<typeof useVision>;
    orbState?: OrbState;
    userName?: string;
}

export function ChatLayout({ agent, voice, vision, orbState, userName }: ChatLayoutProps) {
    const sessions = useSessions();
    const kb = useKnowledgeBase();
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

    // Responsive: collapse sidebar on narrow screens
    useEffect(() => {
        const check = () => {
            setSidebarCollapsed(window.innerWidth < 768);
        };
        check();
        window.addEventListener("resize", check);
        return () => window.removeEventListener("resize", check);
    }, []);

    const handleSelectSession = useCallback(async (id: string) => {
        await agent.switchSession(id);
        // On mobile, collapse sidebar after selecting
        if (window.innerWidth < 768) {
            setSidebarCollapsed(true);
        }
    }, [agent]);

    const handleNewChat = useCallback(async () => {
        await agent.createNewSession();
        sessions.refresh();
        if (window.innerWidth < 768) {
            setSidebarCollapsed(true);
        }
    }, [agent, sessions]);

    // Ensure a session exists before activating voice or vision
    const ensureSession = useCallback(async () => {
        if (!agent.sessionId) {
            await agent.createNewSession();
        }
    }, [agent]);

    const handleVoiceToggle = useCallback(async () => {
        if (voice.state === "idle") {
            await ensureSession();
            voice.start();
        } else {
            voice.stop();
        }
    }, [voice, ensureSession]);

    const handleVisionToggle = useCallback(async () => {
        await ensureSession();
        vision.toggle();
    }, [vision, ensureSession]);

    // Refresh session list when messages change (to update titles/order)
    useEffect(() => {
        if (agent.messages.length > 0) {
            // Debounce: refresh after 2 seconds of last message
            const timer = setTimeout(() => sessions.refresh(), 2000);
            return () => clearTimeout(timer);
        }
    }, [agent.messages.length]);

    return (
        <div style={{
            display: "flex",
            width: "100%",
            height: "100%",
            background: "#010409",
        }}>
            <ConversationSidebar
                sessions={sessions.list}
                activeSessionId={agent.sessionId}
                onSelectSession={handleSelectSession}
                onNewChat={handleNewChat}
                isCollapsed={sidebarCollapsed}
                voiceState={voice.state}
                orbState={orbState}
                kbDocuments={kb.documents}
                kbIsLoading={kb.isLoading}
                kbIsUploading={kb.isUploading}
                kbError={kb.error}
                onKbUpload={kb.upload}
                onKbDelete={kb.remove}
            />
            <ChatPanel
                messages={agent.messages}
                isLoading={agent.isLoading}
                onSend={agent.sendMessage}
                onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)}
                sidebarCollapsed={sidebarCollapsed}
                userName={userName}
                voiceState={voice.state}
                orbState={orbState}
                onVoiceToggle={handleVoiceToggle}
                isListening={voice.state !== "idle"}
                voiceAvailable={voice.isAvailable}
                visionActive={vision.isActive}
                onVisionToggle={handleVisionToggle}
            />
        </div>
    );
}
