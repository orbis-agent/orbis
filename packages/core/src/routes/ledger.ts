/**
 * Ledger Router — REST API for Decision Ledger + Adaptive Security.
 *
 * Ledger endpoints:
 *   GET  /api/ledger/sessions/:sessionId        — Entries by session
 *   GET  /api/ledger/entries/:ledgerId           — Single entry detail
 *   GET  /api/ledger/sessions/:sessionId/verify  — Verify session chain
 *   GET  /api/ledger/user/verify                 — Verify user's full chain
 *   POST /api/ledger/entries/:ledgerId/rollback  — Initiate rollback
 *   GET  /api/ledger/stats                       — Aggregated stats
 *   GET  /api/ledger/user/timeline               — Cross-session timeline
 *
 * Security endpoints:
 *   GET  /api/ledger/security/trust              — Trust profiles
 *   PUT  /api/ledger/security/mode/:category     — Change security mode
 *   GET  /api/ledger/security/decisions           — Decision history
 */

import { Router } from "express";
import type { AuthenticatedRequest } from "../auth/auth.js";
import type { DecisionLedger } from "../ledger/decision-ledger.js";
import type { AdaptiveSecurityGate, SecurityMode } from "../security/adaptive-gate.js";
import { eventBus } from "../events/event-bus.js";

export function createLedgerRouter(
    ledger: DecisionLedger,
    adaptiveGate?: AdaptiveSecurityGate,
): Router {
    const router = Router();

    // ─── Ledger Endpoints ────────────────────────────────

    // GET /api/ledger/stats — aggregated stats (must be before /:param routes)
    router.get("/stats", async (req: AuthenticatedRequest, res) => {
        try {
            const userId = req.userId!;
            const stats = await ledger.getStats(userId);
            res.json(stats);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/ledger/user/verify — verify entire user chain
    router.get("/user/verify", async (req: AuthenticatedRequest, res) => {
        try {
            const userId = req.userId!;
            const limit = parseInt(req.query.limit as string) || 1000;
            const verification = await ledger.verifyUserChain(userId, limit);

            eventBus.emit({
                type: "ledger.chain.verified",
                sessionId: "",
                valid: verification.valid,
                totalEntries: verification.totalEntries,
            });

            res.json(verification);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/ledger/user/timeline — cross-session timeline
    router.get("/user/timeline", async (req: AuthenticatedRequest, res) => {
        try {
            const userId = req.userId!;
            const limit = parseInt(req.query.limit as string) || 50;
            const offset = parseInt(req.query.offset as string) || 0;
            const entries = await ledger.getTimeline(userId, limit, offset);
            res.json({ entries, count: entries.length });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/ledger/sessions/:sessionId — entries by session
    router.get("/sessions/:sessionId", async (req: AuthenticatedRequest, res) => {
        try {
            const sessionId = req.params.sessionId as string;
            const limit = parseInt(req.query.limit as string) || 50;
            const offset = parseInt(req.query.offset as string) || 0;
            const entries = await ledger.listEntries(sessionId, limit, offset);
            res.json({ entries, count: entries.length });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/ledger/sessions/:sessionId/verify — verify session chain
    router.get("/sessions/:sessionId/verify", async (req: AuthenticatedRequest, res) => {
        try {
            const sessionId = req.params.sessionId as string;
            const verification = await ledger.verifyChain(sessionId);

            eventBus.emit({
                type: "ledger.chain.verified",
                sessionId,
                valid: verification.valid,
                totalEntries: verification.totalEntries,
            });

            res.json(verification);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/ledger/entries/:ledgerId — single entry detail
    router.get("/entries/:ledgerId", async (req: AuthenticatedRequest, res) => {
        try {
            const ledgerId = req.params.ledgerId as string;
            const entry = await ledger.getEntry(ledgerId);
            if (!entry) {
                res.status(404).json({ error: "Entry not found" });
                return;
            }
            res.json(entry);
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // POST /api/ledger/entries/:ledgerId/rollback — initiate rollback
    router.post("/entries/:ledgerId/rollback", async (req: AuthenticatedRequest, res) => {
        try {
            const userId = req.userId!;
            const ledgerId = req.params.ledgerId as string;

            eventBus.emit({
                type: "ledger.rollback.initiated",
                sessionId: "",
                ledgerId,
                userId,
            });

            const success = await ledger.markRollback(ledgerId, "pending", userId);
            if (!success) {
                res.status(400).json({ error: "Entry not found or not reversible" });
                return;
            }

            eventBus.emit({
                type: "ledger.rollback.completed",
                sessionId: "",
                ledgerId,
                status: "pending",
            });

            res.json({ success: true, status: "pending" });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // ─── Security Endpoints ──────────────────────────────

    // GET /api/ledger/security/trust — trust profiles
    router.get("/security/trust", async (req: AuthenticatedRequest, res) => {
        try {
            if (!adaptiveGate) {
                res.json({ profiles: [], enabled: false });
                return;
            }
            const userId = req.userId!;
            const profiles = await adaptiveGate.getTrustProfiles(userId);
            res.json({ profiles, enabled: true });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // PUT /api/ledger/security/mode/:category — change security mode
    router.put("/security/mode/:category", async (req: AuthenticatedRequest, res) => {
        try {
            if (!adaptiveGate) {
                res.status(400).json({ error: "Adaptive security not enabled" });
                return;
            }
            const userId = req.userId!;
            const category = req.params.category as string;
            const { mode } = req.body as { mode: SecurityMode };

            if (!["spectator", "balanced", "autonomous"].includes(mode)) {
                res.status(400).json({ error: "Invalid mode. Use: spectator, balanced, or autonomous" });
                return;
            }

            const oldMode = await adaptiveGate.getUserMode(userId, category);
            await adaptiveGate.setUserMode(userId, category, mode);

            eventBus.emit({
                type: "security.mode.changed",
                userId,
                toolCategory: category,
                oldMode,
                newMode: mode,
            });

            res.json({ success: true, category, mode });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    // GET /api/ledger/security/decisions — decision history
    router.get("/security/decisions", async (req: AuthenticatedRequest, res) => {
        try {
            if (!adaptiveGate) {
                res.json({ decisions: [], enabled: false });
                return;
            }
            const userId = req.userId!;
            const limit = parseInt(req.query.limit as string) || 50;
            const offset = parseInt(req.query.offset as string) || 0;
            const decisions = await adaptiveGate.getDecisions(userId, limit, offset);
            res.json({ decisions, count: decisions.length });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    return router;
}
