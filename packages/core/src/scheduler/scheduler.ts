/**
 * Scheduler — Cron-like task scheduling with heartbeat.
 *
 * Inspired by OpenClaw's cron daemon.
 * Checks for due tasks every 30 seconds and executes them.
 *
 * Supports:
 * - One-time tasks (run once at a specific time)
 * - Recurring tasks (cron expressions)
 * - Reminders (notify the user at a specific time)
 */

import type { DatabaseClient } from "../db/client.js";
import { generateId } from "@orbis/shared";
import { eventBus } from "../events/event-bus.js";

const HEARTBEAT_INTERVAL = 30_000; // 30 seconds

export interface ScheduledTask {
    id: string;
    userId: string;
    name: string;
    description?: string;
    taskType: "message" | "tool" | "reminder";
    payload: Record<string, unknown>;
    cronExpression?: string;
    nextRunAt: Date;
    lastRunAt?: Date;
    runCount: number;
    maxRuns?: number;
    status: "active" | "paused" | "completed" | "failed";
    sessionId?: string;
}

export interface Reminder {
    id: string;
    userId: string;
    message: string;
    remindAt: Date;
    recurrence?: "daily" | "weekly" | "monthly";
    isCompleted: boolean;
    notified: boolean;
    channel: string;
}

type TaskHandler = (task: ScheduledTask) => Promise<void>;
type ReminderHandler = (reminder: Reminder) => Promise<void>;

export class Scheduler {
    private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    private taskHandler: TaskHandler | null = null;
    private reminderHandler: ReminderHandler | null = null;
    private running = false;

    constructor(private db: DatabaseClient) {}

    /** Set the handler that executes when a scheduled task is due */
    onTask(handler: TaskHandler) {
        this.taskHandler = handler;
    }

    /** Set the handler that fires when a reminder is due */
    onReminder(handler: ReminderHandler) {
        this.reminderHandler = handler;
    }

    /** Start the heartbeat loop */
    start() {
        if (this.heartbeatTimer) return;
        this.running = true;

        console.log("[SCHEDULER] Heartbeat started (every 30s)");

        // Run immediately, then on interval
        this.tick();
        this.heartbeatTimer = setInterval(() => this.tick(), HEARTBEAT_INTERVAL);
    }

    /** Stop the heartbeat loop */
    stop() {
        this.running = false;
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        console.log("[SCHEDULER] Heartbeat stopped");
    }

    /** Check for due tasks and reminders */
    private async tick() {
        if (!this.running) return;

        try {
            await Promise.all([
                this.processDueTasks(),
                this.processDueReminders(),
            ]);
        } catch (err) {
            console.error("[SCHEDULER] Heartbeat error:", (err as Error).message);
        }
    }

    // ─── Task Management ────────────────────────────────

    async createTask(
        userId: string,
        name: string,
        payload: Record<string, unknown>,
        options: {
            description?: string;
            taskType?: "message" | "tool" | "reminder";
            cronExpression?: string;
            runAt?: Date;
            maxRuns?: number;
            sessionId?: string;
        } = {},
    ): Promise<ScheduledTask> {
        const id = generateId("task");
        const taskType = options.taskType || "message";
        const nextRunAt = options.runAt || new Date();

        await this.db.query(
            `INSERT INTO scheduled_tasks (id, user_id, name, description, task_type, payload, cron_expression, next_run_at, max_runs, session_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
                id, userId, name, options.description || null,
                taskType, JSON.stringify(payload),
                options.cronExpression || null, nextRunAt,
                options.maxRuns || null, options.sessionId || null,
            ],
        );

        return {
            id, userId, name, description: options.description,
            taskType, payload,
            cronExpression: options.cronExpression,
            nextRunAt, runCount: 0, maxRuns: options.maxRuns,
            status: "active", sessionId: options.sessionId,
        };
    }

    async listTasks(userId?: string, status?: string): Promise<ScheduledTask[]> {
        let sql = `SELECT * FROM scheduled_tasks WHERE 1=1`;
        const params: unknown[] = [];
        if (userId) {
            params.push(userId);
            sql += ` AND user_id = $${params.length}`;
        }
        if (status) {
            params.push(status);
            sql += ` AND status = $${params.length}`;
        }
        sql += ` ORDER BY next_run_at ASC LIMIT 50`;

        const result = await this.db.query(sql, params);
        return result.rows.map(this.rowToTask);
    }

    async cancelTask(taskId: string, userId: string): Promise<boolean> {
        const result = await this.db.query(
            `UPDATE scheduled_tasks SET status = 'completed', updated_at = NOW()
             WHERE id = $1 AND user_id = $2 AND status IN ('active', 'paused')`,
            [taskId, userId],
        );
        return (result.rowCount || 0) > 0;
    }

    async pauseTask(taskId: string, userId: string): Promise<boolean> {
        const result = await this.db.query(
            `UPDATE scheduled_tasks SET status = 'paused', updated_at = NOW()
             WHERE id = $1 AND user_id = $2 AND status = 'active'`,
            [taskId, userId],
        );
        return (result.rowCount || 0) > 0;
    }

    async resumeTask(taskId: string, userId: string): Promise<boolean> {
        const result = await this.db.query(
            `UPDATE scheduled_tasks SET status = 'active', updated_at = NOW()
             WHERE id = $1 AND user_id = $2 AND status = 'paused'`,
            [taskId, userId],
        );
        return (result.rowCount || 0) > 0;
    }

    // ─── Reminder Management ────────────────────────────

    async createReminder(
        userId: string,
        message: string,
        remindAt: Date,
        options: { recurrence?: "daily" | "weekly" | "monthly"; channel?: string } = {},
    ): Promise<Reminder> {
        const id = generateId("rem");
        await this.db.query(
            `INSERT INTO reminders (id, user_id, message, remind_at, recurrence, channel)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [id, userId, message, remindAt, options.recurrence || null, options.channel || "web"],
        );

        return {
            id, userId, message, remindAt,
            recurrence: options.recurrence,
            isCompleted: false, notified: false,
            channel: options.channel || "web",
        };
    }

