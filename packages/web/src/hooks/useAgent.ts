/**
 * useAgent — React hook for text-based interaction with Orbis core.
 *
 * Creates a session and manages message history.
 */

import { useState, useCallback, useEffect } from "react";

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

    // Create session on mount
    useEffect(() => {
        fetch("/api/sessions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: "web-user", channel: "web" }),
        })
            .then(r => r.json())
            .then(data => setSessionId(data.id))
            .catch(err => console.error("Failed to create session:", err));
    }, []);

    const sendMessage = useCallback(async (text: string) => {
        if (!sessionId || isLoading) return;

        const userMsg: Message = { role: "user", content: text, timestamp: new Date() };
        setMessages(prev => [...prev, userMsg]);
        setIsLoading(true);

        try {
            const response = await fetch(`/api/sessions/${sessionId}/messages`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: "web-user", content: text }),
            });

            const data = await response.json();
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
