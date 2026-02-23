/**
 * HTTP + WebSocket server for the Orbis core agent.
 *
 * REST endpoints for sessions/messages.
 * WebSocket for real-time streaming (used by voice + web packages).
 * Scheduler heartbeat for cron tasks and reminders.
 * JWT authentication for all API routes.
 * Plugin auto-discovery from the plugins/ directory.
 * CORS, rate limiting, and graceful shutdown.
 */

import express from "express";
import cookieParser from "cookie-parser";
import { WebSocketServer, WebSocket } from "ws";
import { validateEnv } from "./config/validate-env.js";
import { createServer as createHttpServer } from "http";
import { readdirSync, existsSync } from "fs";
import { resolve, join } from "path";
import { OrbisAgent } from "./agent/agent.js";
import { PluginManager } from "./tools/plugin-manager.js";
import { MemoryManager } from "./memory/memory-manager.js";
import { Scheduler } from "./scheduler/scheduler.js";
import { createProvider } from "./providers/factory.js";
import { AuthService, requireAuth, verifyAccessToken } from "./auth/auth.js";
import type { AuthenticatedRequest } from "./auth/auth.js";
import { db } from "./db/client.js";
import type { ProviderName, SessionChannel, OrbisEvent } from "@orbis/shared";
import { listEmailProviders } from "@orbis/shared";
import { EmailConfigService } from "./email/email-config-service.js";
import { createCrmRouter } from "./routes/crm.js";
import { ProactiveEngine } from "./proactive/engine.js";
import { logger } from "./logger.js";

const REFRESH_TOKEN_COOKIE = "orbis_rt";
const REFRESH_TOKEN_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days

const PORT = parseInt(process.env.PORT || "3000", 10);

// ─── CORS Middleware ────────────────────────────────────

function cors(req: express.Request, res: express.Response, next: express.NextFunction): void {
    const origin = req.headers.origin || "*";
    const allowedOrigins = process.env.CORS_ORIGINS?.split(",") || ["*"];
    const isAllowed = allowedOrigins.includes("*") || allowedOrigins.includes(origin);

    if (isAllowed) {
        res.header("Access-Control-Allow-Origin", origin === "*" ? origin : origin);
        res.header("Access-Control-Allow-Credentials", "true");
    }
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.header("Access-Control-Max-Age", "86400");

    if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
    }
    next();
}

// ─── Rate Limiting ──────────────────────────────────────

const rateLimitStore = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW = 60_000; // 1 minute
const RATE_LIMIT_MAX = parseInt(process.env.RATE_LIMIT_MAX || "60", 10);

function rateLimit(req: express.Request, res: express.Response, next: express.NextFunction): void {
    const key = (req as AuthenticatedRequest).userId || req.ip || "unknown";
    const now = Date.now();

    let entry = rateLimitStore.get(key);
    if (!entry || now > entry.resetAt) {
        entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW };
        rateLimitStore.set(key, entry);
    }

    entry.count++;
    res.header("X-RateLimit-Limit", String(RATE_LIMIT_MAX));
    res.header("X-RateLimit-Remaining", String(Math.max(0, RATE_LIMIT_MAX - entry.count)));

    if (entry.count > RATE_LIMIT_MAX) {
        res.status(429).json({ error: "Too many requests. Try again later." });
        return;
    }
    next();
}

// Cleanup stale entries every 5 minutes
setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of rateLimitStore) {
        if (now > entry.resetAt) rateLimitStore.delete(key);
    }
}, 300_000);

// ─── Plugin Auto-Discovery ─────────────────────────────

