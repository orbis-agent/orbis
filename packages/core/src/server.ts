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
import type { IncomingMessage } from "http";
import { readdirSync, existsSync } from "fs";
import { resolve, join } from "path";
import { OrbisAgent } from "./agent/agent.js";
import { PluginManager } from "./tools/plugin-manager.js";
import { MemoryManager } from "./memory/memory-manager.js";
import { Scheduler } from "./scheduler/scheduler.js";
import { createProvider, createProviderRotator } from "./providers/factory.js";
import { AuthService, requireAuth, verifyAccessToken } from "./auth/auth.js";
import type { AuthenticatedRequest } from "./auth/auth.js";
import { db } from "./db/client.js";
import type { ProviderName, SessionChannel, OrbisEvent } from "@orbis/shared";
import { listEmailProviders } from "@orbis/shared";
import { EmailConfigService } from "./email/email-config-service.js";
import { createCrmRouter } from "./routes/crm.js";
import { ProactiveEngine } from "./proactive/engine.js";
import { ProactiveEngine as CognitionProactiveEngine } from "./cognition/proactive.js";
import { loadCognitionConfig } from "./cognition/config.js";
import { logger } from "./logger.js";
import { LoginGuard } from "./security/login-guard.js";
import { KnowledgeBaseManager } from "./knowledge/knowledge-base.js";
import { eventBus } from "./events/event-bus.js";
import { loggingMiddleware } from "./events/logging-middleware.js";
import { initWsBridge } from "./events/ws-bridge.js";
import multer from "multer";
import { ExecutionProofEngine } from "./security/execution-proofs.js";
import { createProofsRouter } from "./routes/proofs.js";
import { createAgentProtocolRouter } from "./routes/agent-protocol.js";
import { ContextSentinel } from "./sentinel/context-sentinel.js";
import { createGenomeRouter } from "./routes/genome.js";
import { createLedgerRouter } from "./routes/ledger.js";
import { ABTestingEngine } from "./genome/ab-testing.js";
import { GeneSplicer } from "./genome/gene-splicer.js";
import { DecisionLedger } from "./ledger/decision-ledger.js";
import { AdaptiveSecurityGate } from "./security/adaptive-gate.js";
import { SecurityGate } from "./security/gate.js";
import { createTTSRouter } from "./routes/tts.js";
import { createSetupRouter } from "./routes/setup.js";
import { ConfigStore } from "./config/config-store.js";
import { createConfigRouter } from "./routes/config.js";
import { createAdminRouter } from "./routes/admin.js";
import { createApprovalsRouter } from "./routes/approvals.js";
import type { PendingApprovalEntry } from "./routes/approvals.js";
import { MultiAgentOrchestrator } from "./agent/multi-agent.js";
import { createMultiAgentRouter } from "./routes/multi-agent.js";
import { MCPClientManager } from "./mcp/client-manager.js";
import { createMcpRouter } from "./routes/mcp.js";
import { PGASeedLoader } from "./genome/seed-loader.js";
import { createPGARouter } from "./routes/pga.js";

const REFRESH_TOKEN_COOKIE = "orbis_rt";
const REFRESH_TOKEN_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days

const PORT = parseInt(process.env.PORT || "3000", 10);
const HOST = process.env.HOST || "127.0.0.1";
const IS_PRODUCTION = process.env.NODE_ENV === "production";

const log = logger.child({ module: "server" });

// ─── Security Headers Middleware ────────────────────────

