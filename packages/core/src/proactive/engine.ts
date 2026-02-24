/**
 * Proactive Engine — Autonomous agent actions.
 *
 * Runs every 60 seconds and checks for:
 * - Appointments starting within the next hour (sends reminder notification)
 * - Overdue invoices (sends daily notification)
 *
 * All actions create entries in the existing notifications table.
 */

import type { DatabaseClient } from "../db/client.js";
import { logger } from "../logger.js";
import { eventBus } from "../events/event-bus.js";

const log = logger.child({ module: "proactive" });

export class ProactiveEngine {
    private lastOverdueCheck = 0;
    private readonly OVERDUE_CHECK_INTERVAL = 24 * 60 * 60 * 1000; // 24 hours

    constructor(private db: DatabaseClient) {}

    /** Main tick — called every 60 seconds */
    async tick(): Promise<void> {
        await this.checkAppointmentReminders();
        await this.checkOverdueInvoices();
    }

    /**
     * Send reminders for appointments starting in the next hour
     * that haven't been reminded yet.
     */
    private async checkAppointmentReminders(): Promise<void> {
        try {
            const result = await this.db.query(
                `SELECT a.id, a.user_id, a.title, a.start_at, a.location,
                        c.name as contact_name
                 FROM appointments a
                 LEFT JOIN contacts c ON a.contact_id = c.id
                 WHERE a.status = 'scheduled'
                   AND a.reminder_sent = false
                   AND a.start_at > NOW()
                   AND a.start_at <= NOW() + INTERVAL '1 hour'
                 LIMIT 20`,
            );

            for (const apt of result.rows) {
                const startTime = new Date(apt.start_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                const contact = apt.contact_name ? ` with ${apt.contact_name}` : "";
                const location = apt.location ? ` at ${apt.location}` : "";

                await this.db.query(
                    `INSERT INTO notifications (user_id, category, type, title, body, severity)
                     VALUES ($1, 'agent', 'appointment_reminder', 'Upcoming Appointment', $2, 'warning')`,
                    [apt.user_id, `"${apt.title}"${contact} starts at ${startTime}${location}.`],
                );

                await this.db.query(
                    `UPDATE appointments SET reminder_sent = true WHERE id = $1`,
                    [apt.id],
                );

                eventBus.emit({ type: "proactive.appointment_reminder", userId: apt.user_id, appointmentId: apt.id, title: apt.title });
                log.info({ appointmentId: apt.id, title: apt.title }, "Appointment reminder sent");
            }
        } catch (err) {
            log.error({ err }, "Appointment reminder check failed");
        }
    }

    /**
     * Check for overdue invoices once per day.
     * Updates status to 'overdue' and creates a notification.
     */
    private async checkOverdueInvoices(): Promise<void> {
        const now = Date.now();
        if (now - this.lastOverdueCheck < this.OVERDUE_CHECK_INTERVAL) return;
        this.lastOverdueCheck = now;

        try {
            // Mark invoices as overdue
            const overdueResult = await this.db.query(
                `UPDATE invoices SET status = 'overdue', updated_at = NOW()
                 WHERE status = 'sent' AND due_date < CURRENT_DATE
                 RETURNING id, user_id, invoice_number, total, currency, due_date`,
            );

            for (const inv of overdueResult.rows) {
                await this.db.query(
                    `INSERT INTO notifications (user_id, category, type, title, body, severity)
                     VALUES ($1, 'agent', 'invoice_overdue', 'Overdue Invoice', $2, 'critical')`,
                    [inv.user_id, `Invoice ${inv.invoice_number} (${inv.currency} ${parseFloat(inv.total).toFixed(2)}) is overdue since ${new Date(inv.due_date).toLocaleDateString()}.`],
                );

                eventBus.emit({ type: "proactive.invoice_overdue", userId: inv.user_id, invoiceId: inv.id, invoiceNumber: inv.invoice_number });
                log.info({ invoice: inv.invoice_number }, "Invoice marked as overdue");
            }

            // Notify about existing overdue invoices (summary)
            const summaryResult = await this.db.query(
                `SELECT user_id, COUNT(*)::int as count, SUM(total)::float as total, MIN(currency) as currency
                 FROM invoices WHERE status = 'overdue'
                 GROUP BY user_id`,
            );

            for (const row of summaryResult.rows) {
                if (row.count > 0) {
                    log.info({ userId: row.user_id, count: row.count, total: row.total }, "Overdue invoices summary");
                }
            }
        } catch (err) {
            log.error({ err }, "Overdue invoice check failed");
        }
    }
}