async function loadPlugins(plugins: PluginManager, scheduler: Scheduler, database: typeof db): Promise<void> {
    // Find the plugins directory relative to the core package
    const coreDir = resolve(import.meta.url.replace("file://", ""), "../../..");
    const pluginsDir = resolve(coreDir, "../../plugins");

    if (!existsSync(pluginsDir)) {
        logger.warn({ path: pluginsDir }, "Plugins directory not found");
        return;
    }

    const dirs = readdirSync(pluginsDir, { withFileTypes: true })
        .filter(d => d.isDirectory() && d.name.startsWith("plugin-") && d.name !== "plugin-template")
        .map(d => d.name);

    for (const dir of dirs) {
        const entryPoint = join(pluginsDir, dir, "dist", "index.js");
        const srcEntry = join(pluginsDir, dir, "src", "index.ts");

        // Prefer compiled dist, fall back to src for dev mode
        const modulePath = existsSync(entryPoint) ? entryPoint : srcEntry;
        if (!existsSync(modulePath)) {
            logger.warn({ plugin: dir }, "No entry found, skipping");
            continue;
        }

        try {
            const mod = await import(modulePath);
            const plugin = mod.default || mod;

            // Pass dependencies to plugins that need them
            if (plugin.name === "scheduler" && plugin.initialize) {
                await plugin.initialize({ scheduler });
            } else if (plugin.name === "crm" && plugin.initialize) {
                await plugin.initialize({ db: database });
            }

            await plugins.register(plugin);
        } catch (err) {
            logger.error({ plugin: dir, err }, "Failed to load plugin");
        }
    }
}

// ─── Server ─────────────────────────────────────────────

