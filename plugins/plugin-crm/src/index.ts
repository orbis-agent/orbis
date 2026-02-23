/**
 * CRM Plugin — Conversational CRM tools for Orbis.
 *
 * Gives the agent the ability to manage:
 * - Contacts (create, search, update, delete)
 * - Appointments (schedule, list, update)
 * - Invoices (create, list, update status)
 * - Deals (pipeline management)
 * - Dashboard statistics
 *
 * The plugin receives a database reference via initialize({ db }).
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";
import { generateId } from "@orbis/shared";

// ─── Database Reference ──────────────────────────────────

interface DbClient {
    query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}

let dbRef: DbClient | null = null;

// ─── Tool Definitions ────────────────────────────────────

const tools: ToolDefinition[] = [
    // ── Contacts ──────────────────────────────────────
    {
        name: "crm_create_contact",
        description: "Create a new contact in the CRM. Use this when the user mentions a new person, client, or lead they want to track.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "name", type: "string", description: "Full name of the contact", required: true },
            { name: "email", type: "string", description: "Email address", required: false },
            { name: "phone", type: "string", description: "Phone number", required: false },
            { name: "company", type: "string", description: "Company or organization", required: false },
            { name: "tags", type: "string", description: "Comma-separated tags (e.g. 'vip,design,new-york')", required: false },
            { name: "status", type: "string", description: "Contact status", required: false, enum: ["active", "inactive", "lead", "customer"] },
            { name: "source", type: "string", description: "How the contact was acquired", required: false, enum: ["manual", "web", "email", "referral"] },
            { name: "notes", type: "string", description: "Additional notes about the contact", required: false },
        ],
    },
    {
        name: "crm_search_contacts",
        description: "Search for contacts by name, email, company, tags, or status. Use this to find existing contacts before creating duplicates.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "query", type: "string", description: "Search term (matches name, email, company)", required: false },
            { name: "status", type: "string", description: "Filter by status", required: false, enum: ["active", "inactive", "lead", "customer"] },
            { name: "tag", type: "string", description: "Filter by tag", required: false },
            { name: "limit", type: "number", description: "Max results (default 20)", required: false },
        ],
    },
    {
        name: "crm_get_contact",
        description: "Get full details of a contact including their appointments, invoices, and deals.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "contact_id", type: "string", description: "The contact ID", required: true },
        ],
    },
    {
        name: "crm_update_contact",
        description: "Update a contact's information. Only the provided fields will be changed.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "contact_id", type: "string", description: "The contact ID to update", required: true },
            { name: "name", type: "string", description: "Updated name", required: false },
            { name: "email", type: "string", description: "Updated email", required: false },
            { name: "phone", type: "string", description: "Updated phone", required: false },
            { name: "company", type: "string", description: "Updated company", required: false },
            { name: "tags", type: "string", description: "Updated tags (comma-separated)", required: false },
            { name: "status", type: "string", description: "Updated status", required: false, enum: ["active", "inactive", "lead", "customer"] },
            { name: "notes", type: "string", description: "Updated notes", required: false },
        ],
    },

    // ── Appointments ─────────────────────────────────
    {
        name: "crm_create_appointment",
        description: "Schedule a new appointment or meeting. Can be linked to a contact.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "title", type: "string", description: "Title of the appointment", required: true },
            { name: "start_at", type: "string", description: "Start date/time (ISO 8601 or natural: 'tomorrow at 3pm', '2025-03-15T10:00:00')", required: true },
            { name: "end_at", type: "string", description: "End date/time (optional, defaults to 1 hour after start)", required: false },
            { name: "contact_id", type: "string", description: "Contact ID to link this appointment to", required: false },
            { name: "contact_name", type: "string", description: "Contact name to search and link (if contact_id not provided)", required: false },
            { name: "description", type: "string", description: "Details about the appointment", required: false },
            { name: "location", type: "string", description: "Meeting location or link", required: false },
        ],
    },
    {
        name: "crm_list_appointments",
        description: "List appointments. Shows upcoming appointments by default.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "status", type: "string", description: "Filter by status", required: false, enum: ["scheduled", "completed", "cancelled", "no_show"] },
            { name: "from", type: "string", description: "Start date filter (ISO 8601)", required: false },
            { name: "to", type: "string", description: "End date filter (ISO 8601)", required: false },
            { name: "upcoming", type: "boolean", description: "Show only future appointments (default true)", required: false },
            { name: "limit", type: "number", description: "Max results (default 20)", required: false },
        ],
    },
    {
        name: "crm_update_appointment",
        description: "Update an appointment. Use this to reschedule, cancel, or mark as completed.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "appointment_id", type: "string", description: "The appointment ID", required: true },
            { name: "title", type: "string", description: "Updated title", required: false },
            { name: "start_at", type: "string", description: "New start date/time", required: false },
            { name: "end_at", type: "string", description: "New end date/time", required: false },
            { name: "status", type: "string", description: "New status", required: false, enum: ["scheduled", "completed", "cancelled", "no_show"] },
            { name: "location", type: "string", description: "Updated location", required: false },
            { name: "description", type: "string", description: "Updated description", required: false },
        ],
    },

    // ── Invoices ─────────────────────────────────────
    {
        name: "crm_create_invoice",
        description: "Create a new invoice. Specify line items with description, quantity, and unit price. The total will be calculated automatically.",
        category: "utility",
        riskLevel: "medium",
        cost: 2,
        parameters: [
            { name: "contact_id", type: "string", description: "Contact to invoice", required: false },
            { name: "contact_name", type: "string", description: "Contact name to search (if contact_id not provided)", required: false },
            { name: "items", type: "string", description: "Line items as JSON array: [{\"description\":\"...\",\"quantity\":1,\"unit_price\":100}]", required: true },
            { name: "tax_rate", type: "number", description: "Tax rate percentage (e.g. 16 for 16%)", required: false },
            { name: "currency", type: "string", description: "Currency code (default USD)", required: false },
            { name: "due_date", type: "string", description: "Due date (ISO 8601 or natural: 'in 30 days')", required: false },
            { name: "notes", type: "string", description: "Additional notes for the invoice", required: false },
        ],
    },
    {
        name: "crm_list_invoices",
        description: "List invoices with optional status filter.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "status", type: "string", description: "Filter by status", required: false, enum: ["draft", "sent", "paid", "overdue", "cancelled"] },
            { name: "contact_id", type: "string", description: "Filter by contact", required: false },
            { name: "limit", type: "number", description: "Max results (default 20)", required: false },
        ],
    },
    {
        name: "crm_update_invoice",
        description: "Update an invoice status (e.g. mark as sent, paid, or cancelled).",
        category: "utility",
        riskLevel: "medium",
        cost: 1,
        parameters: [
            { name: "invoice_id", type: "string", description: "The invoice ID", required: true },
            { name: "status", type: "string", description: "New status", required: false, enum: ["draft", "sent", "paid", "overdue", "cancelled"] },
            { name: "notes", type: "string", description: "Updated notes", required: false },
        ],
    },

    // ── Deals ────────────────────────────────────────
    {
        name: "crm_create_deal",
        description: "Create a new deal in the sales pipeline. Tracks potential revenue from a contact.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "title", type: "string", description: "Deal title", required: true },
            { name: "contact_id", type: "string", description: "Contact linked to this deal", required: false },
            { name: "contact_name", type: "string", description: "Contact name to search (if contact_id not provided)", required: false },
            { name: "value", type: "number", description: "Deal value in currency", required: false },
            { name: "stage", type: "string", description: "Pipeline stage", required: false, enum: ["lead", "qualified", "proposal", "negotiation", "won", "lost"] },
            { name: "expected_close", type: "string", description: "Expected close date", required: false },
            { name: "notes", type: "string", description: "Deal notes", required: false },
        ],
    },
    {
        name: "crm_move_deal",
        description: "Move a deal to a different pipeline stage.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "deal_id", type: "string", description: "The deal ID", required: true },
            { name: "stage", type: "string", description: "New pipeline stage", required: true, enum: ["lead", "qualified", "proposal", "negotiation", "won", "lost"] },
            { name: "notes", type: "string", description: "Notes about the stage change", required: false },
        ],
    },

    // ── Dashboard ────────────────────────────────────
    {
        name: "crm_dashboard_stats",
        description: "Get CRM dashboard statistics: total contacts, upcoming appointments, revenue, open invoices, and deals pipeline summary.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [],
    },
];

// ─── Helper: Parse date string ───────────────────────────

function parseDate(input: string): Date {
    // ISO 8601
    if (/^\d{4}-\d{2}-\d{2}/.test(input)) {
        return new Date(input);
    }

    const now = new Date();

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

    // "in N days/hours/minutes"
    const inMatch = input.match(/^in\s+(\d+)\s+(minute|min|hour|hr|day|week|month)s?$/i);
    if (inMatch) {
        const value = parseInt(inMatch[1], 10);
        const unit = inMatch[2].toLowerCase();
        const ms = unit.startsWith("min") ? value * 60_000
            : unit.startsWith("h") ? value * 3_600_000
            : unit.startsWith("d") ? value * 86_400_000
            : unit.startsWith("w") ? value * 604_800_000
            : value * 2_592_000_000; // month
        return new Date(now.getTime() + ms);
    }

    // Fallback
    const parsed = new Date(input);
    if (!isNaN(parsed.getTime())) return parsed;

    // Default: tomorrow
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return tomorrow;
}

// ─── Helper: Find contact by name ────────────────────────

async function findContactByName(userId: string, name: string): Promise<string | null> {
    if (!dbRef) return null;
    const result = await dbRef.query(
        `SELECT id FROM contacts WHERE user_id = $1 AND LOWER(name) LIKE $2 AND status != 'inactive' LIMIT 1`,
        [userId, `%${name.toLowerCase()}%`],
    );
    return result.rows[0]?.id || null;
}

// ─── Helper: Generate invoice number ─────────────────────

async function generateInvoiceNumber(userId: string): Promise<string> {
    if (!dbRef) return `INV-001`;
    const result = await dbRef.query(
        `SELECT COUNT(*) as count FROM invoices WHERE user_id = $1`,
        [userId],
    );
    const count = parseInt(result.rows[0].count, 10) + 1;
    return `INV-${String(count).padStart(3, "0")}`;
}

// ─── Plugin ──────────────────────────────────────────────

const plugin: OrbisPlugin = {
    name: "crm",
    version: "0.1.0",
    description: "Conversational CRM — manage contacts, appointments, invoices, and deals through natural conversation",
    tools,

    async initialize(config) {
        dbRef = (config.db as DbClient) || null;
    },

    async execute(toolName, params, context): Promise<ToolResult> {
        if (!dbRef) {
            return { success: false, error: "CRM database not initialized." };
        }

        const userId = context.userId;

        switch (toolName) {
            // ── Contacts ──────────────────────────────
            case "crm_create_contact": {
                const id = generateId("con");
                const tags = params.tags
                    ? (params.tags as string).split(",").map(t => t.trim()).filter(Boolean)
                    : [];

                await dbRef.query(
                    `INSERT INTO contacts (id, user_id, name, email, phone, company, tags, status, source, notes)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
                    [
                        id, userId,
                        params.name as string,
                        (params.email as string) || null,
                        (params.phone as string) || null,
                        (params.company as string) || null,
                        tags,
                        (params.status as string) || "active",
                        (params.source as string) || "manual",
                        (params.notes as string) || null,
                    ],
                );

                return {
                    success: true,
                    data: {
                        id,
                        name: params.name,
                        email: params.email || null,
                        phone: params.phone || null,
                        company: params.company || null,
                        status: params.status || "active",
                        message: `Contact "${params.name}" created successfully.`,
                    },
                };
            }

            case "crm_search_contacts": {
                const limit = Math.min((params.limit as number) || 20, 50);
                let sql = `SELECT id, name, email, phone, company, tags, status, source, notes, created_at
                           FROM contacts WHERE user_id = $1 AND status != 'inactive'`;
                const sqlParams: unknown[] = [userId];

                if (params.query) {
                    sqlParams.push(`%${(params.query as string).toLowerCase()}%`);
                    sql += ` AND (LOWER(name) LIKE $${sqlParams.length} OR LOWER(email) LIKE $${sqlParams.length} OR LOWER(company) LIKE $${sqlParams.length})`;
                }
                if (params.status) {
                    sqlParams.push(params.status);
                    sql += ` AND status = $${sqlParams.length}`;
                }
                if (params.tag) {
                    sqlParams.push(params.tag);
                    sql += ` AND $${sqlParams.length} = ANY(tags)`;
                }

                sqlParams.push(limit);
                sql += ` ORDER BY updated_at DESC LIMIT $${sqlParams.length}`;

                const result = await dbRef.query(sql, sqlParams);

                return {
                    success: true,
                    data: {
                        contacts: result.rows.map(r => ({
                            id: r.id,
                            name: r.name,
                            email: r.email,
                            phone: r.phone,
                            company: r.company,
                            tags: r.tags,
                            status: r.status,
                            source: r.source,
                        })),
                        total: result.rows.length,
                    },
                };
            }

            case "crm_get_contact": {
                const contactId = params.contact_id as string;

                const contactResult = await dbRef.query(
                    `SELECT * FROM contacts WHERE id = $1 AND user_id = $2`,
                    [contactId, userId],
                );
                if (contactResult.rows.length === 0) {
                    return { success: false, error: `Contact ${contactId} not found.` };
                }

                const contact = contactResult.rows[0];

                // Get related records
                const [appointments, invoices, deals] = await Promise.all([
                    dbRef.query(
                        `SELECT id, title, start_at, status FROM appointments WHERE contact_id = $1 AND user_id = $2 ORDER BY start_at DESC LIMIT 5`,
                        [contactId, userId],
                    ),
                    dbRef.query(
                        `SELECT id, invoice_number, total, currency, status, due_date FROM invoices WHERE contact_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 5`,
                        [contactId, userId],
                    ),
                    dbRef.query(
                        `SELECT id, title, value, stage FROM deals WHERE contact_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 5`,
                        [contactId, userId],
                    ),
                ]);

                return {
                    success: true,
                    data: {
                        id: contact.id,
                        name: contact.name,
                        email: contact.email,
                        phone: contact.phone,
                        company: contact.company,
                        tags: contact.tags,
                        status: contact.status,
                        source: contact.source,
                        notes: contact.notes,
                        createdAt: contact.created_at,
                        appointments: appointments.rows,
                        invoices: invoices.rows,
                        deals: deals.rows,
                    },
                };
            }

            case "crm_update_contact": {
                const contactId = params.contact_id as string;
                const fields: string[] = [];
                const values: unknown[] = [];
                let idx = 1;

                const updatable = ["name", "email", "phone", "company", "status", "notes"] as const;
                for (const field of updatable) {
                    if (params[field] !== undefined) {
                        fields.push(`${field} = $${++idx}`);
                        values.push(params[field]);
                    }
                }

                if (params.tags !== undefined) {
                    const tags = (params.tags as string).split(",").map(t => t.trim()).filter(Boolean);
                    fields.push(`tags = $${++idx}`);
                    values.push(tags);
                }

                if (fields.length === 0) {
                    return { success: false, error: "No fields to update." };
                }

                fields.push(`updated_at = NOW()`);

                const result = await dbRef.query(
                    `UPDATE contacts SET ${fields.join(", ")} WHERE id = $1 AND user_id = $${idx + 1} RETURNING name`,
                    [contactId, ...values, userId],
                );

                if ((result.rowCount || 0) === 0) {
                    return { success: false, error: `Contact ${contactId} not found.` };
                }

                return {
                    success: true,
                    data: { message: `Contact "${result.rows[0].name}" updated.` },
                };
            }

            // ── Appointments ──────────────────────────
            case "crm_create_appointment": {
                const id = generateId("apt");
                const startAt = parseDate(params.start_at as string);
                const endAt = params.end_at
                    ? parseDate(params.end_at as string)
                    : new Date(startAt.getTime() + 3_600_000); // Default 1 hour

                let contactId = (params.contact_id as string) || null;
                if (!contactId && params.contact_name) {
                    contactId = await findContactByName(userId, params.contact_name as string);
                }

                await dbRef.query(
                    `INSERT INTO appointments (id, user_id, contact_id, title, description, start_at, end_at, location)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                    [
                        id, userId, contactId,
                        params.title as string,
                        (params.description as string) || null,
                        startAt, endAt,
                        (params.location as string) || null,
                    ],
                );

                return {
                    success: true,
                    data: {
                        id,
                        title: params.title,
                        startAt: startAt.toISOString(),
                        endAt: endAt.toISOString(),
                        contactId,
                        message: `Appointment "${params.title}" scheduled for ${startAt.toLocaleString()}.`,
                    },
                };
            }

            case "crm_list_appointments": {
                const limit = Math.min((params.limit as number) || 20, 50);
                const upcoming = params.upcoming !== false; // default true

                let sql = `SELECT a.id, a.title, a.description, a.start_at, a.end_at, a.location, a.status,
                                  c.name as contact_name, c.id as contact_id
                           FROM appointments a
                           LEFT JOIN contacts c ON a.contact_id = c.id
                           WHERE a.user_id = $1`;
                const sqlParams: unknown[] = [userId];

                if (params.status) {
                    sqlParams.push(params.status);
                    sql += ` AND a.status = $${sqlParams.length}`;
                }
                if (params.from) {
                    sqlParams.push(new Date(params.from as string));
                    sql += ` AND a.start_at >= $${sqlParams.length}`;
                }
                if (params.to) {
                    sqlParams.push(new Date(params.to as string));
                    sql += ` AND a.start_at <= $${sqlParams.length}`;
                }
                if (upcoming && !params.from) {
                    sqlParams.push(new Date());
                    sql += ` AND a.start_at >= $${sqlParams.length}`;
                }

                sqlParams.push(limit);
                sql += ` ORDER BY a.start_at ASC LIMIT $${sqlParams.length}`;

                const result = await dbRef.query(sql, sqlParams);

                return {
                    success: true,
                    data: {
                        appointments: result.rows.map(r => ({
                            id: r.id,
                            title: r.title,
                            description: r.description,
                            startAt: r.start_at,
                            endAt: r.end_at,
                            location: r.location,
                            status: r.status,
                            contactName: r.contact_name,
                            contactId: r.contact_id,
                        })),
                        total: result.rows.length,
                    },
                };
            }

            case "crm_update_appointment": {
                const aptId = params.appointment_id as string;
                const fields: string[] = [];
                const values: unknown[] = [];
                let idx = 1;

                if (params.title) { fields.push(`title = $${++idx}`); values.push(params.title); }
                if (params.start_at) { fields.push(`start_at = $${++idx}`); values.push(parseDate(params.start_at as string)); }
                if (params.end_at) { fields.push(`end_at = $${++idx}`); values.push(parseDate(params.end_at as string)); }
                if (params.status) { fields.push(`status = $${++idx}`); values.push(params.status); }
                if (params.location) { fields.push(`location = $${++idx}`); values.push(params.location); }
                if (params.description) { fields.push(`description = $${++idx}`); values.push(params.description); }

                if (fields.length === 0) {
                    return { success: false, error: "No fields to update." };
                }

                fields.push(`updated_at = NOW()`);

                const result = await dbRef.query(
                    `UPDATE appointments SET ${fields.join(", ")} WHERE id = $1 AND user_id = $${idx + 1} RETURNING title`,
                    [aptId, ...values, userId],
                );

                if ((result.rowCount || 0) === 0) {
                    return { success: false, error: `Appointment ${aptId} not found.` };
                }

                return {
                    success: true,
                    data: { message: `Appointment "${result.rows[0].title}" updated.` },
                };
            }

            // ── Invoices ──────────────────────────────
            case "crm_create_invoice": {
                const id = generateId("inv");
                const invoiceNumber = await generateInvoiceNumber(userId);

                let contactId = (params.contact_id as string) || null;
                if (!contactId && params.contact_name) {
                    contactId = await findContactByName(userId, params.contact_name as string);
                }

                // Parse items
                let items: Array<{ description: string; quantity: number; unit_price: number; total: number }>;
                try {
                    const rawItems = typeof params.items === "string"
                        ? JSON.parse(params.items as string)
                        : params.items;
                    items = (rawItems as any[]).map(item => ({
                        description: item.description || "",
                        quantity: item.quantity || 1,
                        unit_price: item.unit_price || 0,
                        total: (item.quantity || 1) * (item.unit_price || 0),
                    }));
                } catch {
                    return { success: false, error: "Invalid items format. Expected JSON array: [{\"description\":\"...\",\"quantity\":1,\"unit_price\":100}]" };
                }

                const subtotal = items.reduce((sum, item) => sum + item.total, 0);
                const taxRate = (params.tax_rate as number) || 0;
                const taxAmount = subtotal * (taxRate / 100);
                const total = subtotal + taxAmount;
                const currency = (params.currency as string) || "USD";
                const dueDate = params.due_date ? parseDate(params.due_date as string) : null;

                await dbRef.query(
                    `INSERT INTO invoices (id, user_id, contact_id, invoice_number, items, subtotal, tax_rate, tax_amount, total, currency, due_date, notes)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                    [
                        id, userId, contactId, invoiceNumber,
                        JSON.stringify(items), subtotal, taxRate, taxAmount, total, currency,
                        dueDate, (params.notes as string) || null,
                    ],
                );

                return {
                    success: true,
                    data: {
                        id,
                        invoiceNumber,
                        items,
                        subtotal,
                        taxRate,
                        taxAmount,
                        total,
                        currency,
                        status: "draft",
                        dueDate: dueDate?.toISOString() || null,
                        message: `Invoice ${invoiceNumber} created for ${currency} ${total.toFixed(2)}.`,
                    },
                };
            }

            case "crm_list_invoices": {
                const limit = Math.min((params.limit as number) || 20, 50);
                let sql = `SELECT i.id, i.invoice_number, i.items, i.subtotal, i.total, i.currency, i.status, i.due_date, i.paid_at, i.notes, i.created_at,
                                  c.name as contact_name, c.id as contact_id
                           FROM invoices i
                           LEFT JOIN contacts c ON i.contact_id = c.id
                           WHERE i.user_id = $1`;
                const sqlParams: unknown[] = [userId];

                if (params.status) {
                    sqlParams.push(params.status);
                    sql += ` AND i.status = $${sqlParams.length}`;
                }
                if (params.contact_id) {
                    sqlParams.push(params.contact_id);
                    sql += ` AND i.contact_id = $${sqlParams.length}`;
                }

                sqlParams.push(limit);
                sql += ` ORDER BY i.created_at DESC LIMIT $${sqlParams.length}`;

                const result = await dbRef.query(sql, sqlParams);

                return {
                    success: true,
                    data: {
                        invoices: result.rows.map(r => ({
                            id: r.id,
                            invoiceNumber: r.invoice_number,
                            total: parseFloat(r.total),
                            currency: r.currency,
                            status: r.status,
                            dueDate: r.due_date,
                            paidAt: r.paid_at,
                            contactName: r.contact_name,
                            contactId: r.contact_id,
                            createdAt: r.created_at,
                        })),
                        total: result.rows.length,
                    },
                };
            }

            case "crm_update_invoice": {
                const invId = params.invoice_id as string;
                const fields: string[] = [];
                const values: unknown[] = [];
                let idx = 1;

                if (params.status) {
                    fields.push(`status = $${++idx}`);
                    values.push(params.status);
                    if (params.status === "paid") {
                        fields.push(`paid_at = NOW()`);
                    }
                }
                if (params.notes) {
                    fields.push(`notes = $${++idx}`);
                    values.push(params.notes);
                }

                if (fields.length === 0) {
                    return { success: false, error: "No fields to update." };
                }

                fields.push(`updated_at = NOW()`);

                const result = await dbRef.query(
                    `UPDATE invoices SET ${fields.join(", ")} WHERE id = $1 AND user_id = $${idx + 1} RETURNING invoice_number`,
                    [invId, ...values, userId],
                );

                if ((result.rowCount || 0) === 0) {
                    return { success: false, error: `Invoice ${invId} not found.` };
                }

                return {
                    success: true,
                    data: { message: `Invoice ${result.rows[0].invoice_number} updated to "${params.status || "unchanged"}".` },
                };
            }

            // ── Deals ─────────────────────────────────
            case "crm_create_deal": {
                const id = generateId("deal");

                let contactId = (params.contact_id as string) || null;
                if (!contactId && params.contact_name) {
                    contactId = await findContactByName(userId, params.contact_name as string);
                }

                const expectedClose = params.expected_close ? parseDate(params.expected_close as string) : null;

                await dbRef.query(
                    `INSERT INTO deals (id, user_id, contact_id, title, value, stage, expected_close, notes)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                    [
                        id, userId, contactId,
                        params.title as string,
                        (params.value as number) || 0,
                        (params.stage as string) || "lead",
                        expectedClose,
                        (params.notes as string) || null,
                    ],
                );

                return {
                    success: true,
                    data: {
                        id,
                        title: params.title,
                        value: params.value || 0,
                        stage: params.stage || "lead",
                        contactId,
                        message: `Deal "${params.title}" created in ${params.stage || "lead"} stage.`,
                    },
                };
            }

            case "crm_move_deal": {
                const dealId = params.deal_id as string;
                const newStage = params.stage as string;

                const result = await dbRef.query(
                    `UPDATE deals SET stage = $2, notes = COALESCE($3, notes), updated_at = NOW()
                     WHERE id = $1 AND user_id = $4 RETURNING title, stage`,
                    [dealId, newStage, (params.notes as string) || null, userId],
                );

                if ((result.rowCount || 0) === 0) {
                    return { success: false, error: `Deal ${dealId} not found.` };
                }

                return {
                    success: true,
                    data: { message: `Deal "${result.rows[0].title}" moved to ${newStage}.` },
                };
            }

            // ── Dashboard ─────────────────────────────
            case "crm_dashboard_stats": {
                const [contacts, appointments, invoices, deals, revenue] = await Promise.all([
                    dbRef.query(`SELECT COUNT(*) as count FROM contacts WHERE user_id = $1 AND status != 'inactive'`, [userId]),
                    dbRef.query(`SELECT COUNT(*) as count FROM appointments WHERE user_id = $1 AND status = 'scheduled' AND start_at > NOW()`, [userId]),
                    dbRef.query(`SELECT status, COUNT(*) as count, COALESCE(SUM(total), 0) as total FROM invoices WHERE user_id = $1 GROUP BY status`, [userId]),
                    dbRef.query(`SELECT stage, COUNT(*) as count, COALESCE(SUM(value), 0) as total FROM deals WHERE user_id = $1 AND stage NOT IN ('won', 'lost') GROUP BY stage`, [userId]),
                    dbRef.query(
                        `SELECT COALESCE(SUM(total), 0) as revenue FROM invoices WHERE user_id = $1 AND status = 'paid' AND paid_at >= date_trunc('month', NOW())`,
                        [userId],
                    ),
                ]);

                const invoiceStats: Record<string, { count: number; total: number }> = {};
                for (const row of invoices.rows) {
                    invoiceStats[row.status] = { count: parseInt(row.count, 10), total: parseFloat(row.total) };
                }

                const dealPipeline: Record<string, { count: number; value: number }> = {};
                for (const row of deals.rows) {
                    dealPipeline[row.stage] = { count: parseInt(row.count, 10), value: parseFloat(row.total) };
                }

                return {
                    success: true,
                    data: {
                        totalContacts: parseInt(contacts.rows[0].count, 10),
                        upcomingAppointments: parseInt(appointments.rows[0].count, 10),
                        revenueThisMonth: parseFloat(revenue.rows[0].revenue),
                        invoices: invoiceStats,
                        dealPipeline,
                    },
                };
            }

            default:
                return { success: false, error: `Unknown CRM tool: ${toolName}` };
        }
    },
};

export default plugin;
