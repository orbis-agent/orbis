/**
 * Multi-Agent Routes — REST API for multi-agent orchestration.
 *
 * Endpoints:
 * - POST /api/multi-agent/execute   — Start a multi-agent task
 * - GET  /api/multi-agent/sessions/:id — Get session details
 */

import { Router } from "express";
import type { AuthenticatedRequest } from "../auth/auth.js";
import type { MultiAgentOrchestrator } from "../agent/multi-agent.js";

export function createMultiAgentRouter(
    orchestrator: MultiAgentOrchestrator,
): Router {
    const router = Router();

    // POST /api/multi-agent/execute — start a multi-agent task
    router.post("/execute", async (req: AuthenticatedRequest, res) => {
        const userId = req.userId!;
        const { goal, maxRounds } = req.body;

        if (!goal || typeof goal !== "string") {
            res.status(400).json({ error: "goal is required" });
            return;
        }

        try {
            const { response, session } = await orchestrator.execute(
                userId,
                goal,
                maxRounds || 5,
            );

            res.json({
                sessionId: session.id,
                response,
                agents: session.agents.map(a => ({
                    id: a.id,
                    name: a.name,
                    role: a.role,
                })),
                messageCount: session.messages.length,
                status: session.status,
            });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/multi-agent/sessions/:id — get session details
    router.get("/sessions/:id", (req: AuthenticatedRequest, res) => {
        const sessionId: string = String(req.params.id);
        const session = orchestrator.getSession(sessionId);

        if (!session) {
            res.status(404).json({ error: "Session not found" });
            return;
        }

        res.json({
            id: session.id,
            goal: session.goal,
            status: session.status,
            agents: session.agents,
            messages: session.messages.map(m => ({
                fromAgent: m.fromAgent,
                toAgent: m.toAgent,
                content: m.content.substring(0, 500),
                type: m.type,
                correlationId: m.correlationId,
                timestamp: m.timestamp,
            })),
            createdAt: session.createdAt,
        });
    });

    return router;
}
