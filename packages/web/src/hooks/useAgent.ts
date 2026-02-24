/**
 * useAgent — React hook for real-time interaction with Orbis core via WebSocket.
 *
 * Uses WebSocket for:
 * - Sending messages
 * - Receiving responses
 * - Tool approval requests (approve/deny high-risk tool executions)
 * - Real-time events (tool.started, tool.completed, etc.)
 *
 * Falls back to REST API if WebSocket is unavailable.
 */

import { useState, useCallback, useEffect, useRef } from "react";
import { apiFetch, getAccessToken, ApiError } from "../auth/api.js";

interface Message {
    role: "user" | "assistant";
    content: string;
    timestamp: Date;
}

export interface PendingApproval {
    approvalId: string;
    toolName: string;
    toolArgs: Record<string, unknown>;
    riskLevel: string;
}

interface UseAgentReturn {
    sessionId: string | null;
    messages: Message[];
    isLoading: boolean;
    sendMessage: (text: string) => void;
    pendingApproval: PendingApproval | null;
    respondToApproval: (approvalId: string, approved: boolean) => void;
}

export function useAgent(): UseAgentReturn {
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [messages, setMessages] = useState<Message[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
    const sessionIdRef = useRef<string | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const wsReady = useRef(false);

    // Create a new session
    const createSession = useCallback(async () => {
        try {
            const data = await apiFetch<{ id: string }>("/api/sessions", {
                method: "POST",
                body: { channel: "web" },
            });
            sessionIdRef.current = data.id;
            setSessionId(data.id);
            return data.id;
        } catch (err) {
            console.error("Failed to create session:", err);
            return null;
        }
    }, []);

    // Connect WebSocket to session
    const connectWs = useCallback((sid: string) => {
        // Close existing connection
        if (wsRef.current) {
            wsRef.current.close();
            wsRef.current = null;
            wsReady.current = false;
        }

        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        // Use the Vite proxy (/ws → ws://localhost:3000) so we go through same origin
        const wsUrl = `${protocol}//${window.location.host}/ws?session=${sid}`;

        try {
            const ws = new WebSocket(wsUrl);
            wsRef.current = ws;

            ws.onopen = () => {
                // Authenticate with access token
                const token = getAccessToken();
                if (token) {
                    ws.send(JSON.stringify({ type: "auth", token }));
                } else {
                    console.warn("[WS] No access token for WebSocket auth");
                    ws.close();
                }
            };

            ws.onmessage = (event) => {
                try {
                    const msg = JSON.parse(event.data);

                    if (msg.type === "auth" && msg.status === "ok") {
                        wsReady.current = true;
                        console.log("[WS] Authenticated and ready");
                        return;
                    }

                    if (msg.type === "response") {
                        // Agent response
                        setMessages(prev => [...prev, {
                            role: "assistant",
                            content: msg.content || "No response",
                            timestamp: new Date(),
                        }]);
                        setIsLoading(false);
                        return;
                    }

                    if (msg.type === "error") {
                        setMessages(prev => [...prev, {
                            role: "assistant",
                            content: `Error: ${msg.message}`,
                            timestamp: new Date(),
                        }]);
                        setIsLoading(false);
                        return;
                    }

                    // Tool approval request from the agent
                    if (msg.type === "tool.approval_required") {
                        setPendingApproval({
                            approvalId: msg.approvalId,
                            toolName: msg.toolName,
                            toolArgs: msg.toolArgs || {},
                            riskLevel: msg.riskLevel || "high",
                        });
                        return;
                    }

                    // Tool events (can be used for UI indicators)
                    if (msg.type === "tool.started") {
                        console.log(`[TOOL] Started: ${msg.toolName}`);
                    }
                    if (msg.type === "tool.completed") {
                        console.log(`[TOOL] Completed: ${msg.toolName}`);
                    }
                } catch {
                    console.warn("[WS] Failed to parse message");
                }
            };

            ws.onerror = () => {
                console.warn("[WS] Connection error");
                wsReady.current = false;
            };

            ws.onclose = () => {
                wsReady.current = false;
            };
        } catch {
            console.warn("[WS] Failed to create WebSocket connection");
        }
    }, []);

    // Create session and connect WebSocket on mount
    useEffect(() => {
        createSession().then((sid) => {
            if (sid) connectWs(sid);
        });

        return () => {
            if (wsRef.current) {
                wsRef.current.close();
                wsRef.current = null;
            }
        };
    }, [createSession, connectWs]);

    // Send a message
    const sendMessage = useCallback(async (text: string) => {
        if (!sessionIdRef.current || isLoading) return;

        const userMsg: Message = { role: "user", content: text, timestamp: new Date() };
        setMessages(prev => [...prev, userMsg]);
        setIsLoading(true);

        // Try WebSocket first
        if (wsRef.current && wsReady.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({
                type: "message",
                content: text,
                channel: "web",
            }));
            return; // Response will come via ws.onmessage
        }

        // Fallback to REST API (no approval flow available)
        try {
            const data = await apiFetch<{ response: string }>(
                `/api/sessions/${sessionIdRef.current}/messages`,
                { method: "POST", body: { content: text } },
            );
            setMessages(prev => [...prev, {
                role: "assistant",
                content: data.response || "No response",
                timestamp: new Date(),
            }]);
        } catch (err) {
            if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
                const newId = await createSession();
                if (newId) {
                    connectWs(newId);
                    try {
                        const retry = await apiFetch<{ response: string }>(
                            `/api/sessions/${newId}/messages`,
                            { method: "POST", body: { content: text } },
                        );
                        setMessages(prev => [...prev, {
                            role: "assistant",
                            content: retry.response || "No response",
                            timestamp: new Date(),
                        }]);
                        return;
                    } catch { /* fall through */ }
                }
            }
            setMessages(prev => [...prev, {
                role: "assistant",
                content: "Error connecting to Orbis. Please refresh the page.",
                timestamp: new Date(),
            }]);
        } finally {
            setIsLoading(false);
        }
    }, [isLoading, createSession, connectWs]);

    // Respond to a tool approval request
    const respondToApproval = useCallback((approvalId: string, approved: boolean) => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({
                type: "tool_approval",
                approvalId,
                approved,
            }));
        }
        setPendingApproval(null);
    }, []);

    return { sessionId, messages, isLoading, sendMessage, pendingApproval, respondToApproval };
}
