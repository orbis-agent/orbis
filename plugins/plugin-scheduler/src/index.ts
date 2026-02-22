/**
 * Scheduler Plugin — Tools for scheduling tasks and reminders.
 *
 * Gives the agent the ability to:
 * - Schedule one-time or recurring tasks
 * - Set reminders for the user
 * - List and manage scheduled items
 *
 * The actual execution is handled by the core Scheduler module.
 * This plugin only provides the tool interface for the LLM.
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";

const tools: ToolDefinition[] = [
    {
        name: "schedule_task",
        description: "Schedule a task to run at a specific time or on a recurring schedule. Use this for automated workflows, periodic checks, or deferred actions.",
        category: "automation",
        riskLevel: "medium",
        cost: 1,
        parameters: [
            { name: "name", type: "string", description: "Short name for the task", required: true },
            { name: "description", type: "string", description: "What this task does", required: false },
            { name: "message", type: "string", description: "The instruction to execute when the task runs", required: true },
            { name: "run_at", type: "string", description: "ISO 8601 datetime for one-time tasks (e.g. '2025-01-15T09:00:00Z')", required: false },
            { name: "schedule", type: "string", description: "Recurring schedule: 'every 5m', 'every 1h', 'every day at 9:00', 'every monday at 10:00'", required: false },
            { name: "max_runs", type: "number", description: "Maximum number of times to run (omit for unlimited)", required: false },
        ],
    },
    {
        name: "list_scheduled_tasks",
        description: "List all scheduled tasks for the user. Shows active, paused, and completed tasks.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "status", type: "string", description: "Filter by status: 'active', 'paused', 'completed', 'failed'", required: false, enum: ["active", "paused", "completed", "failed"] },
        ],
    },
    {
        name: "cancel_scheduled_task",
        description: "Cancel a scheduled task by its ID.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "task_id", type: "string", description: "The task ID to cancel", required: true },
        ],
    },
    {
        name: "set_reminder",
        description: "Set a reminder for the user. The user will be notified at the specified time. Supports one-time and recurring reminders.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "message", type: "string", description: "The reminder message", required: true },
            { name: "remind_at", type: "string", description: "When to remind (ISO 8601 datetime, or natural: 'in 30 minutes', 'in 2 hours', 'tomorrow at 9am')", required: true },
            { name: "recurrence", type: "string", description: "Repeat: 'daily', 'weekly', 'monthly' (omit for one-time)", required: false, enum: ["daily", "weekly", "monthly"] },
        ],
    },
    {
        name: "list_reminders",
        description: "List all active reminders for the user.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "include_completed", type: "boolean", description: "Include completed reminders", required: false },
        ],
    },
    {
        name: "cancel_reminder",
        description: "Cancel a reminder by its ID.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "reminder_id", type: "string", description: "The reminder ID to cancel", required: true },
        ],
    },
];

/**
 * The scheduler plugin stores a reference to the core Scheduler
 * via the initialize() hook. The server passes it in config.scheduler.
 */
let schedulerRef: any = null;

