/**
 * Memory Manager — OpenClaw-inspired persistent memory system with semantic search.
 *
 * Short-term: conversation context (managed by agent loop).
 * Long-term: user preferences, facts, instructions (persisted to DB).
 *
 * Hybrid search: vector similarity (70%) + keyword matching (30%)
 * Embeddings via OpenAI text-embedding-3-small (1536 dims).
 *
 * Falls back gracefully to keyword-only search when OpenAI key is not set.
 */

import type { Memory, MemoryCategory, MemoryStore } from "@orbis/shared";
import type { DatabaseClient } from "../db/client.js";
import { redactPii } from "../security/pii-guard.js";
import { eventBus } from "../events/event-bus.js";

/** Generate an embedding vector using OpenAI's API */
async function generateEmbedding(text: string): Promise<number[] | null> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return null;

    try {
        const response = await fetch("https://api.openai.com/v1/embeddings", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model: "text-embedding-3-small",
                input: text,
            }),
        });

        if (!response.ok) {
            console.warn("[MEMORY] Embedding generation failed:", response.statusText);
            return null;
        }

        const data: any = await response.json();
        return data.data[0].embedding;
    } catch (err) {
        console.warn("[MEMORY] Embedding error:", (err as Error).message);
        return null;
    }
}

/** Format a vector array for PostgreSQL pgvector */
function vectorToSql(vec: number[]): string {
    return `[${vec.join(",")}]`;
}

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
        // Redact financial PII (SSN, cards) but keep emails/phones for agent functionality
        const safeContent = redactPii(content, "storage");
        const embedding = await generateEmbedding(`${key}: ${safeContent}`);

        if (embedding) {
            await this.db.query(
                `INSERT INTO memories (key, content, category, user_id, embedding, updated_at)
                 VALUES ($1, $2, $3, $4, $5::vector, NOW())
                 ON CONFLICT (key, user_id) DO UPDATE SET
                    content = $2, category = $3, embedding = $5::vector, updated_at = NOW()`,
                [key, safeContent, category, userId || "system", vectorToSql(embedding)],
            );
        } else {
            await this.db.query(
                `INSERT INTO memories (key, content, category, user_id, updated_at)
                 VALUES ($1, $2, $3, $4, NOW())
                 ON CONFLICT (key, user_id) DO UPDATE SET
                    content = $2, category = $3, updated_at = NOW()`,
                [key, safeContent, category, userId || "system"],
            );
        }

        eventBus.emit({ type: "memory.stored", userId: userId || "system", key, category });
    }

    /**
     * Hybrid search: combines vector similarity with keyword matching.
     * Score = 0.7 * cosine_similarity + 0.3 * keyword_match
     * Falls back to keyword-only when embeddings are unavailable.
     */
    async search(query: string, limit: number = 10, userId?: string): Promise<Memory[]> {
        const queryEmbedding = await generateEmbedding(query);

        if (queryEmbedding) {
            // Hybrid: vector + keyword
            const sql = `
                SELECT key, content, category, created_at, updated_at, access_count,
                    CASE WHEN embedding IS NOT NULL
                        THEN 0.7 * (1 - (embedding <=> $1::vector)) +
                             0.3 * CASE WHEN content ILIKE $2 THEN 1.0 ELSE 0.0 END
                        ELSE CASE WHEN content ILIKE $2 THEN 0.5 ELSE 0.0 END
                    END AS relevance
                FROM memories
                WHERE ${userId ? "user_id = $3 AND" : ""}
                    (embedding IS NOT NULL OR content ILIKE $2)
                ORDER BY relevance DESC
                LIMIT $${userId ? 4 : 3}`;

            const params = userId
                ? [vectorToSql(queryEmbedding), `%${query}%`, userId, limit]
                : [vectorToSql(queryEmbedding), `%${query}%`, limit];

            const result = await this.db.query(sql, params);
            return result.rows.map(this.rowToMemory);
        }

        // Fallback: keyword-only search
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

    /**
     * Semantic recall: find memories most relevant to a given context.
     * Used by the agent to auto-inject relevant memories into conversations.
     */
    async recall(context: string, userId?: string, limit: number = 5): Promise<Memory[]> {
        const embedding = await generateEmbedding(context);
        if (!embedding) return [];

        const sql = userId
            ? `SELECT key, content, category, created_at, updated_at, access_count,
                      1 - (embedding <=> $1::vector) AS similarity
               FROM memories
               WHERE user_id = $2 AND embedding IS NOT NULL
               ORDER BY embedding <=> $1::vector
               LIMIT $3`
            : `SELECT key, content, category, created_at, updated_at, access_count,
                      1 - (embedding <=> $1::vector) AS similarity
               FROM memories
               WHERE embedding IS NOT NULL
               ORDER BY embedding <=> $1::vector
               LIMIT $2`;

        const params = userId
            ? [vectorToSql(embedding), userId, limit]
            : [vectorToSql(embedding), limit];

        const result = await this.db.query(sql, params);

        // Only return memories with > 0.3 similarity
        return result.rows
            .filter((r: any) => r.similarity > 0.3)
            .map(this.rowToMemory);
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
    async buildContext(userId: string, conversationContext?: string): Promise<string> {
        // If we have conversation context, use semantic recall to find relevant memories
        let memories: Memory[];
        if (conversationContext) {
            const recalled = await this.recall(conversationContext, userId, 10);
            const allMemories = await this.list(userId);
            // Merge: recalled memories first, then remaining by recency
            const recalledKeys = new Set(recalled.map(m => m.key));
            const remaining = allMemories.filter(m => !recalledKeys.has(m.key)).slice(0, 10);
            memories = [...recalled, ...remaining];
        } else {
            memories = await this.list(userId);
        }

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
