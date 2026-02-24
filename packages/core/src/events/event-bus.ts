/**
 * OrbisEventBus — Typed event system for cross-module communication.
 *
 * Singleton EventEmitter that emits on three channels per event:
 *   1. Exact type:    "tool.started"
 *   2. Category:      "tool.*"
 *   3. Wildcard:      "*"
 *
 * All listeners receive fully typed events via TypeScript Extract<>.
 * Middleware chain runs synchronously before emission.
 */

import { EventEmitter } from "events";
import type { OrbisEvent } from "@orbis/shared";
import { logger } from "../logger.js";

const log = logger.child({ module: "event-bus" });

// Extract the event type string literals from the OrbisEvent union
type OrbisEventType = OrbisEvent["type"];

// Extract the specific event payload for a given type string
type EventOfType<T extends OrbisEventType> = Extract<OrbisEvent, { type: T }>;

// Middleware: receives event, returns modified event or null to suppress
type EventMiddleware = (event: OrbisEvent) => OrbisEvent | null;

// Typed listener
type EventListener<T extends OrbisEventType> = (event: EventOfType<T>) => void;

export class OrbisEventBus {
    private emitter = new EventEmitter();
    private middlewares: EventMiddleware[] = [];

    constructor() {
        this.emitter.setMaxListeners(100);
        // Global error handler — prevent listener errors from crashing the process
        this.emitter.on("error", (err) => {
            log.error({ err }, "EventBus listener error");
        });
    }

    /**
     * Emit a typed event. Runs through middleware chain first.
     * Non-blocking: listeners execute asynchronously.
     */
    emit(event: OrbisEvent): void {
        let processed: OrbisEvent | null = event;
        for (const mw of this.middlewares) {
            if (!processed) return;
            processed = mw(processed);
        }
        if (!processed) return;

        const type = processed.type;
        const category = type.split(".")[0];

        try { this.emitter.emit(type, processed); } catch (err) { log.error({ err, eventType: type }, "Listener error (exact)"); }
        try { this.emitter.emit(`${category}.*`, processed); } catch (err) { log.error({ err, eventType: type }, "Listener error (category)"); }
        try { this.emitter.emit("*", processed); } catch (err) { log.error({ err, eventType: type }, "Listener error (wildcard)"); }
    }

    /**
     * Subscribe to a specific event type with full type inference.
     * Returns an unsubscribe function.
     */
    on<T extends OrbisEventType>(type: T, listener: EventListener<T>): () => void {
        this.emitter.on(type, listener as any);
        return () => this.emitter.off(type, listener as any);
    }

    /**
     * Subscribe to all events matching a category prefix.
     * E.g., "tool.*" catches tool.started, tool.completed, etc.
     */
    onCategory(category: string, listener: (event: OrbisEvent) => void): () => void {
        const channel = `${category}.*`;
        this.emitter.on(channel, listener);
        return () => this.emitter.off(channel, listener);
    }

    /**
     * Subscribe to ALL events (wildcard).
     */
    onAny(listener: (event: OrbisEvent) => void): () => void {
        this.emitter.on("*", listener);
        return () => this.emitter.off("*", listener);
    }

    /**
     * Subscribe once — listener auto-removes after first invocation.
     */
    once<T extends OrbisEventType>(type: T, listener: EventListener<T>): () => void {
        this.emitter.once(type, listener as any);
        return () => this.emitter.off(type, listener as any);
    }

    /**
     * Register a middleware. Middlewares run synchronously in order.
     * Return the event (possibly modified) to pass it through,
     * or return null to suppress the event entirely.
     */
    use(middleware: EventMiddleware): void {
        this.middlewares.push(middleware);
    }

    /** Get current total listener count. */
    listenerCount(type?: string): number {
        if (type) return this.emitter.listenerCount(type);
        return this.emitter.eventNames().reduce(
            (sum, name) => sum + this.emitter.listenerCount(name), 0,
        );
    }

    /** Remove all listeners. Used during shutdown. */
    removeAllListeners(): void {
        this.emitter.removeAllListeners();
        this.middlewares = [];
    }
}

/** Singleton — import this across the application. */
export const eventBus = new OrbisEventBus();