    async listReminders(userId?: string, includeCompleted = false): Promise<Reminder[]> {
        let sql: string;
        const params: unknown[] = [];
        if (userId) {
            sql = includeCompleted
                ? `SELECT * FROM reminders WHERE user_id = $1 ORDER BY remind_at ASC LIMIT 50`
                : `SELECT * FROM reminders WHERE user_id = $1 AND is_completed = false ORDER BY remind_at ASC LIMIT 50`;
            params.push(userId);
        } else {
            sql = includeCompleted
                ? `SELECT * FROM reminders ORDER BY remind_at ASC LIMIT 50`
                : `SELECT * FROM reminders WHERE is_completed = false ORDER BY remind_at ASC LIMIT 50`;
        }

        const result = await this.db.query(sql, params);
        return result.rows.map(this.rowToReminder);
    }

    async cancelReminder(reminderId: string, userId: string): Promise<boolean> {
        const result = await this.db.query(
            `UPDATE reminders SET is_completed = true WHERE id = $1 AND user_id = $2`,
            [reminderId, userId],
        );
        return (result.rowCount || 0) > 0;
    }

    // ─── Internal Processing ────────────────────────────

    private async processDueTasks() {
        if (!this.taskHandler) return;

        const result = await this.db.query(
            `SELECT * FROM scheduled_tasks
             WHERE status = 'active' AND next_run_at <= NOW()
             ORDER BY next_run_at ASC LIMIT 10`,
        );

        for (const row of result.rows) {
            const task = this.rowToTask(row);
            try {
                eventBus.emit({ type: "scheduler.task.due", taskId: task.id, taskName: task.name, userId: task.userId });
                await this.taskHandler(task);

                // Update task after execution
                const newRunCount = task.runCount + 1;
                if (task.maxRuns && newRunCount >= task.maxRuns) {
                    // Max runs reached — mark completed
                    await this.db.query(
                        `UPDATE scheduled_tasks SET status = 'completed', run_count = $2, last_run_at = NOW(), updated_at = NOW()
                         WHERE id = $1`,
                        [task.id, newRunCount],
                    );
                } else if (task.cronExpression) {
                    // Recurring — calculate next run
                    const nextRun = this.calculateNextRun(task.cronExpression);
                    await this.db.query(
                        `UPDATE scheduled_tasks SET run_count = $2, last_run_at = NOW(), next_run_at = $3, updated_at = NOW()
                         WHERE id = $1`,
                        [task.id, newRunCount, nextRun],
                    );
                } else {
                    // One-time task — mark completed
                    await this.db.query(
                        `UPDATE scheduled_tasks SET status = 'completed', run_count = $2, last_run_at = NOW(), updated_at = NOW()
                         WHERE id = $1`,
                        [task.id, newRunCount],
                    );
                }

                eventBus.emit({ type: "scheduler.task.completed", taskId: task.id, userId: task.userId });
                console.log(`[SCHEDULER] Task "${task.name}" (${task.id}) executed successfully`);
            } catch (err) {
                console.error(`[SCHEDULER] Task "${task.name}" failed:`, (err as Error).message);
                eventBus.emit({ type: "scheduler.task.failed", taskId: task.id, userId: task.userId, error: (err as Error).message });
                await this.db.query(
                    `UPDATE scheduled_tasks SET status = 'failed', updated_at = NOW() WHERE id = $1`,
                    [task.id],
                );
            }
        }
    }

