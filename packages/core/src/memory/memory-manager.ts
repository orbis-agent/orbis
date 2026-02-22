/**
 * Memory Manager — OpenClaw-inspired persistent memory system.
 *
 * Short-term: conversation context (managed by agent loop).
 * Long-term: user preferences, facts, instructions (persisted to DB).
 *
 * Key difference from OpenClaw: we use PostgreSQL directly instead of
 * Supabase, making Orbis fully self-hosteable without external services.
 */

import type { Memory, MemoryCategory, MemoryStore } from "@orbis/shared";
import type { DatabaseClient } from "../db/client.js";

export class MemoryManager implements MemoryStore {
    constructor(private db: DatabaseClient) {}

    async get(key: string, userId?: string): Promise<Memory | null> {
        const result = await this.db.query(
            `SELECT key, content, category, created_at, updated_at, access_count
             FROM memories WHERE key = $1 ${userId ? "AND user_id = $2" : ""}
             LIMIT 1`,
            userId ? [key, userId] : [key],
        );
        if (result.rows.length === 0) return null;

        // Bump access count
        await this.db.query(
            `UPDATE memories SET access_count = access_count + 1 WHERE key = $1`,
            [key],
        );

        const row = result.rows[0];
        return {
            key: row.key,
            content: row.content,
            category: row.category,
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at),
            accessCount: row.access_count + 1,
        };
    }

    async set(key: string, content: string, category: MemoryCategory, userId?: string): Promise<void> {
        await this.db.query(
            `INSERT INTO memories (key, content, category, user_id, updated_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (key, user_id) DO UPDATE SET
                content = $2, category = $3, updated_at = NOW()`,
            [key, content, category, userId || "system"],
        );
    }

    async search(query: string, limit: number = 10, userId?: string): Promise<Memory[]> {
        // Simple keyword search — can be upgraded to vector search later
        const result = await this.db.query(
            `SELECT key, content, category, created_at, updated_at, access_count
             FROM memories
             WHERE content ILIKE $1 ${userId ? "AND user_id = $2" : ""}
             ORDER BY updated_at DESC
             LIMIT $${userId ? 3 : 2}`,
            userId ? [`%${query}%`, userId, limit] : [`%${query}%`, limit],
        );
        return result.rows.map(this.rowToMemory);
    }

    async list(userId?: string, category?: MemoryCategory): Promise<Memory[]> {
        let sql = `SELECT key, content, category, created_at, updated_at, access_count FROM memories`;
        const params: unknown[] = [];
        const conditions: string[] = [];

        if (userId) {
            params.push(userId);
            conditions.push(`user_id = $${params.length}`);
        }
        if (category) {
            params.push(category);
            conditions.push(`category = $${params.length}`);
        }
        if (conditions.length > 0) {
            sql += ` WHERE ${conditions.join(" AND ")}`;
        }
        sql += ` ORDER BY updated_at DESC LIMIT 50`;

        const result = await this.db.query(sql, params);
        return result.rows.map(this.rowToMemory);
    }

    async delete(key: string, userId?: string): Promise<void> {
        await this.db.query(
            `DELETE FROM memories WHERE key = $1 ${userId ? "AND user_id = $2" : ""}`,
            userId ? [key, userId] : [key],
        );
    }

    /** Build a context string from user memories for the system prompt */
    async buildContext(userId: string): Promise<string> {
        const memories = await this.list(userId);
        if (memories.length === 0) return "";

        const sections: Record<string, string[]> = {};
        for (const mem of memories) {
            if (!sections[mem.category]) sections[mem.category] = [];
            sections[mem.category].push(`- ${mem.key}: ${mem.content}`);
        }

        let context = "## User Memory\n";
        for (const [category, items] of Object.entries(sections)) {
            context += `### ${category}\n${items.join("\n")}\n`;
        }
        return context;
    }

    private rowToMemory(row: any): Memory {
        return {
            key: row.key,
            content: row.content,
            category: row.category,
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at),
            accessCount: row.access_count,
        };
    }
}
