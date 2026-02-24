/**
 * KnowledgeGraph — Entity-relationship memory layer.
 *
 * Extracts entities (people, companies, projects, topics) and their
 * relationships from conversations, then provides graph-aware context
 * for richer system prompts.
 *
 * - 1 lightweight LLM call per conversation turn (max 256 tokens, temp 0.1)
 * - Runs async (fire-and-forget) — zero latency impact
 * - BFS traversal for multi-hop relationship queries
 * - Embeddings for semantic entity search
 */

import type { Entity, Relationship, CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { DatabaseClient } from "../db/client.js";
import { truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";

interface ExtractedEntity {
    name: string;
    type: string;
    properties?: Record<string, unknown>;
}

interface ExtractedRelationship {
    source: string;
    target: string;
    relation: string;
}

interface ExtractionResult {
    entities: ExtractedEntity[];
    relationships: ExtractedRelationship[];
}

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

        if (!response.ok) return null;
        const data: any = await response.json();
        return data.data[0].embedding;
    } catch {
        return null;
    }
}

function vectorToSql(vec: number[]): string {
    return `[${vec.join(",")}]`;
}

export class KnowledgeGraph {
    constructor(
        private provider: LLMProvider,
        private db: DatabaseClient,
        private config: CognitionConfig,
    ) {}

    /**
     * Extract entities and relationships from a conversation turn.
     * Designed to be called with fire-and-forget (no await needed).
     */
    async extractEntities(
        userId: string,
        userMessage: string,
        assistantResponse: string,
    ): Promise<void> {
        if (!this.config.enableKnowledgeGraph) return;

        try {
            const result = await this.callExtraction(userMessage, assistantResponse);
            if (!result || (result.entities.length === 0 && result.relationships.length === 0)) return;

            // Upsert entities
            const entityIds = new Map<string, number>();
            for (const entity of result.entities) {
                const id = await this.upsertEntity(userId, entity);
                if (id !== null) {
                    entityIds.set(`${entity.name}::${entity.type}`, id);
                }
            }

            // Upsert relationships
            for (const rel of result.relationships) {
                await this.upsertRelationship(userId, rel, entityIds);
            }
        } catch (err) {
            console.error("[KNOWLEDGE_GRAPH] Extraction failed:", (err as Error).message);
        }
    }

    /**
     * Query the graph for entities related to a given entity name.
     * Uses BFS to traverse up to `depth` hops.
     */
    async query(userId: string, entityName: string, depth: number = 2): Promise<{
        entities: Entity[];
        relationships: Relationship[];
    }> {
        const entities: Entity[] = [];
        const relationships: Relationship[] = [];
        const visited = new Set<number>();
        const queue: { id: number; currentDepth: number }[] = [];

        // Find the starting entity
        const startResult = await this.db.query(
            `SELECT id, name, entity_type, properties FROM entities
             WHERE user_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1`,
            [userId, entityName],
        );

        if (startResult.rows.length === 0) return { entities, relationships };

        const startRow = startResult.rows[0];
        const startEntity: Entity = {
            id: startRow.id,
            name: startRow.name,
            entityType: startRow.entity_type,
            properties: startRow.properties || {},
        };
        entities.push(startEntity);
        visited.add(startEntity.id);
        queue.push({ id: startEntity.id, currentDepth: 0 });

        // BFS traversal
        while (queue.length > 0) {
            const current = queue.shift()!;
            if (current.currentDepth >= depth) continue;

            const relResult = await this.db.query(
                `SELECT r.source_id, r.target_id, r.relation_type, r.weight,
                        e.id AS neighbor_id, e.name, e.entity_type, e.properties
                 FROM relationships r
                 JOIN entities e ON (
                     CASE WHEN r.source_id = $1 THEN r.target_id ELSE r.source_id END = e.id
                 )
                 WHERE r.user_id = $2 AND (r.source_id = $1 OR r.target_id = $1)
                 LIMIT 20`,
                [current.id, userId],
            );

            for (const row of relResult.rows) {
                relationships.push({
                    sourceId: row.source_id,
                    targetId: row.target_id,
                    relationType: row.relation_type,
                    weight: parseFloat(row.weight),
                });

                if (!visited.has(row.neighbor_id)) {
                    visited.add(row.neighbor_id);
                    entities.push({
                        id: row.neighbor_id,
                        name: row.name,
                        entityType: row.entity_type,
                        properties: row.properties || {},
                    });
                    queue.push({ id: row.neighbor_id, currentDepth: current.currentDepth + 1 });
                }
            }
        }

        return { entities, relationships };
    }

