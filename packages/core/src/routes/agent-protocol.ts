/**
 * Agent Protocol Router — A2A communication endpoints.
 *
 * Allows other agents to invoke Orbis and discover its capabilities.
 * Authentication via X-Agent-Key header (separate from JWT user auth).
 *
 * Endpoints:
 *   POST /api/agent/invoke       — Receive task from another agent
 *   GET  /api/agent/status       — Health check for other agents
 *   GET  /api/agent/capabilities — List tools, skills, channels
 */

import { Router, type Request, type Response, type NextFunction } from "express";
import type { OrbisAgent } from "../agent/agent.js";
import type { ExecutionProofEngine } from "../security/execution-proofs.js";
import type { DatabaseClient } from "../db/client.js";
import { randomUUID } from "crypto";

export interface AgentInvokeRequest {
    task: string;
    context?: Record<string, unknown>;
    callbackUrl?: string;
    agentId?: string;
    correlationId?: string;
    timeout?: number;
}

/** Middleware: validate agent API key */
function requireAgentKey(req: Request, res: Response, next: NextFunction): void {
    const apiKey = (req.headers["x-agent-key"] as string)
        || req.headers.authorization?.replace("Bearer ", "");

    const expected = process.env.AGENT_API_KEY;
    if (!expected || !apiKey || apiKey !== expected) {
        res.status(401).json({ error: "Invalid or missing agent API key" });
        return;
    }
    next();
}

export function createAgentProtocolRouter(
    agent: OrbisAgent,
    db: DatabaseClient,
    proofEngine?: ExecutionProofEngine,
): Router {
    const router = Router();

    // All endpoints require agent API key
    router.use(requireAgentKey);

    // POST /api/agent/invoke — receive task from another agent
    router.post("/invoke", async (req: Request, res: Response) => {
        const request = req.body as AgentInvokeRequest;
        const start = Date.now();

        if (!request.task || typeof request.task !== "string") {
            res.status(400).json({ error: "Missing required field: task" });
            return;
        }

        const correlationId = request.correlationId
            || `cor_${randomUUID().replace(/-/g, "").substring(0, 16)}`;
        const callerAgentId = request.agentId || "unknown";

        try {
            const result = await agent.processAgentTask(
                request.task,
                callerAgentId,
                correlationId,
            );

            const durationMs = Date.now() - start;

            // Create execution proof for the A2A interaction
            let executionProof: { proofHash: string; previousHash: string; timestamp: string } | undefined;
            if (proofEngine?.isEnabled()) {
                const proof = proofEngine.createProof(
                    "system_agent",
                    result.sessionId,
                    "agent_invoke",
                    { task: request.task.substring(0, 500), callerAgentId },
                    { response: result.response.substring(0, 500) },
                    "low",
                    durationMs,
                );
                if (proof) {
                    executionProof = {
                        proofHash: proof.proofHash,
                        previousHash: proof.previousHash,
                        timestamp: proof.createdAt.toISOString(),
                    };
                }
            }

            res.json({
                success: true,
                response: result.response,
                correlationId,
                executionProof,
                metadata: {
                    durationMs,
                    toolsUsed: result.toolsUsed,
                    sessionId: result.sessionId,
                },
            });
        } catch (err) {
            res.status(500).json({
                success: false,
                error: (err as Error).message,
                correlationId,
                metadata: { durationMs: Date.now() - start },
            });
        }
    });

    // GET /api/agent/status — health check
    router.get("/status", async (_req: Request, res: Response) => {
        try {
            await db.query("SELECT 1");
            res.json({
                status: "healthy",
                agent: "orbis",
                version: "0.1.0",
                timestamp: new Date().toISOString(),
            });
        } catch {
            res.status(503).json({ status: "unhealthy" });
        }
    });

    // GET /api/agent/capabilities — list what this agent can do
    router.get("/capabilities", async (_req: Request, res: Response) => {
        try {
            // Get registered tools from the plugin manager
            const toolsResult = await db.query(
                `SELECT DISTINCT tool_name FROM audit_log
                 ORDER BY tool_name LIMIT 50`,
            ).catch(() => ({ rows: [] }));

            const tools = toolsResult.rows.map((r: any) => r.tool_name);

            res.json({
                agent: "orbis",
                capabilities: [
                    "text_chat",
                    "tool_execution",
                    "skill_loading",
                    "memory_management",
                    "knowledge_graph",
                    "task_planning",
                    "code_execution",
                ],
                tools,
                channels: ["web", "voice", "telegram", "discord", "whatsapp", "slack", "api"],
                protocols: ["a2a-v1"],
            });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    return router;
}