function securityHeaders(_req: express.Request, res: express.Response, next: express.NextFunction): void {
    res.header("X-Frame-Options", "DENY");
    res.header("X-Content-Type-Options", "nosniff");
    res.header("X-XSS-Protection", "1; mode=block");
    res.header("Referrer-Policy", "strict-origin-when-cross-origin");
    res.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'");

    if (IS_PRODUCTION) {
        res.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
}

// ─── CORS Middleware ────────────────────────────────────

function cors(req: express.Request, res: express.Response, next: express.NextFunction): void {
    const origin = req.headers.origin;
    const corsOrigins = process.env.CORS_ORIGINS;

    if (IS_PRODUCTION && !corsOrigins) {
        // Production without CORS_ORIGINS: block cross-origin requests
        if (origin) {
            log.warn({ origin }, "Cross-origin request blocked — CORS_ORIGINS not configured");
            res.status(403).json({ error: "Cross-origin requests not allowed" });
            return;
        }
    } else {
        const allowedOrigins = corsOrigins?.split(",").map(o => o.trim()) || ["*"];
        const isAllowed = allowedOrigins.includes("*") || (origin && allowedOrigins.includes(origin));

        if (isAllowed && origin) {
            res.header("Access-Control-Allow-Origin", origin);
            res.header("Access-Control-Allow-Credentials", "true");
        } else if (allowedOrigins.includes("*")) {
            res.header("Access-Control-Allow-Origin", "*");
        }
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

// ─── Error Sanitization ─────────────────────────────────

function safeError(err: unknown): { message: string; code?: string } {
    if (IS_PRODUCTION) {
        return { message: "Internal server error", code: "INTERNAL_ERROR" };
    }
    return { message: (err as Error).message || "Unknown error" };
}

// ─── Request Logging Middleware ──────────────────────────

function requestLogger(req: express.Request, res: express.Response, next: express.NextFunction): void {
    const start = Date.now();
    const originalEnd = res.end.bind(res);

    (res as any).end = function (chunk?: any, encoding?: any, cb?: any) {
        const duration = Date.now() - start;
        log.info({
            method: req.method,
            path: req.path,
            status: res.statusCode,
            duration,
            ip: req.ip,
            userId: (req as AuthenticatedRequest).userId,
        }, `${req.method} ${req.path} ${res.statusCode} ${duration}ms`);
        return originalEnd(chunk, encoding, cb);
    };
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
    // import.meta.url → file:///…/packages/core/dist/server.js (or src/server.ts)
    // Go up 2 from the file: server.js → dist → core (= packages/core)
    const coreDir = resolve(import.meta.url.replace("file://", ""), "../..");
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

            // Initialize plugins with their specific dependencies
            if (plugin.initialize) {
                if (plugin.name === "scheduler") {
                    await plugin.initialize({ scheduler });
                } else if (plugin.name === "crm") {
                    await plugin.initialize({ db: database });
                } else if (plugin.name === "desktop") {
                    await plugin.initialize({
                        anthropicKey: process.env.ANTHROPIC_API_KEY,
                    });
                } else if (plugin.name === "n8n") {
                    await plugin.initialize({
                        baseUrl: process.env.N8N_BASE_URL,
                        apiKey: process.env.N8N_API_KEY,
                    });
                } else if (plugin.name === "code") {
                    await plugin.initialize({
                        workspaceDir: process.env.CODE_WORKSPACE_DIR,
                    });
                } else if (plugin.name === "replicate") {
                    await plugin.initialize({
                        apiToken: process.env.REPLICATE_API_TOKEN,
                    });
                } else {
                    await plugin.initialize({});
                }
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
    app.use(securityHeaders);
    app.use(cors);
    app.use(cookieParser());
    app.use(express.json({ limit: "5mb" }));
    app.use(requestLogger);

    // ─── Load API keys from DB before anything reads process.env ──
    const configStore = new ConfigStore(db);
    await configStore.initialize();

    // ─── PGA Seed Loading (if enabled) ──────────────────
    if (process.env.PGA_ENABLED === "true") {
        const seedLoader = new PGASeedLoader(db);
        const seedsLoaded = await seedLoader.areSeedsLoaded();
        if (!seedsLoaded) {
            log.info("🧬 PGA: Loading initial seed prompts...");
            await seedLoader.loadSeeds();
        } else {
            log.info("🧬 PGA: Seed prompts already loaded");
        }
    }

    // Initialize components — use rotator if fallback providers configured
    const hasFallbacks = !!process.env.LLM_FALLBACK_PROVIDERS;
    const provider = hasFallbacks
        ? createProviderRotator()
        : createProvider((process.env.LLM_PROVIDER as ProviderName) || "anthropic");
    const memory = new MemoryManager(db);
    const plugins = new PluginManager();
    const scheduler = new Scheduler(db);
    const auth = new AuthService(db);
    const loginGuard = new LoginGuard(db);

    // Auto-discover and load plugins
    await loadPlugins(plugins, scheduler, db);

    // ─── Execution Proofs (optional) ────────────────────
    let proofEngine: ExecutionProofEngine | undefined;
    if (process.env.EXECUTION_PROOFS_ENABLED === "true") {
        proofEngine = new ExecutionProofEngine(db);
        log.info("Execution proof engine enabled");
    }

    // ─── Decision Ledger (enabled by default) ──────────
    const ledger = new DecisionLedger(db);
    if (ledger.isEnabled()) {
        log.info("Decision ledger enabled");
    }

    // ─── Adaptive Security Gate (enabled by default) ───
    const baseSecurityGate = new SecurityGate();
    const adaptiveGate = new AdaptiveSecurityGate(db, baseSecurityGate, ledger);
    if (adaptiveGate.isEnabled()) {
        log.info("Adaptive security gate enabled");
    }

    // ─── Plugin Healthcheck ────────────────────────────────
    const toolCount = plugins.listTools().length;
    if (toolCount === 0) {
        log.warn("No tools loaded! Check plugins/ directory and build output.");
    } else {
        log.info({ toolCount }, `Plugins loaded: ${toolCount} tools available`);
    }

    const knowledgeBase = new KnowledgeBaseManager(db);
    // Cast: agent uses duck-typing ('recordUserDecision' in security) to detect AdaptiveSecurityGate
    const agent = new OrbisAgent(provider, memory, plugins, db, knowledgeBase, proofEngine, ledger, adaptiveGate as unknown as SecurityGate);

    // ─── CRM Routes ────────────────────────────────────
    const crmRouter = createCrmRouter(db);
    app.use("/api/crm", requireAuth, crmRouter);

    // ─── Proofs Routes (optional) ──────────────────────
    if (proofEngine) {
        const proofsRouter = createProofsRouter(proofEngine);
        app.use("/api/proofs", requireAuth, proofsRouter);
    }

    // ─── Ledger Routes ─────────────────────────────────
    if (ledger.isEnabled()) {
        const ledgerRouter = createLedgerRouter(ledger, adaptiveGate);
        app.use("/api/ledger", requireAuth, ledgerRouter);
    }

    // ─── TTS Route (server-side text-to-speech) ───────
    const ttsRouter = createTTSRouter();
    app.use("/api/tts", requireAuth, ttsRouter);

    // ─── Setup Status Route ─────────────────────────────
    const setupRouter = createSetupRouter();
    app.use("/api/setup", requireAuth, setupRouter);

    // ─── Config Route (API keys management from UI) ──
    const configRouter = createConfigRouter(configStore);
    app.use("/api/config", requireAuth, configRouter);

    // ─── Admin Route (terminal, migrations, setup wizard) ──
    const adminRouter = createAdminRouter(db);
    app.use("/api/admin", requireAuth, adminRouter);

    // ─── Multi-Agent Orchestrator ─────────────────────
    const multiAgent = new MultiAgentOrchestrator(
        (name: ProviderName) => createProvider(name),
        (process.env.LLM_PROVIDER as ProviderName) || "anthropic",
    );
    multiAgent.onEvent((event) => eventBus.emit(event));
    const multiAgentRouter = createMultiAgentRouter(multiAgent);
    app.use("/api/multi-agent", requireAuth, multiAgentRouter);
    log.info("Multi-agent orchestrator enabled");

    // ─── MCP Client Manager ─────────────────────────────
    const mcpManager = new MCPClientManager(db);

    // Load enabled MCP servers from DB and connect
    try {
        const enabledServers = await db.query(
            "SELECT id, name, transport, command, args, url, env_encrypted, enabled FROM mcp_servers WHERE enabled = true",
        );
        for (const row of enabledServers.rows) {
            try {
                await mcpManager.connect({
                    id: row.id,
                    name: row.name,
                    transport: row.transport,
                    command: row.command,
                    args: row.args || [],
                    url: row.url,
                    env: row.env_encrypted ? JSON.parse(row.env_encrypted) : undefined,
                    enabled: row.enabled,
                });
                // Register as plugin
                const plugin = mcpManager.createPluginForServer(row.id);
                if (plugin) await plugins.register(plugin);
            } catch (err) {
                log.warn({ serverId: row.id, err }, "MCP server connection failed at startup");
            }
        }
        log.info({ serverCount: enabledServers.rows.length }, "MCP client manager initialized");
    } catch {
        // mcp_servers table may not exist yet (pre-migration)
        log.info("MCP client manager initialized (no servers table yet)");
    }

    agent.setMcpManager(mcpManager);
    const mcpRouter = createMcpRouter(mcpManager, plugins, db);
    app.use("/api/mcp", requireAuth, mcpRouter);

    // ─── Agent Protocol A2A (optional) ─────────────────
    if (process.env.AGENT_API_KEY) {
        const agentProtocolRouter = createAgentProtocolRouter(agent, db, proofEngine);
        app.use("/api/agent", agentProtocolRouter);
        log.info("Agent-to-Agent protocol enabled");
    }

    // ─── Genome REST API (optional) ────────────────────
    const genome = agent.getGenome();
    const genomeMutator = agent.getGenomeMutator();
    if (genome && genomeMutator) {
        const abTesting = new ABTestingEngine(db, genome);
        const splicer = new GeneSplicer(provider, genome);
        genome.setABTesting(abTesting);
        splicer.setABTesting(abTesting);
        genomeMutator.setSplicer(splicer);
        const genomeRouter = createGenomeRouter(genome, genomeMutator, splicer, abTesting, db);
        app.use("/api/genome", requireAuth, genomeRouter);
        log.info("Genome evolution API enabled");
    }

    // ─── PGA Routes (optional) ─────────────────────────
    if (agent.getPGAGenome()) {
        const pgaRouter = createPGARouter(agent);
        app.use("/api/pga", requireAuth, pgaRouter);
        log.info("🧬 PGA API enabled (Luis Alfredo Velasquez Duran, 2025)");
    }

    // ─── Context Sentinel (optional) ───────────────────
    let sentinel: ContextSentinel | undefined;
    if (process.env.SENTINEL_ENABLED === "true") {
        sentinel = new ContextSentinel(db, {
            tickIntervalMs: parseInt(process.env.SENTINEL_TICK_INTERVAL_MS || "60000", 10),
            healthCheckIntervalMs: parseInt(process.env.SENTINEL_HEALTH_INTERVAL_MS || "300000", 10),
        });
        sentinel.start();
        log.info("Context sentinel started");
    }

    // ─── Proactive Engines ─────────────────────────────
    // Server-level proactive: appointment reminders + overdue invoices
    const proactive = new ProactiveEngine(db);
    setInterval(() => proactive.tick().catch(err =>
        logger.error({ err }, "Proactive tick error"),
    ), 60_000); // Every 60 seconds
    proactive.tick().catch(() => { }); // Initial tick

    // Cognition-level proactive: conversation pattern analysis + suggestions
    const cognitionConfig = loadCognitionConfig();
    const cognitionProactive = new CognitionProactiveEngine(provider, db, cognitionConfig);

    // Run cognition proactive analysis every 5 minutes for active users
    setInterval(async () => {
        try {
            const activeUsers = await db.query(
                `SELECT DISTINCT user_id FROM sessions
                 WHERE updated_at > NOW() - INTERVAL '1 hour' LIMIT 20`,
            );
            for (const row of activeUsers.rows) {
                // Respect per-user proactive preference
                try {
                    const userMeta = await db.query(
                        "SELECT metadata FROM users WHERE id = $1", [row.user_id],
                    );
                    const userCogPrefs = userMeta.rows[0]?.metadata?.cognitionPreferences;
                    const proactiveEnabled = userCogPrefs?.enableProactive ?? cognitionConfig.enableProactive;
                    if (!proactiveEnabled) continue;
                } catch { /* on error, fall through to run */ }

                // Build sentinel context if available
                const sentinelContext = sentinel
                    ? await sentinel.buildSentinelContext(row.user_id).catch(() => undefined)
                    : undefined;
                const suggestions = await cognitionProactive.detectOpportunities(row.user_id, sentinelContext);
                if (suggestions.length > 0) {
                    log.info({ userId: row.user_id, count: suggestions.length }, "Proactive suggestions generated");
                    eventBus.emit({
                        type: "proactive.suggestions",
                        userId: row.user_id,
                        suggestions,
                    });
                }
            }
        } catch (err) {
            logger.warn({ err }, "Cognition proactive tick failed");
        }
    }, 5 * 60_000); // Every 5 minutes

    // ─── MetaCognition Scheduler (daily per user) ────
    setInterval(async () => {
        try {
            const users = await db.query(
                `SELECT DISTINCT user_id FROM performance_log
                 WHERE created_at > NOW() - INTERVAL '7 days' LIMIT 50`,
            );
            for (const row of users.rows) {
                await agent.runMetaCognition(row.user_id);
            }
            if (users.rows.length > 0) {
                log.info({ userCount: users.rows.length }, "MetaCognition analysis completed");
            }
        } catch (err) {
            logger.warn({ err }, "MetaCognition scheduler failed");
        }
    }, 24 * 60 * 60_000); // Every 24 hours

    // ─── PGA Mutation Scheduler (daily per user) ─────
    if (agent.getPGAGenome()) {
        setInterval(async () => {
            try {
                const users = await db.query(
                    `SELECT DISTINCT user_id FROM introspection_log
                     WHERE created_at > NOW() - INTERVAL '7 days' LIMIT 50`,
                );
                let totalMutations = 0;
                for (const row of users.rows) {
                    const results = await agent.runPGAMutationCycle(row.user_id);
                    totalMutations += results.length;
                }
                if (totalMutations > 0) {
                    log.info({ userCount: users.rows.length, mutations: totalMutations }, "🧬 PGA mutation cycle completed");
                }
            } catch (err) {
                logger.warn({ err }, "PGA mutation scheduler failed");
            }
        }, 24 * 60 * 60_000); // Every 24 hours
    }

    // ─── WorkspaceLearning Scheduler (weekly) ────────
    setInterval(async () => {
        try {
            await agent.getWorkspaceLearning().aggregateInsights();
            log.info("WorkspaceLearning aggregation completed");
        } catch (err) {
            logger.warn({ err }, "WorkspaceLearning scheduler failed");
        }
    }, 7 * 24 * 60 * 60_000); // Every 7 days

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
        const notifResult = await db.query(
            `INSERT INTO notifications (user_id, category, type, title, body, severity)
             VALUES ($1, 'agent', 'reminder', 'Reminder', $2, 'info')
             RETURNING id, category, type, title, body, severity, is_read, created_at`,
            [reminder.userId, reminder.message],
        );
        if (notifResult.rows[0]) {
            eventBus.emit({
                type: "notification.created",
                notification: {
                    id: notifResult.rows[0].id,
                    userId: reminder.userId,
                    category: "agent",
                    type: "reminder",
                    title: "Reminder",
                    body: reminder.message,
                    severity: "info",
                    isRead: false,
                    createdAt: notifResult.rows[0].created_at,
                },
            });
        }
    });

    scheduler.start();

    // HTTP server + WebSocket
    const server = createHttpServer(app);

    // WebSocket origin validation (production only)
    const verifyClient = IS_PRODUCTION && process.env.CORS_ORIGINS
        ? (info: { origin: string; req: IncomingMessage }) => {
            const allowed = process.env.CORS_ORIGINS!.split(",").map(o => o.trim());
            if (!allowed.includes(info.origin)) {
                log.warn({ origin: info.origin }, "WebSocket origin rejected");
                return false;
            }
            return true;
        }
        : undefined;

    const wss = new WebSocketServer({
        server,
        path: "/ws",
        maxPayload: 600 * 1024, // 600KB max (vision frames can be ~50-100KB)
        ...(verifyClient ? { verifyClient } : {}),
    });

    // Track connected clients by session
    const clients = new Map<string, Set<WebSocket>>();
    // Track connected clients by userId (for user-scoped proactive events)
    const userClients = new Map<string, Set<WebSocket>>();
    // Track latest vision frame per session (in-memory only, never persisted)
    const visionFrames = new Map<string, Buffer>();

    // ─── EventBus wiring ──────────────────────────────────
    eventBus.use(loggingMiddleware);
    const unwsBridge = initWsBridge(clients, userClients);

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

    // ─── WebSocket (authenticated + hardened) ─────────────

    const WS_RATE_LIMIT = 30; // messages per minute per connection
    const WS_RATE_WINDOW = 60_000;
    const APPROVAL_TIMEOUT = 60_000; // 60 seconds to approve/deny

    // Pending approval requests: approvalId → full metadata (shared with REST route)
    const pendingApprovals = new Map<string, PendingApprovalEntry>();

    // Register REST approvals route (needs pendingApprovals reference)
    const approvalsRouter = createApprovalsRouter(pendingApprovals);
    app.use("/api/approvals", requireAuth, approvalsRouter);

    // Internal approval endpoints — for channel bots (Telegram, Discord, Slack, WhatsApp).
    // Uses X-Service-Token header instead of JWT for service-to-service auth.
    const ORBIS_SERVICE_TOKEN = process.env.ORBIS_SERVICE_TOKEN || process.env.JWT_SECRET || "";

    const requireServiceToken: express.RequestHandler = (req, res, next) => {
        const token = req.headers["x-service-token"] as string | undefined;
        if (!ORBIS_SERVICE_TOKEN || token !== ORBIS_SERVICE_TOKEN) {
            res.status(403).json({ error: "Invalid service token" });
            return;
        }
        next();
    };

    app.get("/api/internal/approvals/pending", requireServiceToken, (req, res) => {
        const userId = req.query.userId as string;
        if (!userId) { res.status(400).json({ error: "userId query parameter required" }); return; }
        const pending = Array.from(pendingApprovals.values())
            .filter(a => a.userId === userId)
            .map(a => ({
                id: a.id, sessionId: a.sessionId, toolName: a.toolName,
                toolArgs: a.toolArgs, riskLevel: a.riskLevel, createdAt: a.createdAt,
                expiresAt: a.createdAt + APPROVAL_TIMEOUT,
            }));
        res.json(pending);
    });

    app.post("/api/internal/approvals/:id/respond", requireServiceToken, express.json(), (req, res) => {
        const approvalId: string = String(req.params.id);
        const { approved } = req.body;
        const pending = pendingApprovals.get(approvalId);
        if (!pending) { res.status(404).json({ error: "Approval not found or expired" }); return; }
        clearTimeout(pending.timer);
        pendingApprovals.delete(approvalId);
        pending.resolve(!!approved);
        res.json({ approvalId, approved: !!approved });
    });

    wss.on("connection", (ws, req) => {
        const url = new URL(req.url || "/", `http://${req.headers.host}`);
        const sessionId = url.searchParams.get("session");
        if (!sessionId) { ws.close(4001, "Missing session"); return; }

        // WebSocket auth state — must authenticate via first message
        let wsUserId: string | null = null;
        let authTimeout: ReturnType<typeof setTimeout> | null = null;

        // Per-connection rate limiting
        let msgCount = 0;
        let rateResetAt = Date.now() + WS_RATE_WINDOW;

        // Auto-close if not authenticated within 10 seconds
        authTimeout = setTimeout(() => {
            if (!wsUserId) {
                ws.close(4001, "Authentication timeout");
            }
        }, 10_000);

        ws.on("close", () => {
            if (authTimeout) clearTimeout(authTimeout);
            clients.get(sessionId)?.delete(ws);
            if (clients.get(sessionId)?.size === 0) {
                clients.delete(sessionId);
                visionFrames.delete(sessionId);
            }
            // Remove from user-scoped tracking
            if (wsUserId) {
                userClients.get(wsUserId)?.delete(ws);
                if (userClients.get(wsUserId)?.size === 0) {
                    userClients.delete(wsUserId);
                }
            }
        });

        ws.on("message", async (raw) => {
            // Rate limit check
            const now = Date.now();
            if (now > rateResetAt) {
                msgCount = 0;
                rateResetAt = now + WS_RATE_WINDOW;
            }
            msgCount++;
            if (msgCount > WS_RATE_LIMIT) {
                ws.send(JSON.stringify({ type: "error", message: "Rate limit exceeded" }));
                return;
            }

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

                        // Session ownership verification
                        try {
                            const sessResult = await db.query(
                                "SELECT user_id FROM sessions WHERE id = $1",
                                [sessionId],
                            );
                            if (sessResult.rows.length > 0 && sessResult.rows[0].user_id !== userId) {
                                log.warn({ userId, sessionId }, "WebSocket session ownership mismatch");
                                ws.close(4003, "Session access denied");
                                return;
                            }
                        } catch {
                            // Fail-open: if check fails, allow connection
                        }

                        wsUserId = userId;
                        if (authTimeout) clearTimeout(authTimeout);

                        if (!clients.has(sessionId)) clients.set(sessionId, new Set());
                        clients.get(sessionId)!.add(ws);

                        // Track by userId for user-scoped proactive events
                        if (!userClients.has(userId)) userClients.set(userId, new Set());
                        userClients.get(userId)!.add(ws);

                        ws.send(JSON.stringify({ type: "auth", status: "ok" }));
                    } else {
                        ws.close(4001, "Authentication required");
                    }
                    return;
                }

                // ─── Vision Frame from client camera ──────────
                if (msg.type === "vision.frame") {
                    try {
                        const frameData = Buffer.from(msg.data, "base64");
                        if (frameData.length > 500 * 1024) {
                            ws.send(JSON.stringify({ type: "error", message: "Vision frame too large" }));
                            return;
                        }
                        visionFrames.set(sessionId, frameData);
                    } catch { /* ignore malformed frames */ }
                    return;
                }

                // ─── Tool Approval Response from client ──────────
                if (msg.type === "tool_approval") {
                    const { approvalId, approved } = msg;
                    const pending = pendingApprovals.get(approvalId);
                    if (pending) {
                        clearTimeout(pending.timer);
                        pendingApprovals.delete(approvalId);
                        pending.resolve(!!approved);
                        log.info({ approvalId, approved, sessionId }, "Tool approval response received");
                    }
                    return;
                }

                if (msg.type === "message") {
                    // Track approved tool categories during this message.
                    // When the user approves ANY desktop_* tool, ALL desktop_* tools
                    // are auto-approved for the rest of this request. Same for email_*, etc.
                    // This prevents asking permission for every keystroke in a multi-step workflow.
                    const approvedCategories = new Set<string>();

                    function getToolCategory(name: string): string {
                        const prefix = name.split("_")[0]; // "desktop", "email", "browser", etc.
                        return prefix;
                    }

                    agent.setApprovalHandler(async (toolName, toolArgs) => {
                        const category = getToolCategory(toolName);

                        // If this category was already approved, auto-approve
                        if (approvedCategories.has(category)) {
                            return true;
                        }

                        const approvalId = `appr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                        const toolDef = plugins.getTool(toolName);
                        const riskLevel = toolDef?.riskLevel || "high";

                        const approvalRequestedAt = Date.now();
                        return new Promise<boolean>((resolve) => {
                            const timer = setTimeout(() => {
                                pendingApprovals.delete(approvalId);
                                resolve(false);
                                log.warn({ approvalId, toolName, sessionId }, "Tool approval timed out");
                                // Record timeout as denial in trust system
                                if (adaptiveGate.isEnabled() && wsUserId) {
                                    adaptiveGate.recordUserDecision(
                                        wsUserId, toolName, toolDef?.category || "utility",
                                        riskLevel as string, false, sessionId, undefined,
                                        Date.now() - approvalRequestedAt,
                                    ).catch(err => log.warn({ err }, "Trust recording failed (timeout)"));
                                }
                            }, APPROVAL_TIMEOUT);

                            pendingApprovals.set(approvalId, {
                                id: approvalId,
                                userId: wsUserId!,
                                sessionId,
                                toolName,
                                toolArgs,
                                riskLevel: riskLevel as string,
                                createdAt: Date.now(),
                                resolve: (approved: boolean) => {
                                    if (approved) {
                                        // Approve the entire category (all desktop_*, all email_*, etc.)
                                        approvedCategories.add(category);
                                    }
                                    // Execution proof for approval events
                                    if (proofEngine?.isEnabled() && wsUserId) {
                                        proofEngine.createApprovalProof(
                                            wsUserId, sessionId, toolName,
                                            approved, riskLevel,
                                        );
                                    }
                                    // Record decision in adaptive trust system
                                    if (adaptiveGate.isEnabled() && wsUserId) {
                                        adaptiveGate.recordUserDecision(
                                            wsUserId, toolName, toolDef?.category || "utility",
                                            riskLevel as string, approved, sessionId, undefined,
                                            Date.now() - approvalRequestedAt,
                                        ).catch(err => log.warn({ err }, "Trust recording failed"));
                                    }
                                    resolve(approved);
                                }, timer
                            });

                            broadcast(sessionId, {
                                type: "tool.approval_required",
                                sessionId,
                                approvalId,
                                toolName,
                                toolArgs,
                                riskLevel,
                            });
                        });
                    });

                    try {
                        // Signal stream start
                        ws.send(JSON.stringify({ type: "stream.start" }));

                        // Get latest vision frame for this session (if camera is active)
                        const visionFrame = visionFrames.get(sessionId);

                        const result = await agent.processMessage(
                            sessionId,
                            wsUserId,
                            msg.content,
                            (msg.channel as SessionChannel) || "web",
                            (event) => broadcast(sessionId, event),
                            // Text streaming callback
                            (text: string) => {
                                if (ws.readyState === WebSocket.OPEN) {
                                    ws.send(JSON.stringify({ type: "stream.delta", text }));
                                }
                            },
                            visionFrame,
                        );

                        // Signal stream end + send full response for metadata
                        ws.send(JSON.stringify({ type: "stream.end" }));
                        ws.send(JSON.stringify({ type: "response", content: result }));
                    } finally {
                        agent.clearApprovalHandler();
                    }
                }
            } catch (err) {
                const errorMsg = IS_PRODUCTION ? "Processing error" : (err as Error).message;
                ws.send(JSON.stringify({ type: "error", message: errorMsg }));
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
            if (msg.includes("Registration closed")) {
                res.status(403).json({ error: msg });
            } else if (msg.includes("already registered")) {
                res.status(409).json({ error: msg });
            } else {
                res.status(500).json(safeError(err));
            }
        }
    });

    app.post("/api/auth/login", rateLimit, async (req, res) => {
        try {
            const { email, password } = req.body;
            if (!email || !password) {
                res.status(400).json({ error: "Email and password are required" });
                return;
            }

            // Brute force check
            const ip = req.ip || "unknown";
            const attempt = await loginGuard.checkAttempt(email, ip);
            if (!attempt.allowed) {
                res.status(429).json({
                    error: "Too many login attempts. Please try again later.",
                    retryAfter: attempt.retryAfter,
                });
                return;
            }

            let result;
            try {
                result = await auth.login(email, password);
            } catch (loginErr) {
                // Record failed attempt
                await loginGuard.recordFailure(email, ip);
                res.status(401).json({ error: (loginErr as Error).message });
                return;
            }

            // Record success (clears failed attempt count)
            await loginGuard.recordSuccess(email, ip);

            // Set refresh token as httpOnly cookie (immune to XSS)
            res.cookie(REFRESH_TOKEN_COOKIE, result.tokens.refreshToken, {
                httpOnly: true,
                secure: IS_PRODUCTION,
                sameSite: "strict",
                maxAge: REFRESH_TOKEN_MAX_AGE,
                path: "/api/auth",
            });

            res.json(result);
        } catch (err) {
            res.status(500).json(safeError(err));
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
            res.status(401).json({ error: "Invalid or expired refresh token" });
        }
    });

    app.post("/api/auth/logout", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            await auth.revokeAll(req.userId!);
            res.clearCookie(REFRESH_TOKEN_COOKIE, { path: "/api/auth" });
            res.json({ message: "Logged out successfully" });
        } catch (err) {
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
        }
    });

    // ─── Health (public) ────────────────────────────────

    const healthHandler = async (_req: any, res: any) => {
        let dbOk = false;
        try {
            await db.query("SELECT 1");
            dbOk = true;
        } catch { /* db down */ }

        const status = dbOk ? "ok" : "degraded";
        const code = dbOk ? 200 : 503;

        const healthPayload: Record<string, unknown> = {
            status,
            version: "0.2.0",
            provider: provider.name,
            model: provider.model,
            plugins: plugins.listTools().length,
            scheduler: "active",
            database: dbOk ? "connected" : "disconnected",
            uptime: Math.floor(process.uptime()),
        };

        // Include provider health when using rotator
        if ("getHealthStatus" in provider) {
            healthPayload.providerHealth = (provider as any).getHealthStatus();
        }

        res.status(code).json(healthPayload);
    };
    app.get("/health", healthHandler);
    app.get("/api/health", healthHandler);

    // ─── Protected API Routes ───────────────────────────

    app.get("/api/sessions", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const limit = Math.min(parseInt(req.query.limit as string || "50", 10), 100);
            const result = await db.query(
                `SELECT s.id, s.channel, s.status, s.created_at, s.updated_at,
                        (SELECT content::text
                         FROM messages m
                         WHERE m.session_id = s.id AND m.role = 'user'
                         ORDER BY m.created_at ASC LIMIT 1
                        ) as first_message
                 FROM sessions s
                 WHERE s.user_id = $1 AND s.status != 'cancelled'
                   AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id)
                 ORDER BY s.updated_at DESC
                 LIMIT $2`,
                [req.userId!, limit],
            );

            const sessions = result.rows.map((row: any) => {
                let title = "New chat";
                if (row.first_message) {
                    try {
                        // content is JSONB — could be a JSON string or raw text
                        const parsed = typeof row.first_message === "string" && row.first_message.startsWith('"')
                            ? JSON.parse(row.first_message)
                            : row.first_message;
                        const text = typeof parsed === "string" ? parsed : String(parsed);
                        title = text.length > 60 ? text.substring(0, 60) + "..." : text;
                    } catch {
                        title = row.first_message.substring(0, 60);
                    }
                }
                return {
                    id: row.id,
                    channel: row.channel,
                    status: row.status,
                    title,
                    createdAt: row.created_at,
                    updatedAt: row.updated_at,
                };
            });

            res.json(sessions);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    app.post("/api/sessions", requireAuth, rateLimit, async (req: AuthenticatedRequest, res) => {
        try {
            const { channel } = req.body;
            const session = await agent.createSession(req.userId!, channel || "api");
            res.json(session);
        } catch (err) {
            res.status(500).json(safeError(err));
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

            // Verify session exists and belongs to this user
            const session = await db.query(
                "SELECT id, user_id FROM sessions WHERE id = $1",
                [sessionId],
            );
            if (session.rows.length === 0) {
                res.status(404).json({ error: "Session not found" });
                return;
            }
            if (session.rows[0].user_id !== req.userId) {
                res.status(403).json({ error: "Access denied" });
                return;
            }

            // Set up approval handler for REST — tools requiring approval
            // create entries in pendingApprovals; the REST client polls
            // GET /api/approvals/pending and responds via POST /api/approvals/:id/respond.
            const approvedCategories = new Set<string>();

            function getToolCategory(name: string): string {
                return name.split("_")[0];
            }

            agent.setApprovalHandler(async (toolName, toolArgs) => {
                const category = getToolCategory(toolName);
                if (approvedCategories.has(category)) return true;

                const approvalId = `appr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                const toolDef = plugins.getTool(toolName);
                const riskLevel = toolDef?.riskLevel || "high";

                return new Promise<boolean>((resolve) => {
                    const timer = setTimeout(() => {
                        pendingApprovals.delete(approvalId);
                        resolve(false);
                        log.warn({ approvalId, toolName, sessionId }, "REST tool approval timed out");
                    }, APPROVAL_TIMEOUT);

                    pendingApprovals.set(approvalId, {
                        id: approvalId,
                        userId: req.userId!,
                        sessionId,
                        toolName,
                        toolArgs,
                        riskLevel: riskLevel as string,
                        createdAt: Date.now(),
                        resolve: (approved: boolean) => {
                            if (approved) approvedCategories.add(category);
                            resolve(approved);
                        },
                        timer,
                    });
                });
            });

            try {
                const result = await agent.processMessage(
                    sessionId,
                    req.userId!,
                    content,
                    "api",
                );
                res.json({ response: result });
            } finally {
                agent.clearApprovalHandler();
            }
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    app.get("/api/sessions/:id/messages", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const sessionId = req.params.id as string;
            // Verify ownership
            const session = await db.query(
                "SELECT user_id FROM sessions WHERE id = $1",
                [sessionId],
            );
            if (session.rows.length === 0 || session.rows[0].user_id !== req.userId) {
                res.status(404).json({ error: "Session not found" });
                return;
            }
            const messages = await agent.getHistory(sessionId);
            res.json(messages);
        } catch (err) {
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
        }
    });

    // ─── Knowledge Base ──────────────────────────────────

    const kbUpload = multer({
        dest: "uploads/",
        limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
        fileFilter: (_req, file, cb) => {
            const allowed = [
                "application/pdf", "text/plain", "text/markdown", "text/csv",
                "application/json", "text/x-markdown",
            ];
            // Also allow by extension for browsers that don't set MIME correctly
            const ext = file.originalname.split(".").pop()?.toLowerCase();
            if (allowed.includes(file.mimetype) || ["pdf", "txt", "md", "csv", "json"].includes(ext || "")) {
                cb(null, true);
            } else {
                cb(new Error("Unsupported file type. Accepted: PDF, TXT, MD, CSV, JSON"));
            }
        },
    });

    app.get("/api/knowledge", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const docs = await knowledgeBase.listDocuments(req.userId!);
            res.json(docs);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    app.post("/api/knowledge/upload", requireAuth, kbUpload.single("file"), async (req: AuthenticatedRequest, res) => {
        try {
            const file = (req as any).file;
            if (!file) {
                res.status(400).json({ error: "No file uploaded" });
                return;
            }

            const docId = await knowledgeBase.addDocument(
                req.userId!,
                file.path,
                file.originalname,
                file.mimetype,
                file.size,
            );

            res.json({ id: docId, filename: file.originalname });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    app.delete("/api/knowledge/:id", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            await knowledgeBase.deleteDocument(req.params.id as string, req.userId!);
            res.json({ ok: true });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    app.get("/api/knowledge/search", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const query = req.query.q as string;
            if (!query) {
                res.status(400).json({ error: "Query parameter 'q' is required" });
                return;
            }
            const results = await knowledgeBase.search(query, req.userId!);
            res.json(results);
        } catch (err) {
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
        }
    });

    // ─── Generic User Preferences (cognition, voice, vision, security) ────

    const ALLOWED_PREF_KEYS = ["cognitionPreferences", "voicePreferences", "visionPreferences", "securityPreferences"] as const;
    type PrefKey = typeof ALLOWED_PREF_KEYS[number];

    for (const prefKey of ALLOWED_PREF_KEYS) {
        const route = `/api/preferences/${prefKey.replace("Preferences", "")}`;

        app.get(route, requireAuth, async (req: AuthenticatedRequest, res) => {
            try {
                const result = await db.query("SELECT metadata FROM users WHERE id = $1", [req.userId!]);
                res.json(result.rows[0]?.metadata?.[prefKey] || {});
            } catch (err) {
                res.status(500).json(safeError(err));
            }
        });

        app.put(route, requireAuth, async (req: AuthenticatedRequest, res) => {
            try {
                const prefs = req.body || {};
                await db.query(
                    `UPDATE users SET metadata = jsonb_set(
                        COALESCE(metadata, '{}'::jsonb), $1::text[], $2::jsonb
                    ), updated_at = NOW() WHERE id = $3`,
                    [`{${prefKey}}`, JSON.stringify(prefs), req.userId!],
                );
                res.json(prefs);
            } catch (err) {
                log.error({ err, prefKey }, "Failed to save preferences");
                res.status(500).json(safeError(err));
            }
        });
    }

    // ─── Integrations Status ────────────────────────────

    app.get("/api/integrations/status", requireAuth, async (req: AuthenticatedRequest, res) => {
        // Check DB-stored tokens alongside env vars
        let dbTokens: Record<string, Record<string, string>> = {};
        try {
            const result = await db.query("SELECT metadata FROM users WHERE id = $1", [req.userId!]);
            dbTokens = result.rows[0]?.metadata?.integrationTokens || {};
        } catch { /* ignore */ }

        const hasToken = (intgId: string, key: string): boolean =>
            !!process.env[key] || !!(dbTokens[intgId]?.[key]);

        const integrations = [
            {
                id: "whatsapp",
                name: "WhatsApp",
                package: "@orbis/whatsapp",
                startCmd: "npm run whatsapp",
                configured: true, // WhatsApp uses QR pairing via Baileys — no API key needed
                envVars: [
                    { key: "WHATSAPP_AUTH_DIR", set: !!process.env.WHATSAPP_AUTH_DIR, required: false },
                ],
                setupSteps: [
                    "Ejecuta: npm run whatsapp",
                    "Escanea el codigo QR con WhatsApp en tu telefono",
                    "La sesion se guarda automaticamente en ./whatsapp-auth/",
                ],
                features: ["Mensajes de texto", "Mensajes de voz (STT)", "Sesiones por contacto", "Auto-reconexion"],
            },
            {
                id: "discord",
                name: "Discord",
                package: "@orbis/discord",
                startCmd: "npm run discord",
                configured: hasToken("discord", "DISCORD_BOT_TOKEN"),
                envVars: [
                    { key: "DISCORD_BOT_TOKEN", set: hasToken("discord", "DISCORD_BOT_TOKEN"), required: true },
                    { key: "DISCORD_CLIENT_ID", set: hasToken("discord", "DISCORD_CLIENT_ID"), required: false },
                ],
                setupSteps: [
                    "Sigue la guia de configuracion abajo",
                    "Pega tu Bot Token en el campo de Tokens de Acceso",
                    "Ejecuta: npm run discord",
                ],
                features: ["DMs y menciones", "Slash commands: /ask, /tools, /reset", "Sesiones por thread", "Typing indicator"],
            },
            {
                id: "slack",
                name: "Slack",
                package: "@orbis/slack",
                startCmd: "npm run slack",
                configured: hasToken("slack", "SLACK_BOT_TOKEN"),
                envVars: [
                    { key: "SLACK_BOT_TOKEN", set: hasToken("slack", "SLACK_BOT_TOKEN"), required: true },
                    { key: "SLACK_APP_TOKEN", set: hasToken("slack", "SLACK_APP_TOKEN"), required: false },
                    { key: "SLACK_SIGNING_SECRET", set: hasToken("slack", "SLACK_SIGNING_SECRET"), required: false },
                ],
                setupSteps: [
                    "Sigue la guia de configuracion abajo",
                    "Pega tus tokens en los campos de Tokens de Acceso",
                    "Ejecuta: npm run slack",
                ],
                features: ["DMs y @menciones", "Slash commands: /orbis, /orbis-tools", "Respuestas en threads", "Socket Mode"],
            },
            {
                id: "telegram",
                name: "Telegram",
                package: "@orbis/voice",
                startCmd: "npm run voice",
                configured: hasToken("telegram", "TELEGRAM_BOT_TOKEN"),
                envVars: [
                    { key: "TELEGRAM_BOT_TOKEN", set: hasToken("telegram", "TELEGRAM_BOT_TOKEN"), required: true },
                ],
                setupSteps: [
                    "Sigue la guia de configuracion abajo",
                    "Pega tu Bot Token en el campo de Tokens de Acceso",
                    "Ejecuta: npm run voice",
                ],
                features: ["Mensajes de texto", "Mensajes de voz", "Sesiones por chat"],
            },
            {
                id: "imessage",
                name: "iMessage",
                package: "@orbis/imessage",
                startCmd: "npm run imessage",
                configured: true, // macOS only — polls chat.db, sends via AppleScript
                envVars: [],
                setupSteps: [
                    "Solo funciona en macOS",
                    "Otorga Full Disk Access a tu terminal en System Settings > Privacy",
                    "Ejecuta: npm run imessage",
                ],
                features: ["Lectura de iMessages (SQLite)", "Envio via AppleScript", "Sesiones por contacto"],
            },
            {
                id: "signal",
                name: "Signal",
                package: "@orbis/signal",
                startCmd: "npm run signal",
                configured: hasToken("signal", "SIGNAL_PHONE_NUMBER"),
                envVars: [
                    { key: "SIGNAL_CLI_URL", set: !!process.env.SIGNAL_CLI_URL, required: true },
                    { key: "SIGNAL_PHONE_NUMBER", set: hasToken("signal", "SIGNAL_PHONE_NUMBER"), required: true },
                ],
                setupSteps: [
                    "Inicia el contenedor: docker run -p 8080:8080 bbernhard/signal-cli-rest-api",
                    "Vincula tu numero via QR",
                    "Configura SIGNAL_CLI_URL y SIGNAL_PHONE_NUMBER",
                    "Ejecuta: npm run signal",
                ],
                features: ["Mensajes cifrados E2E", "Sesiones por contacto", "Auto-polling"],
            },
            {
                id: "teams",
                name: "Microsoft Teams",
                package: "@orbis/teams",
                startCmd: "npm run teams",
                configured: hasToken("teams", "TEAMS_APP_ID"),
                envVars: [
                    { key: "TEAMS_APP_ID", set: hasToken("teams", "TEAMS_APP_ID"), required: true },
                    { key: "TEAMS_APP_PASSWORD", set: hasToken("teams", "TEAMS_APP_PASSWORD"), required: true },
                ],
                setupSteps: [
                    "Registra una app en Azure AD",
                    "Crea un Bot Framework registration",
                    "Configura TEAMS_APP_ID y TEAMS_APP_PASSWORD",
                    "Ejecuta: npm run teams",
                ],
                features: ["Mensajes directos", "Menciones en canales", "Typing indicator", "Enterprise SSO"],
            },
        ];

        res.json(integrations);
    });

    // ─── Integration Token Config (save/load from DB) ───

    app.get("/api/integrations/config", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const result = await db.query("SELECT metadata FROM users WHERE id = $1", [req.userId!]);
            const tokens = result.rows[0]?.metadata?.integrationTokens || {};
            // Mask token values for security (show first 8 chars + ...)
            const masked: Record<string, Record<string, string>> = {};
            for (const [intgId, vars] of Object.entries(tokens)) {
                masked[intgId] = {};
                for (const [key, val] of Object.entries(vars as Record<string, string>)) {
                    masked[intgId][key] = val ? val.substring(0, 8) + "..." : "";
                }
            }
            res.json(masked);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    app.put("/api/integrations/config/:integrationId", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const integrationId = req.params.integrationId as string;
            const allowedIds = ["whatsapp", "discord", "slack", "telegram", "imessage", "signal", "teams"];
            if (!allowedIds.includes(integrationId)) {
                res.status(400).json({ error: "Invalid integration ID" });
                return;
            }
            const tokens: Record<string, string> = {};
            for (const [key, val] of Object.entries(req.body || {})) {
                if (typeof val === "string" && val.trim()) {
                    tokens[key] = val.trim();
                }
            }

            // Merge with existing tokens (preserve other integrations)
            const existing = await db.query("SELECT metadata FROM users WHERE id = $1", [req.userId!]);
            const currentTokens: Record<string, Record<string, string>> = existing.rows[0]?.metadata?.integrationTokens || {};
            currentTokens[integrationId] = tokens;

            await db.query(
                `UPDATE users SET metadata = jsonb_set(
                    COALESCE(metadata, '{}'::jsonb), '{integrationTokens}', $1::jsonb
                ), updated_at = NOW() WHERE id = $2`,
                [JSON.stringify(currentTokens), req.userId!],
            );
            res.json({ success: true, integration: integrationId });
        } catch (err) {
            log.error({ err }, "Failed to save integration tokens");
            res.status(500).json(safeError(err));
        }
    });

    // Internal endpoint — integration packages call this on startup (localhost only)
    app.get("/api/internal/integration-config/:integrationId", (req, res) => {
        const ip = req.ip || req.socket.remoteAddress || "";
        const isLocal = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip);
        if (!isLocal) {
            res.status(403).json({ error: "Internal endpoint — localhost only" });
            return;
        }
        const integrationId = req.params.integrationId as string;
        // Find first user that has tokens configured for this integration
        db.query(
            `SELECT metadata->'integrationTokens'->$1 AS tokens
             FROM users WHERE metadata->'integrationTokens'->$1 IS NOT NULL LIMIT 1`,
            [integrationId],
        ).then(result => {
            const tokens = result.rows[0]?.tokens || {};
            res.json(tokens);
        }).catch(err => {
            res.status(500).json(safeError(err));
        });
    });

    // ─── Scheduler REST API ─────────────────────────────

    app.get("/api/scheduler/tasks", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const tasks = await scheduler.listTasks(req.userId!, req.query.status as string);
            res.json(tasks);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    app.get("/api/scheduler/reminders", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            const reminders = await scheduler.listReminders(req.userId!);
            res.json(reminders);
        } catch (err) {
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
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
            const detail = IS_PRODUCTION ? "Connection failed" : (err as Error).message;
            res.status(400).json({ success: false, error: `SMTP verification failed: ${detail}` });
        }
    });

    app.delete("/api/email/config", requireAuth, async (req: AuthenticatedRequest, res) => {
        try {
            await emailConfigService.delete(req.userId!);
            res.json({ message: "Email configuration deleted" });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── n8n Webhook Receiver ─────────────────────────────
    // Receives callbacks from n8n workflows (e.g. workflow completed, errors, data push)

    app.post("/api/n8n/webhook", async (req, res) => {
        try {
            const { event, workflowId, workflowName, executionId, data, userId } = req.body;

            log.info({ event, workflowId, executionId }, "n8n webhook received");

            if (userId) {
                // Push notification to the user if we have their ID
                const title = event === "workflow.error"
                    ? `Workflow Error: ${workflowName || workflowId}`
                    : `Workflow: ${workflowName || workflowId}`;
                const body = event === "workflow.error"
                    ? `Execution ${executionId} failed. Check n8n for details.`
                    : data?.message || `Execution ${executionId} completed.`;
                const severity = event === "workflow.error" ? "warning" : "info";

                const notifResult = await db.query(
                    `INSERT INTO notifications (user_id, category, type, title, body, severity, metadata)
                     VALUES ($1, 'automation', $2, $3, $4, $5, $6)
                     RETURNING id, category, type, title, body, severity, is_read, created_at`,
                    [userId, event || "n8n.webhook", title, body, severity, JSON.stringify({ workflowId, executionId, data })],
                );

                if (notifResult.rows[0]) {
                    eventBus.emit({
                        type: "notification.created",
                        notification: {
                            id: notifResult.rows[0].id,
                            userId,
                            category: "automation",
                            type: event || "n8n.webhook",
                            title,
                            body,
                            severity,
                            isRead: false,
                            createdAt: notifResult.rows[0].created_at,
                        },
                    });
                }
            }

            res.json({ received: true });
        } catch (err) {
            log.error({ err }, "n8n webhook processing error");
            res.status(500).json(safeError(err));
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
            res.status(500).json(safeError(err));
        }
    });

    // ─── Global Error Handler ────────────────────────────

    app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        log.error({ err }, "Unhandled error");
        res.status(500).json(safeError(err));
    });

    // ─── Start Server ───────────────────────────────────

    server.listen(PORT, HOST, () => {
        logger.info({
            host: HOST,
            port: PORT,
            provider: provider.name,
            model: provider.model,
            plugins: plugins.listTools().length,
        }, `Orbis core server started on ${HOST}:${PORT}`);
    });

    // ─── Graceful Shutdown ──────────────────────────────

    async function shutdown(signal: string) {
        logger.info({ signal }, "Shutting down gracefully");

        scheduler.stop();
        unwsBridge();

        // Stop sentinel daemon
        if (sentinel) sentinel.stop();

        // Flush execution proofs buffer
        if (proofEngine) await proofEngine.shutdown().catch(() => { });

        // Flush decision ledger buffer
        if (ledger.isEnabled()) await ledger.shutdown().catch(() => { });

        // Close WebSocket connections
        for (const [, sockets] of clients) {
            for (const ws of sockets) {
                ws.close(1001, "Server shutting down");
            }
        }
        wss.close();

        // Disconnect MCP servers
        await mcpManager.disconnectAll().catch(() => { });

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
const entry = process.argv[1] || "";
const isMain = entry.endsWith("index.js") || entry.endsWith("server.js")
    || entry.endsWith("index.ts") || entry.endsWith("server.ts");
if (isMain) {
    createServer();
}
