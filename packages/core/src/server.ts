/**
 * HTTP + WebSocket server for the Orbis core agent.
 *
 * REST endpoints for sessions/messages.
 * WebSocket for real-time streaming (used by voice + web packages).
 * Scheduler heartbeat for cron tasks and reminders.
 * JWT authentication for all API routes.
 */

import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { createServer as createHttpServer } from "http";
import { OrbisAgent } from "./agent/agent.js";
import { PluginManager } from "./tools/plugin-manager.js";
import { MemoryManager } from "./memory/memory-manager.js";
import { Scheduler } from "./scheduler/scheduler.js";
import { createProvider } from "./providers/factory.js";
import { AuthService, requireAuth } from "./auth/auth.js";
import type { AuthenticatedRequest } from "./auth/auth.js";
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
    const scheduler = new Scheduler(db);
    const auth = new AuthService(db);

    // Set up scheduler handlers
    scheduler.onTask(async (task) => {
        console.log(`[SCHEDULER] Executing task: ${task.name}`);
        const message = (task.payload as any).message || `Execute task: ${task.name}`;
        const sessionId = task.sessionId || (await agent.createSession(task.userId, "api")).id;

        try {
            await agent.processMessage(sessionId, task.userId, message, "api");
        } catch (err) {
            console.error(`[SCHEDULER] Task execution failed:`, (err as Error).message);
        }
    });

    scheduler.onReminder(async (reminder) => {
        console.log(`[SCHEDULER] Reminder for ${reminder.userId}: ${reminder.message}`);
        // Insert a notification for the user
        await db.query(
            `INSERT INTO notifications (user_id, category, type, title, body, severity)
             VALUES ($1, 'agent', 'reminder', 'Reminder', $2, 'info')`,
            [reminder.userId, reminder.message],
        );
    });

    // Start the scheduler heartbeat
    scheduler.start();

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

    // ─── Auth Routes (public) ───────────────────────────

    app.post("/api/auth/register", async (req, res) => {
        try {
            const { email, password, name } = req.body;
            if (!email || !password) {
                res.status(400).json({ error: "Email and password are required" });
                return;
            }
            if (password.length < 8) {
                res.status(400).json({ error: "Password must be at least 8 characters" });
                return;
            }
            const user = await auth.register(email, password, name);
            res.status(201).json(user);
        } catch (err) {
            const msg = (err as Error).message;
            const status = msg.includes("already registered") ? 409 : 500;
            res.status(status).json({ error: msg });
        }
    });

    app.post("/api/auth/login", async (req, res) => {
        try {
            const { email, password } = req.body;
            if (!email || !password) {
                res.status(400).json({ error: "Email and password are required" });
                return;
            }
            const result = await auth.login(email, password);
            res.json(result);
        } catch (err) {
            res.status(401).json({ error: (err as Error).message });
        }
    });

    app.post("/api/auth/refresh", async (req, res) => {
        try {
            const { refreshToken } = req.body;
            if (!refreshToken) {
                res.status(400).json({ error: "Refresh token is required" });
                return;
            }
            const tokens = await auth.refresh(refreshToken);
            res.json(tokens);
        } catch (err) {
            res.status(401).json({ error: (err as Error).message });
        }
    });

    app.post("/api/auth/logout", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            await auth.revokeAll(req.userId!);
            res.json({ message: "Logged out successfully" });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.get("/api/auth/me", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const user = await auth.getUser(req.userId!);
            if (!user) {
                res.status(404).json({ error: "User not found" });
                return;
            }
            res.json(user);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // ─── Health (public) ────────────────────────────────

    app.get("/health", (_req, res) => {
        res.json({ status: "ok", version: "0.1.0" });
    });

    // ─── Protected API Routes ───────────────────────────

    // Create session
    app.post("/api/sessions", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const { channel } = req.body;
            const session = await agent.createSession(req.userId!, channel || "api");
            res.json(session);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // Send message
    app.post("/api/sessions/:id/messages", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const { content } = req.body;
            const sessionId = req.params.id as string;
            const result = await agent.processMessage(
                sessionId,
                req.userId!,
                content,
                "api",
            );
            res.json({ response: result });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // Get session history
    app.get("/api/sessions/:id/messages", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const sessionId = req.params.id as string;
            const messages = await agent.getHistory(sessionId);
            res.json(messages);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // List available tools
    app.get("/api/tools", requireAuth, (_req, res) => {
        res.json(plugins.listTools());
    });

    // Memory endpoints
    app.get("/api/memory", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const memories = await memory.list(req.userId!);
            res.json(memories);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.get("/api/memory/search", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const query = req.query.q as string;
            if (!query) {
                res.status(400).json({ error: "Query parameter 'q' is required" });
                return;
            }
            const results = await memory.search(query, 10, req.userId!);
            res.json(results);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // ─── Scheduler REST API ─────────────────────────────

    app.get("/api/scheduler/tasks", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const tasks = await scheduler.listTasks(req.userId!, req.query.status as string);
            res.json(tasks);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.get("/api/scheduler/reminders", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const reminders = await scheduler.listReminders(req.userId!);
            res.json(reminders);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // ─── Notifications ──────────────────────────────────

    app.get("/api/notifications", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const result = await db.query(
                `SELECT id, category, type, title, body, severity, is_read, action_url, metadata, created_at
                 FROM notifications WHERE user_id = $1
                 ORDER BY created_at DESC LIMIT 50`,
                [req.userId!],
            );
            res.json(result.rows);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.post("/api/notifications/:id/read", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const notificationId = req.params.id as string;
            await db.query(
                "UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2",
                [notificationId, req.userId!],
            );
            res.json({ message: "Marked as read" });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // ─── Audit Log ────────────────────────────────────────

    app.get("/api/audit", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const limit = Math.min(parseInt(req.query.limit as string || "50", 10), 100);
            const result = await db.query(
                `SELECT id, tool_name, tool_input, risk_level, approved, error, duration_ms, created_at
                 FROM audit_log WHERE user_id = $1
                 ORDER BY created_at DESC LIMIT $2`,
                [req.userId!, limit],
            );
            res.json(result.rows);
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
        console.log(`[ORBIS] Scheduler: heartbeat active`);
    });

    return { app, server, wss, agent, plugins, memory, scheduler, auth };
}

// Auto-start if run directly
const isMain = process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("server.js");
if (isMain) {
    createServer();
}