    private async processDueReminders() {
        if (!this.reminderHandler) return;

        const result = await this.db.query(
            `SELECT * FROM reminders
             WHERE is_completed = false AND notified = false AND remind_at <= NOW()
             ORDER BY remind_at ASC LIMIT 10`,
        );

        for (const row of result.rows) {
            const reminder = this.rowToReminder(row);
            try {
                eventBus.emit({ type: "scheduler.reminder.due", userId: reminder.userId, message: reminder.message });
                await this.reminderHandler(reminder);

                // Mark as notified
                await this.db.query(
                    `UPDATE reminders SET notified = true WHERE id = $1`,
                    [reminder.id],
                );

                // Handle recurrence
                if (reminder.recurrence) {
                    const nextRemindAt = this.calculateNextRecurrence(reminder.remindAt, reminder.recurrence);
                    await this.db.query(
                        `INSERT INTO reminders (id, user_id, message, remind_at, recurrence, channel)
                         VALUES ($1, $2, $3, $4, $5, $6)`,
                        [
                            generateId("rem"), reminder.userId, reminder.message,
                            nextRemindAt, reminder.recurrence, reminder.channel,
                        ],
                    );
                } else {
                    // One-time reminder — mark completed
                    await this.db.query(
                        `UPDATE reminders SET is_completed = true WHERE id = $1`,
                        [reminder.id],
                    );
                }

                console.log(`[SCHEDULER] Reminder "${reminder.message.substring(0, 50)}" sent to ${reminder.userId}`);
            } catch (err) {
                console.error(`[SCHEDULER] Reminder failed:`, (err as Error).message);
            }
        }
    }

    // ─── Cron Parsing ───────────────────────────────────

    /**
     * Simple cron expression parser.
     * Supports: "every 5m", "every 1h", "every day at 9:00", "every monday at 10:00"
     * Also supports standard cron minute intervals (every N minutes).
     */
    calculateNextRun(expression: string): Date {
        const now = new Date();

        // Simple interval patterns
        const everyMatch = expression.match(/^every\s+(\d+)\s*(m|min|h|hour|d|day)s?$/i);
        if (everyMatch) {
            const value = parseInt(everyMatch[1], 10);
            const unit = everyMatch[2].toLowerCase();
            const ms = unit.startsWith("m") ? value * 60_000
                : unit.startsWith("h") ? value * 3_600_000
                : value * 86_400_000;
            return new Date(now.getTime() + ms);
        }

        // "every day at HH:MM"
        const dailyMatch = expression.match(/^every\s+day\s+at\s+(\d{1,2}):(\d{2})$/i);
        if (dailyMatch) {
            const next = new Date(now);
            next.setHours(parseInt(dailyMatch[1], 10), parseInt(dailyMatch[2], 10), 0, 0);
            if (next <= now) next.setDate(next.getDate() + 1);
            return next;
        }

        // "every <weekday> at HH:MM"
        const weeklyMatch = expression.match(/^every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+at\s+(\d{1,2}):(\d{2})$/i);
        if (weeklyMatch) {
            const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
            const targetDay = dayNames.indexOf(weeklyMatch[1].toLowerCase());
            const next = new Date(now);
            next.setHours(parseInt(weeklyMatch[2], 10), parseInt(weeklyMatch[3], 10), 0, 0);
            const daysUntil = (targetDay - now.getDay() + 7) % 7 || 7;
            next.setDate(now.getDate() + daysUntil);
            if (next <= now) next.setDate(next.getDate() + 7);
            return next;
        }

        // Standard cron: "*/N * * * *" (only minute interval supported for simplicity)
        const cronMatch = expression.match(/^\*\/(\d+)\s+\*\s+\*\s+\*\s+\*$/);
        if (cronMatch) {
            const minutes = parseInt(cronMatch[1], 10);
            return new Date(now.getTime() + minutes * 60_000);
        }

        // Default: 1 hour from now
        console.warn(`[SCHEDULER] Unknown cron expression "${expression}", defaulting to 1h`);
        return new Date(now.getTime() + 3_600_000);
    }

    private calculateNextRecurrence(current: Date, recurrence: string): Date {
        const next = new Date(current);
        switch (recurrence) {
            case "daily": next.setDate(next.getDate() + 1); break;
            case "weekly": next.setDate(next.getDate() + 7); break;
            case "monthly": next.setMonth(next.getMonth() + 1); break;
        }
        return next;
    }

    // ─── Row Mappers ────────────────────────────────────

    private rowToTask(row: any): ScheduledTask {
        return {
            id: row.id,
            userId: row.user_id,
            name: row.name,
            description: row.description,
            taskType: row.task_type,
            payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
            cronExpression: row.cron_expression,
            nextRunAt: new Date(row.next_run_at),
            lastRunAt: row.last_run_at ? new Date(row.last_run_at) : undefined,
            runCount: row.run_count,
            maxRuns: row.max_runs,
            status: row.status,
            sessionId: row.session_id,
        };
    }

    private rowToReminder(row: any): Reminder {
        return {
            id: row.id,
            userId: row.user_id,
            message: row.message,
            remindAt: new Date(row.remind_at),
            recurrence: row.recurrence,
            isCompleted: row.is_completed,
            notified: row.notified,
            channel: row.channel,
        };
    }
}
