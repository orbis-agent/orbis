/**
 * CRM REST API Routes — Dashboard-facing endpoints for contacts, appointments,
 * invoices, deals, and stats.
 *
 * All routes are pre-authenticated via requireAuth middleware in server.ts.
 * userId is always taken from the authenticated request (req.userId).
 */

import { Router } from "express";
import type { DatabaseClient } from "../db/client.js";
import type { AuthenticatedRequest } from "../auth/auth.js";
import { generateId } from "@orbis/shared";
import { eventBus } from "../events/event-bus.js";

const IS_PRODUCTION = process.env.NODE_ENV === "production";

function safeError(err: unknown): { error: string } {
    if (IS_PRODUCTION) {
        return { error: "Internal server error" };
    }
    return { error: (err as Error).message || "Unknown error" };
}

export function createCrmRouter(db: DatabaseClient): Router {
    const router = Router();

    // ─── Contacts ────────────────────────────────────────

    router.get("/contacts", async (req: AuthenticatedRequest, res) => {
        try {
            const { search, status, limit: rawLimit, offset: rawOffset } = req.query;
            const limit = Math.min(parseInt(rawLimit as string || "50", 10), 100);
            const offset = parseInt(rawOffset as string || "0", 10);

            let sql = `SELECT id, name, email, phone, company, tags, status, source, notes, created_at, updated_at
                       FROM contacts WHERE user_id = $1`;
            const params: unknown[] = [req.userId!];

            if (search) {
                params.push(`%${(search as string).toLowerCase()}%`);
                sql += ` AND (LOWER(name) LIKE $${params.length} OR LOWER(email) LIKE $${params.length} OR LOWER(company) LIKE $${params.length})`;
            }
            if (status && status !== "all") {
                params.push(status);
                sql += ` AND status = $${params.length}`;
            } else {
                sql += ` AND status != 'inactive'`;
            }

            sql += ` ORDER BY updated_at DESC LIMIT $${params.push(limit)} OFFSET $${params.push(offset)}`;

            const result = await db.query(sql, params);

            // Total count for pagination
            let countSql = `SELECT COUNT(*) FROM contacts WHERE user_id = $1`;
            const countParams: unknown[] = [req.userId!];
            if (search) {
                countParams.push(`%${(search as string).toLowerCase()}%`);
                countSql += ` AND (LOWER(name) LIKE $${countParams.length} OR LOWER(email) LIKE $${countParams.length} OR LOWER(company) LIKE $${countParams.length})`;
            }
            if (status && status !== "all") {
                countParams.push(status);
                countSql += ` AND status = $${countParams.length}`;
            } else {
                countSql += ` AND status != 'inactive'`;
            }
            const countResult = await db.query(countSql, countParams);

            res.json({
                contacts: result.rows,
                total: parseInt(countResult.rows[0].count, 10),
                limit,
                offset,
            });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.get("/contacts/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const contactResult = await db.query(
                `SELECT * FROM contacts WHERE id = $1 AND user_id = $2`,
                [req.params.id, req.userId!],
            );
            if (contactResult.rows.length === 0) {
                res.status(404).json({ error: "Contact not found" });
                return;
            }

            const contact = contactResult.rows[0];

            const [appointments, invoices, deals] = await Promise.all([
                db.query(
                    `SELECT id, title, start_at, end_at, status FROM appointments WHERE contact_id = $1 AND user_id = $2 ORDER BY start_at DESC LIMIT 10`,
                    [req.params.id, req.userId!],
                ),
                db.query(
                    `SELECT id, invoice_number, total, currency, status, due_date FROM invoices WHERE contact_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 10`,
                    [req.params.id, req.userId!],
                ),
                db.query(
                    `SELECT id, title, value, stage FROM deals WHERE contact_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 10`,
                    [req.params.id, req.userId!],
                ),
            ]);

            res.json({
                ...contact,
                appointments: appointments.rows,
                invoices: invoices.rows,
                deals: deals.rows,
            });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.post("/contacts", async (req: AuthenticatedRequest, res) => {
        try {
            const { name, email, phone, company, tags, status, source, notes } = req.body;
            if (!name) {
                res.status(400).json({ error: "Name is required" });
                return;
            }

            const id = generateId("con");
            const tagArray = Array.isArray(tags) ? tags : (tags || "").split(",").map((t: string) => t.trim()).filter(Boolean);

            await db.query(
                `INSERT INTO contacts (id, user_id, name, email, phone, company, tags, status, source, notes)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
                [id, req.userId!, name, email || null, phone || null, company || null, tagArray, status || "active", source || "manual", notes || null],
            );

            const contact = { id, name, email, phone, company, tags: tagArray, status: status || "active" };
            eventBus.emit({ type: "crm.contact.created", userId: req.userId!, contactId: id, name });
            res.status(201).json(contact);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.put("/contacts/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const { name, email, phone, company, tags, status, notes } = req.body;
            const sets: string[] = [];
            const values: unknown[] = [req.params.id, req.userId!];
            let idx = 2;

            if (name !== undefined) { sets.push(`name = $${++idx}`); values.push(name); }
            if (email !== undefined) { sets.push(`email = $${++idx}`); values.push(email); }
            if (phone !== undefined) { sets.push(`phone = $${++idx}`); values.push(phone); }
            if (company !== undefined) { sets.push(`company = $${++idx}`); values.push(company); }
            if (tags !== undefined) {
                const tagArray = Array.isArray(tags) ? tags : tags.split(",").map((t: string) => t.trim()).filter(Boolean);
                sets.push(`tags = $${++idx}`); values.push(tagArray);
            }
            if (status !== undefined) { sets.push(`status = $${++idx}`); values.push(status); }
            if (notes !== undefined) { sets.push(`notes = $${++idx}`); values.push(notes); }

            if (sets.length === 0) {
                res.status(400).json({ error: "No fields to update" });
                return;
            }

            sets.push(`updated_at = NOW()`);

            const result = await db.query(
                `UPDATE contacts SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2 RETURNING *`,
                values,
            );

            if ((result.rowCount || 0) === 0) {
                res.status(404).json({ error: "Contact not found" });
                return;
            }

            eventBus.emit({ type: "crm.contact.updated", userId: req.userId!, contactId: req.params.id as string, changes: req.body });
            res.json(result.rows[0]);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.delete("/contacts/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const result = await db.query(
                `UPDATE contacts SET status = 'inactive', updated_at = NOW() WHERE id = $1 AND user_id = $2`,
                [req.params.id, req.userId!],
            );
            if ((result.rowCount || 0) === 0) {
                res.status(404).json({ error: "Contact not found" });
                return;
            }
            res.json({ message: "Contact deleted" });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Appointments ────────────────────────────────────

    router.get("/appointments", async (req: AuthenticatedRequest, res) => {
        try {
            const { from, to, status, limit: rawLimit } = req.query;
            const limit = Math.min(parseInt(rawLimit as string || "50", 10), 100);

            let sql = `SELECT a.*, c.name as contact_name
                       FROM appointments a
                       LEFT JOIN contacts c ON a.contact_id = c.id
                       WHERE a.user_id = $1`;
            const params: unknown[] = [req.userId!];

            if (from) { params.push(new Date(from as string)); sql += ` AND a.start_at >= $${params.length}`; }
            if (to) { params.push(new Date(to as string)); sql += ` AND a.start_at <= $${params.length}`; }
            if (status) { params.push(status); sql += ` AND a.status = $${params.length}`; }

            sql += ` ORDER BY a.start_at ASC LIMIT $${params.push(limit)}`;

            const result = await db.query(sql, params);
            res.json({ appointments: result.rows });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.post("/appointments", async (req: AuthenticatedRequest, res) => {
        try {
            const { title, start_at, end_at, contact_id, description, location } = req.body;
            if (!title || !start_at) {
                res.status(400).json({ error: "Title and start_at are required" });
                return;
            }

            const id = generateId("apt");
            const startAt = new Date(start_at);
            const endAt = end_at ? new Date(end_at) : new Date(startAt.getTime() + 3_600_000);

            await db.query(
                `INSERT INTO appointments (id, user_id, contact_id, title, description, start_at, end_at, location)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [id, req.userId!, contact_id || null, title, description || null, startAt, endAt, location || null],
            );

            eventBus.emit({ type: "crm.appointment.created", userId: req.userId!, appointmentId: id, title, startAt: startAt.toISOString() });
            res.status(201).json({ id, title, start_at: startAt, end_at: endAt, contact_id, status: "scheduled" });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.put("/appointments/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const { title, start_at, end_at, status, location, description } = req.body;
            const sets: string[] = [];
            const values: unknown[] = [req.params.id, req.userId!];
            let idx = 2;

            if (title !== undefined) { sets.push(`title = $${++idx}`); values.push(title); }
            if (start_at !== undefined) { sets.push(`start_at = $${++idx}`); values.push(new Date(start_at)); }
            if (end_at !== undefined) { sets.push(`end_at = $${++idx}`); values.push(new Date(end_at)); }
            if (status !== undefined) { sets.push(`status = $${++idx}`); values.push(status); }
            if (location !== undefined) { sets.push(`location = $${++idx}`); values.push(location); }
            if (description !== undefined) { sets.push(`description = $${++idx}`); values.push(description); }

            if (sets.length === 0) {
                res.status(400).json({ error: "No fields to update" });
                return;
            }

            sets.push(`updated_at = NOW()`);

            const result = await db.query(
                `UPDATE appointments SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2 RETURNING *`,
                values,
            );

            if ((result.rowCount || 0) === 0) {
                res.status(404).json({ error: "Appointment not found" });
                return;
            }

            eventBus.emit({ type: "crm.appointment.updated", userId: req.userId!, appointmentId: req.params.id as string, changes: req.body });
            res.json(result.rows[0]);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Invoices ────────────────────────────────────────

    router.get("/invoices", async (req: AuthenticatedRequest, res) => {
        try {
            const { status, contact_id, limit: rawLimit } = req.query;
            const limit = Math.min(parseInt(rawLimit as string || "50", 10), 100);

            let sql = `SELECT i.*, c.name as contact_name
                       FROM invoices i
                       LEFT JOIN contacts c ON i.contact_id = c.id
                       WHERE i.user_id = $1`;
            const params: unknown[] = [req.userId!];

            if (status) { params.push(status); sql += ` AND i.status = $${params.length}`; }
            if (contact_id) { params.push(contact_id); sql += ` AND i.contact_id = $${params.length}`; }

            sql += ` ORDER BY i.created_at DESC LIMIT $${params.push(limit)}`;

            const result = await db.query(sql, params);
            res.json({ invoices: result.rows });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.post("/invoices", async (req: AuthenticatedRequest, res) => {
        try {
            const { contact_id, items, tax_rate, currency, due_date, notes } = req.body;
            if (!items || !Array.isArray(items)) {
                res.status(400).json({ error: "Items array is required" });
                return;
            }

            const id = generateId("inv");

            // Generate invoice number
            const countResult = await db.query(`SELECT COUNT(*) FROM invoices WHERE user_id = $1`, [req.userId!]);
            const invoiceNumber = `INV-${String(parseInt(countResult.rows[0].count, 10) + 1).padStart(3, "0")}`;

            const processedItems = items.map((item: any) => ({
                description: item.description || "",
                quantity: item.quantity || 1,
                unit_price: item.unit_price || 0,
                total: (item.quantity || 1) * (item.unit_price || 0),
            }));

            const subtotal = processedItems.reduce((sum: number, i: any) => sum + i.total, 0);
            const taxRateNum = tax_rate || 0;
            const taxAmount = subtotal * (taxRateNum / 100);
            const total = subtotal + taxAmount;

            await db.query(
                `INSERT INTO invoices (id, user_id, contact_id, invoice_number, items, subtotal, tax_rate, tax_amount, total, currency, due_date, notes)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                [id, req.userId!, contact_id || null, invoiceNumber, JSON.stringify(processedItems),
                 subtotal, taxRateNum, taxAmount, total, currency || "USD",
                 due_date ? new Date(due_date) : null, notes || null],
            );

            eventBus.emit({ type: "crm.invoice.created", userId: req.userId!, invoiceId: id, invoiceNumber, total });
            res.status(201).json({ id, invoiceNumber, items: processedItems, subtotal, taxAmount, total, currency: currency || "USD", status: "draft" });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.put("/invoices/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const { status, notes } = req.body;
            const sets: string[] = [];
            const values: unknown[] = [req.params.id, req.userId!];
            let idx = 2;

            if (status !== undefined) {
                sets.push(`status = $${++idx}`); values.push(status);
                if (status === "paid") sets.push(`paid_at = NOW()`);
            }
            if (notes !== undefined) { sets.push(`notes = $${++idx}`); values.push(notes); }

            if (sets.length === 0) {
                res.status(400).json({ error: "No fields to update" });
                return;
            }

            sets.push(`updated_at = NOW()`);

            const result = await db.query(
                `UPDATE invoices SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2 RETURNING *`,
                values,
            );

            if ((result.rowCount || 0) === 0) {
                res.status(404).json({ error: "Invoice not found" });
                return;
            }

            eventBus.emit({ type: "crm.invoice.updated", userId: req.userId!, invoiceId: req.params.id as string, status: (req.body.status as string) || "" });
            res.json(result.rows[0]);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Deals ───────────────────────────────────────────

    router.get("/deals", async (req: AuthenticatedRequest, res) => {
        try {
            const { stage, limit: rawLimit } = req.query;
            const limit = Math.min(parseInt(rawLimit as string || "50", 10), 100);

            let sql = `SELECT d.*, c.name as contact_name
                       FROM deals d
                       LEFT JOIN contacts c ON d.contact_id = c.id
                       WHERE d.user_id = $1`;
            const params: unknown[] = [req.userId!];

            if (stage) { params.push(stage); sql += ` AND d.stage = $${params.length}`; }

            sql += ` ORDER BY d.created_at DESC LIMIT $${params.push(limit)}`;

            const result = await db.query(sql, params);
            res.json({ deals: result.rows });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.post("/deals", async (req: AuthenticatedRequest, res) => {
        try {
            const { title, contact_id, value, stage, expected_close, notes } = req.body;
            if (!title) {
                res.status(400).json({ error: "Title is required" });
                return;
            }

            const id = generateId("deal");
            await db.query(
                `INSERT INTO deals (id, user_id, contact_id, title, value, stage, expected_close, notes)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [id, req.userId!, contact_id || null, title, value || 0, stage || "lead",
                 expected_close ? new Date(expected_close) : null, notes || null],
            );

            eventBus.emit({ type: "crm.deal.created", userId: req.userId!, dealId: id, title, value: value || 0 });
            res.status(201).json({ id, title, value: value || 0, stage: stage || "lead" });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    router.put("/deals/:id", async (req: AuthenticatedRequest, res) => {
        try {
            const { title, stage, value, expected_close, notes } = req.body;
            const sets: string[] = [];
            const values: unknown[] = [req.params.id, req.userId!];
            let idx = 2;

            if (title !== undefined) { sets.push(`title = $${++idx}`); values.push(title); }
            if (stage !== undefined) { sets.push(`stage = $${++idx}`); values.push(stage); }
            if (value !== undefined) { sets.push(`value = $${++idx}`); values.push(value); }
            if (expected_close !== undefined) { sets.push(`expected_close = $${++idx}`); values.push(expected_close ? new Date(expected_close) : null); }
            if (notes !== undefined) { sets.push(`notes = $${++idx}`); values.push(notes); }

            if (sets.length === 0) {
                res.status(400).json({ error: "No fields to update" });
                return;
            }

            sets.push(`updated_at = NOW()`);

            const result = await db.query(
                `UPDATE deals SET ${sets.join(", ")} WHERE id = $1 AND user_id = $2 RETURNING *`,
                values,
            );

            if ((result.rowCount || 0) === 0) {
                res.status(404).json({ error: "Deal not found" });
                return;
            }

            eventBus.emit({ type: "crm.deal.updated", userId: req.userId!, dealId: req.params.id as string, stage: (req.body.stage as string) || "" });
            res.json(result.rows[0]);
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    // ─── Stats ───────────────────────────────────────────

    router.get("/stats", async (req: AuthenticatedRequest, res) => {
        try {
            const [contacts, appointments, invoiceStats, dealStats, revenue] = await Promise.all([
                db.query(`SELECT COUNT(*) FROM contacts WHERE user_id = $1 AND status != 'inactive'`, [req.userId!]),
                db.query(`SELECT COUNT(*) FROM appointments WHERE user_id = $1 AND status = 'scheduled' AND start_at > NOW()`, [req.userId!]),
                db.query(`SELECT status, COUNT(*)::int as count, COALESCE(SUM(total), 0)::float as total FROM invoices WHERE user_id = $1 GROUP BY status`, [req.userId!]),
                db.query(`SELECT stage, COUNT(*)::int as count, COALESCE(SUM(value), 0)::float as total FROM deals WHERE user_id = $1 AND stage NOT IN ('won', 'lost') GROUP BY stage`, [req.userId!]),
                db.query(`SELECT COALESCE(SUM(total), 0)::float as revenue FROM invoices WHERE user_id = $1 AND status = 'paid' AND paid_at >= date_trunc('month', NOW())`, [req.userId!]),
            ]);

            const invoices: Record<string, { count: number; total: number }> = {};
            for (const row of invoiceStats.rows) {
                invoices[row.status] = { count: row.count, total: row.total };
            }

            const pipeline: Record<string, { count: number; value: number }> = {};
            for (const row of dealStats.rows) {
                pipeline[row.stage] = { count: row.count, value: row.total };
            }

            res.json({
                totalContacts: parseInt(contacts.rows[0].count, 10),
                upcomingAppointments: parseInt(appointments.rows[0].count, 10),
                revenueThisMonth: revenue.rows[0].revenue,
                invoices,
                pipeline,
            });
        } catch (err) {
            res.status(500).json(safeError(err));
        }
    });

    return router;
}
