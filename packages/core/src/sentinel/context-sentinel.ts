/**
 * ContextSentinel — 24/7 background awareness daemon.
 *
 * Monitors system health, tracks user activity patterns, aggregates
 * events, and feeds enriched context into the ProactiveEngine.
 *
 * Three-tier timer structure:
 * - Fast (60s): critical health checks
 * - Medium (5min): full health sweep
 * - Slow (1h): user pattern updates
 *
 * Emits sentinel.* events to EventBus for real-time UI updates.
 */

import type { DatabaseClient } from "../db/client.js";

export interface SentinelEvent {
    eventType: string;
    severity: "info" | "warning" | "critical";
    source: string;
    userId?: string;
    description: string;
    metadata: Record<string, unknown>;
}

export interface UserActivityPattern {
    userId: string;
    activeHours: number[];
    avgSessionsPerDay: number;
    commonTools: string[];
    lastActivity: Date;
    activityTrend: "increasing" | "stable" | "decreasing";
}

export interface SentinelConfig {
    enabled: boolean;
    tickIntervalMs: number;
    healthCheckIntervalMs: number;
    patternUpdateIntervalMs: number;
}

export class ContextSentinel {
    private config: SentinelConfig;
    private tickTimer: ReturnType<typeof setInterval> | null = null;
    private healthTimer: ReturnType<typeof setInterval> | null = null;
    private patternTimer: ReturnType<typeof setInterval> | null = null;
    private userPatterns = new Map<string, UserActivityPattern>();
    private eventBus: any = null;

    constructor(
        private db: DatabaseClient,
        config?: Partial<SentinelConfig>,
    ) {
        this.config = {
            enabled: config?.enabled ?? false,
            tickIntervalMs: config?.tickIntervalMs ?? 60_000,
            healthCheckIntervalMs: config?.healthCheckIntervalMs ?? 5 * 60_000,
            patternUpdateIntervalMs: config?.patternUpdateIntervalMs ?? 60 * 60_000,
        };
    }

    isEnabled(): boolean {
        return this.config.enabled;
    }

    /** Start the sentinel background process */
    start(): void {
        if (!this.config.enabled) return;

        // Lazy-load eventBus to avoid circular imports
        import("../events/event-bus.js").then(mod => {
            this.eventBus = mod.eventBus;
        }).catch(() => {});

        // Fast tick: critical checks
        this.tickTimer = setInterval(() => this.tick(), this.config.tickIntervalMs);

        // Medium tick: full health sweep
        this.healthTimer = setInterval(
            () => this.healthSweep(),
            this.config.healthCheckIntervalMs,
        );

        // Slow tick: user pattern updates
        this.patternTimer = setInterval(
            () => this.updateUserPatterns(),
            this.config.patternUpdateIntervalMs,
        );

        // Initial pattern load
        this.updateUserPatterns().catch(() => {});

        console.log(
            `[SENTINEL] Started — tick: ${this.config.tickIntervalMs}ms, ` +
            `health: ${this.config.healthCheckIntervalMs}ms, ` +
            `patterns: ${this.config.patternUpdateIntervalMs}ms`,
        );
    }

