/**
 * HTTP + WebSocket server for the Orbis core agent.
 *
 * REST endpoints for sessions/messages.
 * WebSocket for real-time streaming (used by voice + web packages).
 */

import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { createServer as createHttpServer } from "http";
import { OrbisAgent } from "./agent/agent.js";
import { PluginManager } from "./tools/plugin-manager.js";
import { MemoryManager } from "./memory/memory-manager.js";
import { createProvider } from "./providers/factory.js";
import { db } from "./db/client.js";
import type { ProviderName, SessionChannel, OrbisEvent } from "@orbis/shared";

const PORT = parseInt(process.env.PORT || "3000", 10);

export function createServer() {
    const app = express();
    app.use(express.json({ limit: "5mb" }));

    // Initialize components
    const provider = createProvider(
        (process.env.LLM_PROVIDER as ProviderName) || "anthropic",
    );
    const memory = new MemoryManager(db);
    const plugins = new PluginManager();
    const agent = new OrbisAgent(provider, memory, plugins, db);

    // HTTP server + WebSocket
    const server = createHttpServer(app);
    const wss = new WebSocketServer({ server, path: "/ws" });

    // Track connected clients by session
    const clients = new Map<string, Set<WebSocket>>();

    function broadcast(sessionId: string, event: OrbisEvent) {
        const sockets = clients.get(sessionId);
        if (!sockets) return;
        const payload = JSON.stringify(event);
        for (const ws of sockets) {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(payload);
            }
        }
    }

    // ─── WebSocket ──────────────────────────────────────

    wss.on("connection", (ws, req) => {
        const url = new URL(req.url || "/", `http://${req.headers.host}`);
        const sessionId = url.searchParams.get("session");
        if (!sessionId) { ws.close(4001, "Missing session"); return; }

        if (!clients.has(sessionId)) clients.set(sessionId, new Set());
        clients.get(sessionId)!.add(ws);

        ws.on("close", () => {
            clients.get(sessionId)?.delete(ws);
            if (clients.get(sessionId)?.size === 0) clients.delete(sessionId);
        });

        ws.on("message", async (raw) => {
            try {
                const msg = JSON.parse(raw.toString());
                if (msg.type === "message") {
                    const result = await agent.processMessage(
                        sessionId,
                        msg.userId || "anonymous",
                        msg.content,
                        (msg.channel as SessionChannel) || "web",
                        (event) => broadcast(sessionId, event),
                    );
                    ws.send(JSON.stringify({ type: "response", content: result }));
                }
            } catch (err) {
                ws.send(JSON.stringify({ type: "error", message: (err as Error).message }));
            }
        });
    });

    // ─── REST API ───────────────────────────────────────

    // Health check
    app.get("/health", (_req, res) => {
        res.json({ status: "ok", version: "0.1.0" });
    });

    // Create session
    app.post("/api/sessions", async (req, res) => {
        try {
            const { userId, channel } = req.body;
            const session = await agent.createSession(userId, channel || "api");
            res.json(session);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // Send message
    app.post("/api/sessions/:id/messages", async (req, res) => {
        try {
            const { userId, content } = req.body;
            const result = await agent.processMessage(
                req.params.id,
                userId || "anonymous",
                content,
                "api",
            );
            res.json({ response: result });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // Get session history
    app.get("/api/sessions/:id/messages", async (req, res) => {
        try {
            const messages = await agent.getHistory(req.params.id);
            res.json(messages);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // List available tools
    app.get("/api/tools", (_req, res) => {
        res.json(plugins.listTools());
    });

    // Memory endpoints
    app.get("/api/memory/:userId", async (req, res) => {
        try {
            const memories = await memory.list(req.params.userId);
            res.json(memories);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // Start server
    server.listen(PORT, () => {
        console.log(`[ORBIS] Core server running on port ${PORT}`);
        console.log(`[ORBIS] WebSocket: ws://localhost:${PORT}/ws`);
        console.log(`[ORBIS] REST API: http://localhost:${PORT}/api`);
        console.log(`[ORBIS] Provider: ${provider.name}`);
        console.log(`[ORBIS] Plugins: ${plugins.listTools().length} tools loaded`);
    });

    return { app, server, wss, agent, plugins, memory };
}

// Auto-start if run directly
const isMain = process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("server.js");
if (isMain) {
    createServer();
}
