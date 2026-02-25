/**
 * Proofs Router — REST API for execution proof verification.
 *
 * Endpoints:
 *   GET /api/proofs/:sessionId       — List proofs for a session
 *   GET /api/proofs/:sessionId/verify — Verify chain integrity
 *   GET /api/proofs/user/verify       — Verify user's full chain
 */

import { Router } from "express";
import type { AuthenticatedRequest } from "../auth/auth.js";
import type { ExecutionProofEngine } from "../security/execution-proofs.js";

export function createProofsRouter(proofEngine: ExecutionProofEngine): Router {
    const router = Router();

    // GET /api/proofs/user/verify — verify entire user chain
    // (must be before /:sessionId to avoid route conflict)
    router.get("/user/verify", async (req: AuthenticatedRequest, res) => {
        try {
            const userId = req.userId!;
            const limit = parseInt(req.query.limit as string) || 1000;
            const verification = await proofEngine.verifyUserChain(userId, limit);
            res.json(verification);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/proofs/:sessionId — list proofs for a session
    router.get("/:sessionId", async (req: AuthenticatedRequest, res) => {
        try {
            const sessionId = req.params.sessionId as string;
            const proofs = await proofEngine.listProofs(sessionId);
            res.json({ proofs, count: proofs.length });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/proofs/:sessionId/verify — verify chain integrity for a session
    router.get("/:sessionId/verify", async (req: AuthenticatedRequest, res) => {
        try {
            const sessionId = req.params.sessionId as string;
            const verification = await proofEngine.verifyChain(sessionId);
            res.json(verification);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    return router;
}