    /**
     * Build a context string from the knowledge graph for the system prompt.
     * Finds entities semantically related to the current query.
     */
    async buildGraphContext(userId: string, queryText: string): Promise<string> {
        if (!this.config.enableKnowledgeGraph) return "";

        try {
            // Find relevant entities via semantic search
            const embedding = await generateEmbedding(queryText);
            let relevantEntities: any[];

            if (embedding) {
                const result = await this.db.query(
                    `SELECT name, entity_type, properties,
                            1 - (embedding <=> $1::vector) AS similarity
                     FROM entities
                     WHERE user_id = $2 AND embedding IS NOT NULL
                     ORDER BY embedding <=> $1::vector
                     LIMIT 5`,
                    [vectorToSql(embedding), userId],
                );
                relevantEntities = result.rows.filter((r: any) => r.similarity > 0.3);
            } else {
                // Fallback: keyword match
                const result = await this.db.query(
                    `SELECT name, entity_type, properties FROM entities
                     WHERE user_id = $1 AND (name ILIKE $2 OR properties::text ILIKE $2)
                     ORDER BY updated_at DESC LIMIT 5`,
                    [userId, `%${queryText.substring(0, 100)}%`],
                );
                relevantEntities = result.rows;
            }

            if (relevantEntities.length === 0) return "";

            // Build context with relationships for each relevant entity
            const sections: string[] = ["## Knowledge Graph"];

            for (const entity of relevantEntities) {
                const graph = await this.query(userId, entity.name, 1);
                if (graph.entities.length <= 1) {
                    sections.push(`- **${entity.name}** (${entity.entity_type})`);
                    continue;
                }

                const relations = graph.relationships.map(r => {
                    const source = graph.entities.find(e => e.id === r.sourceId);
                    const target = graph.entities.find(e => e.id === r.targetId);
                    return `  - ${source?.name || "?"} → ${r.relationType} → ${target?.name || "?"}`;
                });
                sections.push(`- **${entity.name}** (${entity.entity_type})\n${relations.join("\n")}`);
            }

            return sections.join("\n");
        } catch (err) {
            console.error("[KNOWLEDGE_GRAPH] Context build failed:", (err as Error).message);
            return "";
        }
    }

    /** Use the LLM to extract entities and relationships from text */
    private async callExtraction(
        userMessage: string,
        assistantResponse: string,
    ): Promise<ExtractionResult | null> {
        const prompt = loadPromptTemplate("entity-extraction", {
            user_message: truncate(userMessage, 500),
            assistant_response: truncate(assistantResponse, 500),
        });

        const options: ChatOptions = {
            maxTokens: 256,
            temperature: 0.1,
            system: "You are an entity extraction system. Output only valid JSON, nothing else.",
        };

        const response = await this.provider.chat(
            [{ role: "user", content: prompt }],
            options,
        );

        const text = response.content
            .filter(b => b.type === "text")
            .map(b => b.text || "")
            .join("");

        try {
            return JSON.parse(text) as ExtractionResult;
        } catch {
            console.warn("[KNOWLEDGE_GRAPH] Failed to parse LLM response as JSON");
            return null;
        }
    }

    /** Upsert an entity, returning its ID */
    private async upsertEntity(userId: string, entity: ExtractedEntity): Promise<number | null> {
        const embedding = await generateEmbedding(`${entity.name} (${entity.type})`);

        try {
            const result = embedding
                ? await this.db.query(
                    `INSERT INTO entities (user_id, name, entity_type, properties, embedding, updated_at)
                     VALUES ($1, $2, $3, $4, $5::vector, NOW())
                     ON CONFLICT (user_id, name, entity_type) DO UPDATE SET
                         properties = entities.properties || $4,
                         embedding = COALESCE($5::vector, entities.embedding),
                         updated_at = NOW()
                     RETURNING id`,
                    [userId, entity.name, entity.type, JSON.stringify(entity.properties || {}),
                     embedding ? vectorToSql(embedding) : null],
                )
                : await this.db.query(
                    `INSERT INTO entities (user_id, name, entity_type, properties, updated_at)
                     VALUES ($1, $2, $3, $4, NOW())
                     ON CONFLICT (user_id, name, entity_type) DO UPDATE SET
                         properties = entities.properties || $4,
                         updated_at = NOW()
                     RETURNING id`,
                    [userId, entity.name, entity.type, JSON.stringify(entity.properties || {})],
                );

            return result.rows[0]?.id || null;
        } catch (err) {
            console.error("[KNOWLEDGE_GRAPH] Entity upsert failed:", (err as Error).message);
            return null;
        }
    }

    /** Upsert a relationship between two entities */
    private async upsertRelationship(
        userId: string,
        rel: ExtractedRelationship,
        entityIds: Map<string, number>,
    ): Promise<void> {
        // Find source and target IDs from the map or database
        let sourceId = this.findEntityId(entityIds, rel.source);
        let targetId = this.findEntityId(entityIds, rel.target);

        if (!sourceId) {
            sourceId = await this.lookupEntityId(userId, rel.source);
        }
        if (!targetId) {
            targetId = await this.lookupEntityId(userId, rel.target);
        }

        if (!sourceId || !targetId) return;

        try {
            await this.db.query(
                `INSERT INTO relationships (user_id, source_id, target_id, relation_type, weight, created_at)
                 VALUES ($1, $2, $3, $4, 1.0, NOW())
                 ON CONFLICT (user_id, source_id, target_id, relation_type) DO UPDATE SET
                     weight = LEAST(relationships.weight + 0.1, 2.0)`,
                [userId, sourceId, targetId, rel.relation],
            );
        } catch (err) {
            console.error("[KNOWLEDGE_GRAPH] Relationship upsert failed:", (err as Error).message);
        }
    }

    /** Find entity ID from the extraction map (checks all types) */
    private findEntityId(entityIds: Map<string, number>, name: string): number | null {
        for (const [key, id] of entityIds) {
            if (key.startsWith(`${name}::`)) return id;
        }
        return null;
    }

    /** Look up entity ID from the database by name */
    private async lookupEntityId(userId: string, name: string): Promise<number | null> {
        const result = await this.db.query(
            `SELECT id FROM entities WHERE user_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1`,
            [userId, name],
        );
        return result.rows[0]?.id || null;
    }
}
