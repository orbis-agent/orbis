/**
 * Logging middleware for the EventBus.
 * Logs every event at debug level for observability.
 */

import { logger } from "../logger.js";
import type { OrbisEvent } from "@orbis/shared";

const log = logger.child({ module: "events" });

/** Middleware that logs every emitted event. Returns event unchanged. */
export function loggingMiddleware(event: OrbisEvent): OrbisEvent {
    log.debug({ eventType: event.type }, `Event: ${event.type}`);
    return event;
}
