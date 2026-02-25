/**
 * WebSocket Bridge — forwards EventBus events to connected WebSocket clients.
 *
 * Session-scoped events (have sessionId) → sent only to that session's sockets.
 * User-scoped events (have userId, no sessionId) → broadcast to all connected sockets.
 */

import type { WebSocket } from "ws";
import type { OrbisEvent } from "@orbis/shared";
import { eventBus } from "./event-bus.js";
import { logger } from "../logger.js";

const log = logger.child({ module: "ws-bridge" });

/** Events that propagate to WebSocket clients. */
const WS_BRIDGED_EVENTS = new Set<string>([
    // Existing (already sent via manual broadcast)
    "tool.started",
    "tool.completed",
    "tool.approval_required",
    "tool.approval_result",
    "stream.start",
    "stream.delta",
    "stream.end",
    "notification.created",
    // New: CRM
    "crm.contact.created",
    "crm.contact.updated",
    "crm.appointment.created",
    "crm.appointment.updated",
    "crm.invoice.created",
    "crm.invoice.updated",
    "crm.deal.created",
    "crm.deal.updated",
    // New: Proactive
    "proactive.suggestions",
    "proactive.appointment_reminder",
    "proactive.invoice_overdue",
    // New: Canvas
    "canvas.updated",
    // New: Cognition (for UI progress indicators)
    "cognition.evaluation.completed",
    // New: Sentinel
    "sentinel.health_check",
    "sentinel.event",
    "sentinel.pattern_updated",
    // New: Agent Protocol (A2A)
    "agent.task_received",
    "agent.task_completed",
    // New: Genome Evolution
    "genome.allele_selected",
    "genome.performance_recorded",
    "genome.mutation_created",
    "genome.immune_block",
    "genome.model_drift",
    "genome.experiment_significant",
    "genome.splice_created",
    // New: Provider Rotation
    "provider.switch",
    "provider.circuit_open",
    "provider.circuit_close",
    "provider.exhausted",
    // New: Decision Ledger
    "ledger.entry.created",
    "ledger.chain.verified",
    "ledger.rollback.initiated",
    "ledger.rollback.completed",
    // New: Adaptive Security
    "security.trust.updated",
    "security.auto_approved",
    "security.mode.changed",
]);

/**
 * Initialize the WebSocket bridge.
 * Subscribes to all events on the bus and forwards bridged events.
 *
 * @param clients — session-to-WebSocket map from server.ts
 * @param userClients — userId-to-WebSocket map for user-scoped events
 * @returns unsubscribe function for shutdown
 */
export function initWsBridge(
    clients: Map<string, Set<WebSocket>>,
    userClients: Map<string, Set<WebSocket>>,
): () => void {
    const unsubscribe = eventBus.onAny((event) => {
        if (!WS_BRIDGED_EVENTS.has(event.type)) return;

        const sessionId = (event as any).sessionId as string | undefined;
        const userId = (event as any).userId
            || (event as any).notification?.userId as string | undefined;

        const payload = JSON.stringify(event);

        if (sessionId) {
            // Session-scoped: send to that session's clients only
            const sockets = clients.get(sessionId);
            if (!sockets) return;
            for (const ws of sockets) {
                if (ws.readyState === 1 /* OPEN */) ws.send(payload);
            }
        } else if (userId) {
            // User-scoped: send only to that user's connected sockets
            const sockets = userClients.get(userId);
            if (!sockets) return;
            for (const ws of sockets) {
                if (ws.readyState === 1 /* OPEN */) ws.send(payload);
            }
        }
    });

    log.info({ bridgedEvents: WS_BRIDGED_EVENTS.size }, "WebSocket bridge initialized");
    return unsubscribe;
}