    /** Stop all timers */
    stop(): void {
        if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null; }
        if (this.healthTimer) { clearInterval(this.healthTimer); this.healthTimer = null; }
        if (this.patternTimer) { clearInterval(this.patternTimer); this.patternTimer = null; }
        console.log("[SENTINEL] Stopped");
    }

    /** Get cached activity pattern for a user */
    getUserPattern(userId: string): UserActivityPattern | undefined {
        return this.userPatterns.get(userId);
    }

    /** Build enriched context string for the ProactiveEngine */
    async buildSentinelContext(userId: string): Promise<string> {
        const sections: string[] = [];

        // User activity pattern
        const pattern = this.userPatterns.get(userId);
        if (pattern) {
            sections.push(
                `## User Activity Pattern`,
                `- Active hours: ${pattern.activeHours.join(", ")}`,
                `- Avg sessions/day: ${pattern.avgSessionsPerDay.toFixed(1)}`,
                `- Common tools: ${pattern.commonTools.slice(0, 5).join(", ")}`,
                `- Trend: ${pattern.activityTrend}`,
                `- Last activity: ${pattern.lastActivity.toISOString()}`,
            );
        }

        // Recent sentinel events for this user
        const events = await this.getRecentEvents(userId, 5);
        if (events.length > 0) {
            sections.push(
                `\n## System Events`,
                ...events.map(e => `- [${e.severity}] ${e.source}: ${e.description}`),
            );
        }

        // Overdue tasks
        const overdue = await this.getOverdueTasks(userId);
        if (overdue.length > 0) {
            sections.push(
                `\n## Overdue Tasks`,
                ...overdue.map((t: any) => `- "${t.name}" (due: ${t.next_run_at})`),
            );
        }

        return sections.join("\n");
    }

    // ─── Fast Tick (every 60s) ─────────────────────────

    private async tick(): Promise<void> {
        try {
            // Quick DB connectivity check
            const start = Date.now();
            await this.db.query("SELECT 1");
            const latency = Date.now() - start;

            if (latency > 1000) {
                await this.storeEvent({
                    eventType: "db_latency",
                    severity: "warning",
                    source: "database",
                    description: `Database latency high: ${latency}ms`,
                    metadata: { latencyMs: latency },
                });
            }
        } catch (err) {
            await this.storeEvent({
                eventType: "db_unreachable",
                severity: "critical",
                source: "database",
                description: `Database unreachable: ${(err as Error).message}`,
                metadata: {},
            }).catch(() => {});
        }
    }

    // ─── Medium Tick: Health Sweep (every 5min) ────────

    private async healthSweep(): Promise<void> {
        const events: SentinelEvent[] = [];

        try {
            // 1. Check for stuck scheduled tasks
            const stuck = await this.db.query(
                `SELECT id, name, next_run_at FROM scheduled_tasks
                 WHERE status = 'active'
                   AND next_run_at < NOW() - INTERVAL '30 minutes'
                 LIMIT 5`,
            ).catch(() => ({ rows: [] }));

            for (const task of stuck.rows) {
                events.push({
                    eventType: "task_stuck",
                    severity: "warning",
                    source: "scheduler",
                    description: `Task "${task.name}" overdue by 30+ minutes`,
                    metadata: { taskId: task.id, nextRunAt: task.next_run_at },
                });
            }

            // 2. Check for stalled sessions (active > 1 hour with no messages)
            const stalled = await this.db.query(
                `SELECT s.id, s.user_id, s.updated_at
                 FROM sessions s
                 WHERE s.status = 'processing'
                   AND s.updated_at < NOW() - INTERVAL '1 hour'
                 LIMIT 5`,
            ).catch(() => ({ rows: [] }));

            for (const sess of stalled.rows) {
                events.push({
                    eventType: "session_stalled",
                    severity: "info",
                    source: "sessions",
                    userId: sess.user_id,
                    description: `Session ${sess.id} stalled in processing state`,
                    metadata: { sessionId: sess.id, lastUpdate: sess.updated_at },
                });
            }

            // 3. Check for unread critical notifications
            const unread = await this.db.query(
                `SELECT COUNT(*) as cnt FROM notifications
                 WHERE is_read = false AND severity = 'critical'
                   AND created_at > NOW() - INTERVAL '24 hours'`,
            ).catch(() => ({ rows: [{ cnt: "0" }] }));

            const unreadCount = parseInt(unread.rows[0]?.cnt || "0");
            if (unreadCount > 0) {
                events.push({
                    eventType: "unread_critical",
                    severity: "warning",
                    source: "notifications",
                    description: `${unreadCount} unread critical notification(s) in last 24h`,
                    metadata: { count: unreadCount },
                });
            }

            // Store and emit events
            if (events.length > 0) {
                await this.storeEvents(events);
                this.emitEvents(events);
            }

            // Emit health check summary
            this.emitEvent({
                eventType: "health_check",
                severity: "info",
                source: "sentinel",
                description: `Health sweep complete: ${events.length} issue(s) found`,
                metadata: { issueCount: events.length },
            });

        } catch (err) {
            console.warn("[SENTINEL] Health sweep failed:", (err as Error).message);
        }
    }

    // ─── Slow Tick: User Pattern Updates (every 1h) ────

    private async updateUserPatterns(): Promise<void> {
        try {
            // Get all active users (had a session in the last 7 days)
            const users = await this.db.query(
                `SELECT DISTINCT user_id FROM sessions
                 WHERE created_at > NOW() - INTERVAL '7 days'
                 LIMIT 100`,
            );

            for (const row of users.rows) {
                const pattern = await this.computeUserPattern(row.user_id);
                if (pattern) {
                    this.userPatterns.set(row.user_id, pattern);
                }
            }
        } catch (err) {
            console.warn("[SENTINEL] Pattern update failed:", (err as Error).message);
        }
    }

    private async computeUserPattern(userId: string): Promise<UserActivityPattern | null> {
        try {
            // Active hours (from message timestamps in last 7 days)
            const hours = await this.db.query(
                `SELECT EXTRACT(HOUR FROM m.created_at) as hr, COUNT(*) as cnt
                 FROM messages m
                 JOIN sessions s ON s.id = m.session_id
                 WHERE s.user_id = $1
                   AND m.role = 'user'
                   AND m.created_at > NOW() - INTERVAL '7 days'
                 GROUP BY hr
                 ORDER BY cnt DESC
                 LIMIT 6`,
                [userId],
            );

            const activeHours = hours.rows.map((r: any) => parseInt(r.hr));

            // Avg sessions per day
            const sessCount = await this.db.query(
                `SELECT COUNT(*) as cnt FROM sessions
                 WHERE user_id = $1 AND created_at > NOW() - INTERVAL '7 days'`,
                [userId],
            );
            const avgSessionsPerDay = parseInt(sessCount.rows[0]?.cnt || "0") / 7;

            // Common tools (from audit_log)
            const tools = await this.db.query(
                `SELECT tool_name, COUNT(*) as cnt FROM audit_log
                 WHERE user_id = $1 AND created_at > NOW() - INTERVAL '7 days'
                 GROUP BY tool_name
                 ORDER BY cnt DESC
                 LIMIT 5`,
                [userId],
            );
            const commonTools = tools.rows.map((r: any) => r.tool_name);

            // Last activity
            const lastMsg = await this.db.query(
                `SELECT MAX(m.created_at) as last_at
                 FROM messages m
                 JOIN sessions s ON s.id = m.session_id
                 WHERE s.user_id = $1`,
                [userId],
            );
            const lastActivity = lastMsg.rows[0]?.last_at
                ? new Date(lastMsg.rows[0].last_at)
                : new Date();

            // Activity trend (compare this week vs last week)
            const trend = await this.db.query(
                `SELECT
                    COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '3 days') as recent,
                    COUNT(*) FILTER (WHERE created_at BETWEEN NOW() - INTERVAL '7 days' AND NOW() - INTERVAL '3 days') as older
                 FROM sessions WHERE user_id = $1 AND created_at > NOW() - INTERVAL '7 days'`,
                [userId],
            );
            const recent = parseInt(trend.rows[0]?.recent || "0");
            const older = parseInt(trend.rows[0]?.older || "0");
            const activityTrend: UserActivityPattern["activityTrend"] =
                recent > older * 1.3 ? "increasing" :
                recent < older * 0.7 ? "decreasing" : "stable";

            return {
                userId,
                activeHours,
                avgSessionsPerDay,
                commonTools,
                lastActivity,
                activityTrend,
            };
        } catch {
            return null;
        }
    }

    // ─── Helpers ────────────────────────────────────────

    private async getRecentEvents(userId: string, limit: number): Promise<SentinelEvent[]> {
        const result = await this.db.query(
            `SELECT event_type, severity, source, description, metadata
             FROM sentinel_events
             WHERE (user_id = $1 OR user_id IS NULL)
               AND created_at > NOW() - INTERVAL '24 hours'
               AND acknowledged = false
             ORDER BY created_at DESC
             LIMIT $2`,
            [userId, limit],
        ).catch(() => ({ rows: [] }));

        return result.rows.map((r: any) => ({
            eventType: r.event_type,
            severity: r.severity,
            source: r.source,
            description: r.description,
            metadata: r.metadata || {},
        }));
    }

    private async getOverdueTasks(userId: string): Promise<any[]> {
        const result = await this.db.query(
            `SELECT id, name, next_run_at FROM scheduled_tasks
             WHERE user_id = $1
               AND status = 'active'
               AND next_run_at < NOW()
             ORDER BY next_run_at ASC
             LIMIT 5`,
            [userId],
        ).catch(() => ({ rows: [] }));

        return result.rows;
    }

    private async storeEvent(event: SentinelEvent): Promise<void> {
        await this.storeEvents([event]);
    }

    private async storeEvents(events: SentinelEvent[]): Promise<void> {
        for (const e of events) {
            await this.db.query(
                `INSERT INTO sentinel_events (event_type, severity, source, user_id, description, metadata)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [e.eventType, e.severity, e.source, e.userId || null, e.description, e.metadata],
            ).catch(() => {});
        }
    }

    private emitEvents(events: SentinelEvent[]): void {
        for (const e of events) this.emitEvent(e);
    }

    private emitEvent(event: SentinelEvent): void {
        if (!this.eventBus) return;
        try {
            this.eventBus.emit({
                type: `sentinel.${event.eventType}`,
                severity: event.severity,
                source: event.source,
                description: event.description,
            });
        } catch { /* ignore */ }
    }
}
