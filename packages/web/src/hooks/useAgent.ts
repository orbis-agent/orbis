/**
 * useAgent — React hook for text-based interaction with Orbis core.
 *
 * Creates an authenticated session and manages message history.
 * Uses apiFetch for automatic token management (no hardcoded userId).
 */

import { useState, useCallback, useEffect } from "react";
import { apiFetch } from "../auth/api.js";

interface Message {
    role: "user" | "assistant";
    content: string;
    timestamp: Date;
}

interface UseAgentReturn {
    sessionId: string | null;
    messages: Message[];
    isLoading: boolean;
    sendMessage: (text: string) => void;
}

export function useAgent(): UseAgentReturn {
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [messages, setMessages] = useState<Message[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    // Create authenticated session on mount
    useEffect(() => {
        apiFetch<{ id: string }>("/api/sessions", {
            method: "POST",
            body: { channel: "web" },
        })
            .then(data => setSessionId(data.id))
            .catch(err => console.error("Failed to create session:", err));
    }, []);

    const sendMessage = useCallback(async (text: string) => {
        if (!sessionId || isLoading) return;

        const userMsg: Message = { role: "user", content: text, timestamp: new Date() };
        setMessages(prev => [...prev, userMsg]);
        setIsLoading(true);

        try {
            const data = await apiFetch<{ response: string }>(
                `/api/sessions/${sessionId}/messages`,
                {
                    method: "POST",
                    body: { content: text },
                },
            );
            const assistantMsg: Message = {
                role: "assistant",
                content: data.response || "No response",
                timestamp: new Date(),
            };
            setMessages(prev => [...prev, assistantMsg]);
        } catch (err) {
            const errorMsg: Message = {
                role: "assistant",
                content: "Error connecting to Orbis",
                timestamp: new Date(),
            };
            setMessages(prev => [...prev, errorMsg]);
        } finally {
            setIsLoading(false);
        }
    }, [sessionId, isLoading]);

    return { sessionId, messages, isLoading, sendMessage };
}
