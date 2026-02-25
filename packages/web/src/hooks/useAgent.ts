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
import type { ToolEvent } from "../components/chat/ToolIndicator.js";
import type { OrbSignal } from "./useOrbState.js";

export interface Message {
    role: "user" | "assistant";
    content: string;
    timestamp: Date;
    toolEvents?: ToolEvent[];
    isStreaming?: boolean;
}

export interface PendingApproval {
    approvalId: string;
    toolName: string;
    toolArgs: Record<string, unknown>;
    riskLevel: string;
}

export interface PushNotification {
    id: string;
    category: string;
    type: string;
    title: string;
    body: string;
    severity: "info" | "success" | "warning" | "critical";
    createdAt: string;
}

interface UseAgentReturn {
    sessionId: string | null;
    messages: Message[];
    isLoading: boolean;
    sendMessage: (text: string) => void;
    switchSession: (id: string) => Promise<void>;
    createNewSession: () => Promise<string | null>;
    pendingApproval: PendingApproval | null;
    approvalError: string | null;
    respondToApproval: (approvalId: string, approved: boolean) => void;
    sendVisionFrame: (base64: string) => void;
    notifications: PushNotification[];
    dismissNotification: (id: string) => void;
    orbSignals: OrbSignal[];
}

export function useAgent(): UseAgentReturn {
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [messages, setMessages] = useState<Message[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
    const [approvalError, setApprovalError] = useState<string | null>(null);
    const [notifications, setNotifications] = useState<PushNotification[]>([]);
    const [orbSignals, setOrbSignals] = useState<OrbSignal[]>([]);
    const sessionIdRef = useRef<string | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const wsReady = useRef(false);
    const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reconnectDelay = useRef(1000);
    // Accumulate tool events for the current response cycle
    const pendingToolEvents = useRef<ToolEvent[]>([]);
    // Accumulate streamed text
    const streamingContent = useRef<string>("");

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
        if (reconnectTimer.current) {
            clearTimeout(reconnectTimer.current);
            reconnectTimer.current = null;
        }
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
                // Reset reconnect backoff on successful connect
                reconnectDelay.current = 1000;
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
                        return;
                    }

                    // ─── Streaming: start ───
                    if (msg.type === "stream.start") {
                        streamingContent.current = "";
                        setMessages(prev => [...prev, {
                            role: "assistant",
                            content: "",
                            timestamp: new Date(),
                            isStreaming: true,
                        }]);
                        return;
                    }

                    // ─── Streaming: delta (append text) ───
                    if (msg.type === "stream.delta") {
                        streamingContent.current += msg.text;
                        const accumulated = streamingContent.current;
                        setMessages(prev => {
                            const updated = [...prev];
                            const last = updated[updated.length - 1];
                            if (last && last.role === "assistant" && last.isStreaming) {
                                updated[updated.length - 1] = { ...last, content: accumulated };
                            }
                            return updated;
                        });
                        return;
                    }

                    // ─── Streaming: end ───
                    // Note: we do NOT set isStreaming=false here. The "response"
                    // message arrives right after with the clean finalResponse
                    // (stripped of intermediate tool narration). TTS should only
                    // fire on that clean content, not on the accumulated stream.
                    if (msg.type === "stream.end") {
                        return;
                    }

                    // ─── Full response (final metadata + tool events) ───
                    if (msg.type === "response") {
                        const toolEvts = [...pendingToolEvents.current];
                        pendingToolEvents.current = [];

                        setMessages(prev => {
                            const updated = [...prev];
                            const last = updated[updated.length - 1];
                            if (last && last.role === "assistant") {
                                // Update with final content + tool events
                                updated[updated.length - 1] = {
                                    ...last,
                                    content: msg.content || last.content,
                                    isStreaming: false,
                                    toolEvents: toolEvts.length > 0 ? toolEvts : last.toolEvents,
                                };
                                return updated;
                            }
                            // Fallback: no streaming message exists
                            return [...prev, {
                                role: "assistant",
                                content: msg.content || "No response",
                                timestamp: new Date(),
                                toolEvents: toolEvts.length > 0 ? toolEvts : undefined,
                            }];
                        });
                        setIsLoading(false);
                        return;
                    }

                    if (msg.type === "error") {
                        pendingToolEvents.current = [];
                        streamingContent.current = "";
                        setMessages(prev => {
                            // If there's a streaming message, replace it with error
                            const updated = [...prev];
                            const last = updated[updated.length - 1];
                            if (last && last.role === "assistant" && last.isStreaming) {
                                updated[updated.length - 1] = {
                                    ...last,
                                    content: `Error: ${msg.message}`,
                                    isStreaming: false,
                                };
                                return updated;
                            }
                            return [...prev, {
                                role: "assistant",
                                content: `Error: ${msg.message}`,
                                timestamp: new Date(),
                            }];
                        });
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

                    // ─── Push Notifications ───
                    if (msg.type === "notification.created") {
                        const n = msg.notification;
                        if (n) {
                            setNotifications(prev => [{
                                id: n.id,
                                category: n.category,
                                type: n.type,
                                title: n.title,
                                body: n.body,
                                severity: n.severity,
                                createdAt: n.createdAt,
                            }, ...prev].slice(0, 20)); // Keep max 20

                            // Also inject as chat message so TTS speaks it when voice is active
                            setMessages(prev => [...prev, {
                                role: "assistant",
                                content: `${n.title}: ${n.body}`,
                                timestamp: new Date(),
                            }]);
                        }
                        return;
                    }

                    // ─── Proactive suggestions → inject as chat message ───
                    if (msg.type === "proactive.suggestions") {
                        const suggestions = msg.suggestions as Array<{ title: string; body: string }>;
                        if (suggestions?.length > 0) {
                            const text = suggestions
                                .map((s: { title: string; body: string }) => `**${s.title}**: ${s.body}`)
                                .join("\n\n");
                            setMessages(prev => [...prev, {
                                role: "assistant",
                                content: text,
                                timestamp: new Date(),
                            }]);
                        }
                        return;
                    }

                    // ─── Proactive reminders → inject as chat message ───
                    if (msg.type === "proactive.appointment_reminder" || msg.type === "proactive.invoice_overdue") {
                        // These are also sent as notification.created, so we just need
                        // to handle the case where the user has the chat open
                        return;
                    }

                    // Track tool events for the current response cycle
                    if (msg.type === "tool.started") {
                        pendingToolEvents.current.push({
                            type: "started",
                            toolName: msg.toolName,
                            timestamp: new Date(),
                        });
                    }
                    if (msg.type === "tool.completed") {
                        pendingToolEvents.current.push({
                            type: "completed",
                            toolName: msg.toolName,
                            timestamp: new Date(),
                        });
                    }

                    // ─── Forward signals to Orb state system ───
                    const ORB_SIGNAL_TYPES = new Set([
                        "tool.started", "tool.completed",
                        "tool.approval_required", "tool.approval_result",
                        "cognition.evaluation.completed",
                        "security.auto_approved", "security.trust.updated",
                        "ledger.entry.created",
                    ]);
                    if (ORB_SIGNAL_TYPES.has(msg.type)) {
                        setOrbSignals(prev => [...prev, {
                            type: msg.type,
                            timestamp: Date.now(),
                            data: msg,
                        }].slice(-50)); // Keep last 50 signals
                    }
                } catch {
                    console.warn("[WS] Failed to parse message");
                }
            };

            ws.onerror = () => {
                wsReady.current = false;
            };

            ws.onclose = (event) => {
                wsReady.current = false;
                // Auto-reconnect unless intentionally closed (code 1000)
                if (event.code !== 1000 && sessionIdRef.current) {
                    const delay = Math.min(reconnectDelay.current, 30_000);
                    reconnectTimer.current = setTimeout(() => {
                        if (sessionIdRef.current) {
                            connectWs(sessionIdRef.current);
                        }
                    }, delay);
                    reconnectDelay.current = Math.min(delay * 2, 30_000);
                }
            };
        } catch {
            console.warn("[WS] Failed to create WebSocket connection");
        }
    }, []);

    // Load message history for a session
    const loadHistory = useCallback(async (sid: string) => {
        try {
            const history = await apiFetch<any[]>(`/api/sessions/${sid}/messages`);
            const mapped: Message[] = history
                .filter((m: any) => m.role === "user" || m.role === "assistant")
                .map((m: any) => ({
                    role: m.role as "user" | "assistant",
                    content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
                    timestamp: new Date(m.timestamp || m.created_at),
                }));
            setMessages(mapped);
        } catch (err) {
            console.error("Failed to load history:", err);
            setMessages([]);
        }
    }, []);

    // Switch to an existing session
    const switchSession = useCallback(async (id: string) => {
        if (id === sessionIdRef.current) return;

        setIsLoading(false);
        setPendingApproval(null);
        pendingToolEvents.current = [];

        sessionIdRef.current = id;
        setSessionId(id);
        await loadHistory(id);
        connectWs(id);
    }, [loadHistory, connectWs]);

    // Create a new session (exposed)
    const createNewSession = useCallback(async () => {
        setMessages([]);
        setIsLoading(false);
        setPendingApproval(null);
        pendingToolEvents.current = [];

        const sid = await createSession();
        if (sid) {
            connectWs(sid);
        }
        return sid;
    }, [createSession, connectWs]);

    // Connect WebSocket when sessionId is set
    useEffect(() => {
        if (sessionId) {
            connectWs(sessionId);
        }

        return () => {
            if (reconnectTimer.current) {
                clearTimeout(reconnectTimer.current);
            }
            if (wsRef.current) {
                wsRef.current.close(1000, "unmount");
                wsRef.current = null;
            }
        };
    }, [sessionId, connectWs]);

    // Send a message
    const sendMessage = useCallback(async (text: string) => {
        if (isLoading) return;

        let sid = sessionIdRef.current;
        const isFirstMessage = !sid;

        if (isFirstMessage) {
            sid = await createSession();
            if (!sid) return;
        }

        // Reset tool events for new message
        pendingToolEvents.current = [];

        const userMsg: Message = { role: "user", content: text, timestamp: new Date() };
        setMessages(prev => [...prev, userMsg]);
        setIsLoading(true);

        // Try WebSocket first (only if not first message, as WS takes time to connect)
        if (!isFirstMessage && wsRef.current && wsReady.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({
                type: "message",
                content: text,
                channel: "web",
            }));
            return; // Response will come via ws.onmessage
        }

        // Fallback to REST API for first message or if WS is dead
        try {
            const data = await apiFetch<{ response: string }>(
                `/api/sessions/${sid}/messages`,
                { method: "POST", body: { content: text } },
            );

            // If this was the first message, connect WS now for future messages
            if (isFirstMessage) {
                connectWs(sid!);
            }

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

    // Send a vision frame (camera capture) to the server
    const sendVisionFrame = useCallback((base64: string) => {
        if (wsRef.current?.readyState === WebSocket.OPEN && wsReady.current) {
            wsRef.current.send(JSON.stringify({ type: "vision.frame", data: base64 }));
        }
    }, []);

    // Dismiss a push notification
    const dismissNotification = useCallback((id: string) => {
        setNotifications(prev => prev.filter(n => n.id !== id));
        // Mark as read on the server (fire and forget)
        apiFetch(`/api/notifications/${id}/read`, { method: "POST" }).catch(() => {});
    }, []);

    // Respond to a tool approval request
    const respondToApproval = useCallback((approvalId: string, approved: boolean) => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({
                type: "tool_approval",
                approvalId,
                approved,
            }));
            setPendingApproval(null);
            setApprovalError(null);
        } else {
            setApprovalError("Connection lost. The action will be automatically denied.");
            setTimeout(() => { setPendingApproval(null); setApprovalError(null); }, 5000);
        }
    }, []);

    return {
        sessionId, messages, isLoading, sendMessage,
        switchSession, createNewSession,
        pendingApproval, approvalError, respondToApproval,
        sendVisionFrame,
        notifications, dismissNotification,
        orbSignals,
    };
}