export async function createServer() {
    validateEnv();

    const app = express();
    app.use(cors);
    app.use(cookieParser());
    app.use(express.json({ limit: "5mb" }));

    // Initialize components
    const provider = createProvider(
        (process.env.LLM_PROVIDER as ProviderName) || "anthropic",
    );
    const memory = new MemoryManager(db);
    const plugins = new PluginManager();
    const scheduler = new Scheduler(db);
    const auth = new AuthService(db);

    // Auto-discover and load plugins
    await loadPlugins(plugins, scheduler, db);

    const agent = new OrbisAgent(provider, memory, plugins, db);

    // ─── CRM Routes ────────────────────────────────────
    const crmRouter = createCrmRouter(db);
    app.use("/api/crm", requireAuth, crmRouter);

    // ─── Proactive Engine ──────────────────────────────
    const proactive = new ProactiveEngine(db);
    setInterval(() => proactive.tick().catch(err =>
        logger.error({ err }, "Proactive tick error"),
    ), 60_000); // Every 60 seconds
    proactive.tick().catch(() => {}); // Initial tick

    // Set up scheduler handlers
    scheduler.onTask(async (task) => {
        logger.info({ task: task.name }, "Executing scheduled task");
        const message = (task.payload as any).message || `Execute task: ${task.name}`;
        const sessionId = task.sessionId || (await agent.createSession(task.userId, "api")).id;

        try {
            await agent.processMessage(sessionId, task.userId, message, "api");
        } catch (err) {
            logger.error({ task: task.name, err }, "Scheduled task execution failed");
        }
    });

    scheduler.onReminder(async (reminder) => {
        logger.info({ userId: reminder.userId, message: reminder.message }, "Reminder triggered");
        await db.query(
            `INSERT INTO notifications (user_id, category, type, title, body, severity)
             VALUES ($1, 'agent', 'reminder', 'Reminder', $2, 'info')`,
            [reminder.userId, reminder.message],
        );
    });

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

    // ─── WebSocket (authenticated) ──────────────────────

    wss.on("connection", (ws, req) => {
        const url = new URL(req.url || "/", `http://${req.headers.host}`);
        const sessionId = url.searchParams.get("session");
        if (!sessionId) { ws.close(4001, "Missing session"); return; }

        // WebSocket auth state — must authenticate via first message
        let wsUserId: string | null = null;
        let authTimeout: ReturnType<typeof setTimeout> | null = null;

        // Auto-close if not authenticated within 10 seconds
        authTimeout = setTimeout(() => {
            if (!wsUserId) {
                ws.close(4001, "Authentication timeout");
            }
        }, 10_000);

        ws.on("close", () => {
            if (authTimeout) clearTimeout(authTimeout);
            clients.get(sessionId)?.delete(ws);
            if (clients.get(sessionId)?.size === 0) clients.delete(sessionId);
        });

        ws.on("message", async (raw) => {
            try {
                const msg = JSON.parse(raw.toString());

                // First message must be auth
                if (!wsUserId) {
                    if (msg.type === "auth" && msg.token) {
                        const userId = verifyAccessToken(msg.token);
                        if (!userId) {
                            ws.close(4001, "Invalid token");
                            return;
                        }
                        wsUserId = userId;
                        if (authTimeout) clearTimeout(authTimeout);

                        if (!clients.has(sessionId)) clients.set(sessionId, new Set());
                        clients.get(sessionId)!.add(ws);

                        ws.send(JSON.stringify({ type: "auth", status: "ok" }));
                    } else {
                        ws.close(4001, "Authentication required");
                    }
                    return;
                }

                if (msg.type === "message") {
                    const result = await agent.processMessage(
                        sessionId,
                        wsUserId,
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

    app.post("/api/auth/register", rateLimit, async (req, res) => {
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

    app.post("/api/auth/login", rateLimit, async (req, res) => {
        try {
            const { email, password } = req.body;
            if (!email || !password) {
                res.status(400).json({ error: "Email and password are required" });
                return;
            }
            const result = await auth.login(email, password);

            // Set refresh token as httpOnly cookie (immune to XSS)
            res.cookie(REFRESH_TOKEN_COOKIE, result.tokens.refreshToken, {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict",
                maxAge: REFRESH_TOKEN_MAX_AGE,
                path: "/api/auth",
            });

            res.json(result);
        } catch (err) {
            res.status(401).json({ error: (err as Error).message });
        }
    });

    app.post("/api/auth/refresh", rateLimit, async (req, res) => {
        try {
            // Read from httpOnly cookie first, fall back to body (backward compatible)
            const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE] || req.body.refreshToken;
            if (!refreshToken) {
                res.status(400).json({ error: "Refresh token is required" });
                return;
            }
            const tokens = await auth.refresh(refreshToken);

            // Set new refresh token cookie (rotation)
            res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict",
                maxAge: REFRESH_TOKEN_MAX_AGE,
                path: "/api/auth",
            });

            res.json(tokens);
        } catch (err) {
            res.status(401).json({ error: (err as Error).message });
        }
    });

    app.post("/api/auth/logout", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            await auth.revokeAll(req.userId!);
            res.clearCookie(REFRESH_TOKEN_COOKIE, { path: "/api/auth" });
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

    app.get("/health", async (_req, res) => {
        let dbOk = false;
        try {
            await db.query("SELECT 1");
            dbOk = true;
        } catch { /* db down */ }

        const status = dbOk ? "ok" : "degraded";
        const code = dbOk ? 200 : 503;

        res.status(code).json({
            status,
            version: "0.2.0",
            provider: provider.name,
            model: provider.model,
            plugins: plugins.listTools().length,
            scheduler: "active",
            database: dbOk ? "connected" : "disconnected",
            uptime: Math.floor(process.uptime()),
        });
    });

    // ─── Protected API Routes ───────────────────────────

    app.post("/api/sessions", requireAuth, rateLimit, async (req: AuthenticatedRequest, res) => {
        try {
            const { channel } = req.body;
            const session = await agent.createSession(req.userId!, channel || "api");
            res.json(session);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.post("/api/sessions/:id/messages", requireAuth, rateLimit, async (req: AuthenticatedRequest, res) => {
        try {
            const { content } = req.body;
            const sessionId = req.params.id as string;
            if (!content || typeof content !== "string") {
                res.status(400).json({ error: "Message content is required" });
                return;
            }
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

    app.get("/api/sessions/:id/messages", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const sessionId = req.params.id as string;
            const messages = await agent.getHistory(sessionId);
            res.json(messages);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.get("/api/tools", requireAuth, (_req, res) => {
        res.json(plugins.listTools());
    });

    // ─── Memory ─────────────────────────────────────────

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

    // ─── User Prompt Preferences ──────────────────────────

    app.get("/api/preferences/prompt", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const result = await db.query(
                "SELECT metadata FROM users WHERE id = $1",
                [req.userId!],
            );
            const metadata = result.rows[0]?.metadata || {};
            res.json(metadata.promptPreferences || {});
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.put("/api/preferences/prompt", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const { agentName, tone, language, customInstructions } = req.body;

            if (tone && !["formal", "casual", "technical"].includes(tone)) {
                res.status(400).json({ error: "tone must be: formal, casual, or technical" });
                return;
            }
            if (customInstructions && customInstructions.length > 500) {
                res.status(400).json({ error: "customInstructions must be 500 chars or fewer" });
                return;
            }

            const prefs: Record<string, unknown> = {};
            if (agentName) prefs.agentName = agentName;
            if (tone) prefs.tone = tone;
            if (language) prefs.language = language;
            if (customInstructions) prefs.customInstructions = customInstructions;

            await db.query(
                `UPDATE users SET metadata = jsonb_set(
                    COALESCE(metadata, '{}'), '{promptPreferences}', $1::jsonb
                ), updated_at = NOW() WHERE id = $2`,
                [JSON.stringify(prefs), req.userId!],
            );
            res.json(prefs);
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

    // ─── Email Configuration ────────────────────────────

    const emailConfigService = new EmailConfigService(db);

    app.get("/api/email/providers", requireAuth, (_req, res) => {
        const providers = listEmailProviders().map(p => ({
            name: p.name,
            displayName: p.displayName,
            note: p.note || null,
        }));
        // Add "custom" as a provider option
        providers.push({ name: "custom", displayName: "Custom SMTP", note: "Provide your own SMTP host and port" });
        res.json(providers);
    });

    app.get("/api/email/config", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const config = await emailConfigService.get(req.userId!);
            res.json(config || { configured: false });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.post("/api/email/config", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const { provider, email, password, smtpHost, smtpPort, fromName } = req.body;

            if (!provider || !email || !password) {
                res.status(400).json({ error: "provider, email, and password are required" });
                return;
            }

            const validProviders = [
                "gmail", "outlook", "yahoo", "icloud", "protonmail",
                "zoho", "aol", "office365", "gmx", "yandex", "mailru", "fastmail", "custom",
            ];
            if (!validProviders.includes(provider)) {
                res.status(400).json({ error: `Invalid provider. Must be one of: ${validProviders.join(", ")}` });
                return;
            }

            if (provider === "custom" && !smtpHost) {
                res.status(400).json({ error: "smtpHost is required for custom provider" });
                return;
            }

            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(email)) {
                res.status(400).json({ error: "Invalid email format" });
                return;
            }

            const config = await emailConfigService.save(
                req.userId!, provider, email, password,
                { smtpHost, smtpPort, fromName },
            );
            res.json(config);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    app.post("/api/email/config/verify", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const resolved = await emailConfigService.resolve(req.userId!);
            if (!resolved) {
                res.status(404).json({ error: "No email configuration found. Configure your email first." });
                return;
            }

            const nodemailer = await import("nodemailer");
            const transport = nodemailer.createTransport({
                host: resolved.host,
                port: resolved.port,
                secure: resolved.secure,
                auth: { user: resolved.user, pass: resolved.pass },
            });

            await transport.verify();
            transport.close();
            res.json({ success: true, message: "SMTP connection verified", host: resolved.host });
        } catch (err) {
            res.status(400).json({ success: false, error: `SMTP verification failed: ${(err as Error).message}` });
        }
    });

    app.delete("/api/email/config", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            await emailConfigService.delete(req.userId!);
            res.json({ message: "Email configuration deleted" });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // ─── Audit Log ──────────────────────────────────────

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

    // ─── Start Server ───────────────────────────────────

    server.listen(PORT, () => {
        logger.info({
            port: PORT,
            provider: provider.name,
            model: provider.model,
            plugins: plugins.listTools().length,
        }, "Orbis core server started");
    });

    // ─── Graceful Shutdown ──────────────────────────────

    async function shutdown(signal: string) {
        logger.info({ signal }, "Shutting down gracefully");

        scheduler.stop();

        // Close WebSocket connections
        for (const [, sockets] of clients) {
            for (const ws of sockets) {
                ws.close(1001, "Server shutting down");
            }
        }
        wss.close();

        // Cleanup plugins
        await plugins.cleanupAll();

        // Close HTTP server
        server.close(() => {
            logger.info("HTTP server closed");
        });

        // Close database
        await db.end();
        logger.info("Database pool closed");

        process.exit(0);
    }

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));

    return { app, server, wss, agent, plugins, memory, scheduler, auth };
}

// Auto-start if run directly
const isMain = process.argv[1]?.endsWith("index.js") || process.argv[1]?.endsWith("server.js");
if (isMain) {
    createServer();
}