const plugin: OrbisPlugin = {
    name: "scheduler",
    version: "0.1.0",
    description: "Schedule tasks, set reminders, and automate recurring workflows",
    tools,

    async initialize(config) {
        schedulerRef = config.scheduler || null;
    },

    async execute(toolName, params, context): Promise<ToolResult> {
        if (!schedulerRef) {
            return { success: false, error: "Scheduler not initialized. The core scheduler must be configured." };
        }

        switch (toolName) {
            case "schedule_task": {
                const runAt = params.run_at
                    ? new Date(params.run_at as string)
                    : params.schedule
                        ? schedulerRef.calculateNextRun(params.schedule as string)
                        : new Date(Date.now() + 60_000); // Default: 1 minute from now

                const task = await schedulerRef.createTask(
                    context.userId,
                    params.name as string,
                    { message: params.message },
                    {
                        description: params.description as string | undefined,
                        taskType: "message" as const,
                        cronExpression: params.schedule as string | undefined,
                        runAt,
                        maxRuns: params.max_runs as number | undefined,
                        sessionId: context.sessionId,
                    },
                );

                return {
                    success: true,
                    data: {
                        id: task.id,
                        name: task.name,
                        nextRunAt: task.nextRunAt.toISOString(),
                        schedule: task.cronExpression || "one-time",
                        message: `Task "${task.name}" scheduled. Next run: ${task.nextRunAt.toLocaleString()}`,
                    },
                };
            }

            case "list_scheduled_tasks": {
                const tasks = await schedulerRef.listTasks(
                    context.userId,
                    params.status as string | undefined,
                );

                return {
                    success: true,
                    data: {
                        tasks: tasks.map((t: any) => ({
                            id: t.id,
                            name: t.name,
                            description: t.description,
                            status: t.status,
                            schedule: t.cronExpression || "one-time",
                            nextRunAt: t.nextRunAt?.toISOString(),
                            lastRunAt: t.lastRunAt?.toISOString(),
                            runCount: t.runCount,
                        })),
                        total: tasks.length,
                    },
                };
            }

            case "cancel_scheduled_task": {
                const cancelled = await schedulerRef.cancelTask(
                    params.task_id as string,
                    context.userId,
                );
                return {
                    success: cancelled,
                    data: cancelled
                        ? { message: `Task ${params.task_id} cancelled.` }
                        : undefined,
                    error: cancelled ? undefined : `Task ${params.task_id} not found or already completed.`,
                };
            }

            case "set_reminder": {
                const remindAt = parseReminderTime(params.remind_at as string);

                const reminder = await schedulerRef.createReminder(
                    context.userId,
                    params.message as string,
                    remindAt,
                    {
                        recurrence: params.recurrence as "daily" | "weekly" | "monthly" | undefined,
                        channel: "web",
                    },
                );

                return {
                    success: true,
                    data: {
                        id: reminder.id,
                        message: reminder.message,
                        remindAt: reminder.remindAt.toISOString(),
                        recurrence: reminder.recurrence || "one-time",
                        confirmation: `Reminder set for ${reminder.remindAt.toLocaleString()}${reminder.recurrence ? ` (${reminder.recurrence})` : ""}`,
                    },
                };
            }

            case "list_reminders": {
                const reminders = await schedulerRef.listReminders(
                    context.userId,
                    params.include_completed as boolean || false,
                );

                return {
                    success: true,
                    data: {
                        reminders: reminders.map((r: any) => ({
                            id: r.id,
                            message: r.message,
                            remindAt: r.remindAt?.toISOString(),
                            recurrence: r.recurrence || "one-time",
                            isCompleted: r.isCompleted,
                            notified: r.notified,
                        })),
                        total: reminders.length,
                    },
                };
            }

            case "cancel_reminder": {
                const cancelled = await schedulerRef.cancelReminder(
                    params.reminder_id as string,
                    context.userId,
                );
                return {
                    success: cancelled,
                    data: cancelled
                        ? { message: `Reminder ${params.reminder_id} cancelled.` }
                        : undefined,
                    error: cancelled ? undefined : `Reminder ${params.reminder_id} not found.`,
                };
            }

            default:
                return { success: false, error: `Unknown tool: ${toolName}` };
        }
    },
};

/** Parse natural language time expressions to a Date */
function parseReminderTime(input: string): Date {
    const now = new Date();

    // ISO 8601 date
    if (/^\d{4}-\d{2}-\d{2}/.test(input)) {
        return new Date(input);
    }

    // "in N minutes/hours/days"
    const inMatch = input.match(/^in\s+(\d+)\s+(minute|min|hour|hr|day|week)s?$/i);
    if (inMatch) {
        const value = parseInt(inMatch[1], 10);
        const unit = inMatch[2].toLowerCase();
        const ms = unit.startsWith("min") ? value * 60_000
            : unit.startsWith("h") ? value * 3_600_000
            : unit.startsWith("d") ? value * 86_400_000
            : value * 604_800_000; // week
        return new Date(now.getTime() + ms);
    }

    // "tomorrow at HH:MM"
    const tomorrowMatch = input.match(/^tomorrow\s+at\s+(\d{1,2}):?(\d{2})?\s*(am|pm)?$/i);
    if (tomorrowMatch) {
        const next = new Date(now);
        next.setDate(next.getDate() + 1);
        let hours = parseInt(tomorrowMatch[1], 10);
        const minutes = tomorrowMatch[2] ? parseInt(tomorrowMatch[2], 10) : 0;
        if (tomorrowMatch[3]?.toLowerCase() === "pm" && hours < 12) hours += 12;
        if (tomorrowMatch[3]?.toLowerCase() === "am" && hours === 12) hours = 0;
        next.setHours(hours, minutes, 0, 0);
        return next;
    }

    // Fallback: try native Date parsing
    const parsed = new Date(input);
    if (!isNaN(parsed.getTime())) return parsed;

    // Default: 1 hour from now
    return new Date(now.getTime() + 3_600_000);
}

export default plugin;
