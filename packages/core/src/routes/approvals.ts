/**
 * Approval Routes — REST API for managing tool approval requests.
 *
 * Enables external channels (Telegram, Discord, Slack, WhatsApp) and REST clients
 * to view and respond to pending tool approvals that would otherwise be blocked.
 *
 * Endpoints:
 * - GET  /api/approvals/pending         — List pending approvals for the user
 * - POST /api/approvals/:id/respond     — Approve or deny a pending request
 */

import { Router } from "express";
import type { AuthenticatedRequest } from "../auth/auth.js";

export interface PendingApprovalEntry {
    id: string;
    userId: string;
    sessionId: string;
    toolName: string;
    toolArgs: Record<string, unknown>;
    riskLevel: string;
    createdAt: number;
    resolve: (approved: boolean) => void;
    timer: ReturnType<typeof setTimeout>;
}

export function createApprovalsRouter(
    pendingApprovals: Map<string, PendingApprovalEntry>,
): Router {
    const router = Router();

    // GET /api/approvals/pending — list pending approvals for the authenticated user
    router.get("/pending", (req: AuthenticatedRequest, res) => {
        const userId = req.userId!;
        const pending = Array.from(pendingApprovals.values())
            .filter(a => a.userId === userId)
            .map(a => ({
                id: a.id,
                sessionId: a.sessionId,
                toolName: a.toolName,
                toolArgs: a.toolArgs,
                riskLevel: a.riskLevel,
                createdAt: a.createdAt,
                expiresAt: a.createdAt + 60_000,
            }));
        res.json(pending);
    });

    // POST /api/approvals/:id/respond — approve or deny
    router.post("/:id/respond", (req: AuthenticatedRequest, res) => {
        const approvalId: string = String(req.params.id);
        const { approved } = req.body;
        const pending = pendingApprovals.get(approvalId);

        if (!pending) {
            res.status(404).json({ error: "Approval not found or expired" });
            return;
        }
        if (pending.userId !== req.userId) {
            res.status(403).json({ error: "Access denied" });
            return;
        }

        clearTimeout(pending.timer);
        pendingApprovals.delete(approvalId);
        pending.resolve(!!approved);

        res.json({ approvalId, approved: !!approved });
    });

    return router;
}
