import { describe, it, expect, vi, beforeEach } from "vitest";
import plugin from "./index.js";

// Mock database client
function createMockDb() {
    return {
        query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    };
}

const mockContext = {
    userId: "usr_test123",
    sessionId: "sess_test",
};

describe("CRM Plugin", () => {
    let mockDb: ReturnType<typeof createMockDb>;

    beforeEach(async () => {
        mockDb = createMockDb();
        await plugin.initialize!({ db: mockDb });
    });

    describe("metadata", () => {
        it("has correct name and version", () => {
            expect(plugin.name).toBe("crm");
            expect(plugin.version).toBe("0.1.0");
        });

        it("exposes 13 tools", () => {
            expect(plugin.tools).toHaveLength(13);
        });

        it("all tools have required fields", () => {
            for (const tool of plugin.tools) {
                expect(tool.name).toBeDefined();
                expect(tool.description).toBeDefined();
                expect(tool.riskLevel).toMatch(/^(low|medium|high)$/);
            }
        });
    });

    describe("crm_create_contact", () => {
        it("inserts a contact and returns success", async () => {
            const result = await plugin.execute!(
                "crm_create_contact",
                { name: "Maria Garcia", email: "maria@test.com", company: "ACME" },
                mockContext as any,
            );

            expect(result.success).toBe(true);
            expect(result.data?.name).toBe("Maria Garcia");
            expect(mockDb.query).toHaveBeenCalledTimes(1);

            const [sql, params] = mockDb.query.mock.calls[0];
            expect(sql).toContain("INSERT INTO contacts");
            expect(params[2]).toBe("Maria Garcia");
            expect(params[3]).toBe("maria@test.com");
        });
    });

    describe("crm_search_contacts", () => {
        it("searches with query parameter", async () => {
            mockDb.query.mockResolvedValue({
                rows: [{ id: "con_1", name: "Maria", email: "m@t.com", phone: null, company: "ACME", tags: [], status: "active", source: "manual" }],
                rowCount: 1,
            });

            const result = await plugin.execute!(
                "crm_search_contacts",
                { query: "Maria" },
                mockContext as any,
            );

            expect(result.success).toBe(true);
            expect(result.data?.contacts).toHaveLength(1);

            const [sql] = mockDb.query.mock.calls[0];
            expect(sql).toContain("LOWER(name) LIKE");
        });
    });

    describe("crm_get_contact", () => {
        it("returns error when contact not found", async () => {
            const result = await plugin.execute!(
                "crm_get_contact",
                { contact_id: "con_nonexistent" },
                mockContext as any,
            );

            expect(result.success).toBe(false);
            expect(result.error).toContain("not found");
        });
    });

    describe("crm_create_deal", () => {
        it("creates a deal with title and value", async () => {
            const result = await plugin.execute!(
                "crm_create_deal",
                { title: "Website Redesign", value: 5000, stage: "proposal" },
                mockContext as any,
            );

            expect(result.success).toBe(true);
            expect(result.data?.title).toBe("Website Redesign");
            expect(result.data?.stage).toBe("proposal");

            const [sql, params] = mockDb.query.mock.calls[0];
            expect(sql).toContain("INSERT INTO deals");
            expect(params[4]).toBe(5000);
        });
    });

    describe("crm_dashboard_stats", () => {
        it("fetches all stat queries in parallel", async () => {
            mockDb.query
                .mockResolvedValueOnce({ rows: [{ count: "5" }], rowCount: 1 })      // contacts
                .mockResolvedValueOnce({ rows: [{ count: "3" }], rowCount: 1 })      // appointments
                .mockResolvedValueOnce({ rows: [], rowCount: 0 })                     // invoices
                .mockResolvedValueOnce({ rows: [], rowCount: 0 })                     // deals
                .mockResolvedValueOnce({ rows: [{ revenue: "1500" }], rowCount: 1 }); // revenue

            const result = await plugin.execute!(
                "crm_dashboard_stats",
                {},
                mockContext as any,
            );

            expect(result.success).toBe(true);
            expect(result.data?.totalContacts).toBe(5);
            expect(result.data?.upcomingAppointments).toBe(3);
            expect(result.data?.revenueThisMonth).toBe(1500);
            expect(mockDb.query).toHaveBeenCalledTimes(5);
        });
    });

    describe("unknown tool", () => {
        it("returns error for unknown tool name", async () => {
            const result = await plugin.execute!(
                "crm_nonexistent_tool",
                {},
                mockContext as any,
            );
            expect(result.success).toBe(false);
            expect(result.error).toContain("Unknown CRM tool");
        });
    });

    describe("uninitialized database", () => {
        it("returns error when db is not initialized", async () => {
            await plugin.initialize!({});
            const result = await plugin.execute!(
                "crm_create_contact",
                { name: "Test" },
                mockContext as any,
            );
            expect(result.success).toBe(false);
            expect(result.error).toContain("not initialized");
        });
    });
});
