/**
 * KnowledgeBaseManager — User-uploaded document storage with semantic search.
 *
 * Flow: Upload file → extract text → chunk (~500 tokens) → embed (OpenAI) → store in pgvector.
 * Search: hybrid 70% cosine similarity + 30% keyword match (same pattern as MemoryManager).
 */

import { readFileSync, unlinkSync } from "fs";
import type { DatabaseClient } from "../db/client.js";
import { logger } from "../logger.js";

const log = logger.child({ module: "knowledge-base" });

const CHUNK_SIZE = 2000;      // ~500 tokens
const CHUNK_OVERLAP = 200;    // ~50 tokens overlap

export interface KBDocument {
    id: string;
    filename: string;
    mimeType: string;
    fileSize: number;
    chunkCount: number;
    createdAt: Date;
}

export interface KBChunk {
    id: string;
    documentId: string;
    chunkIndex: number;
    content: string;
    relevance?: number;
}

// ─── Embedding (reuses MemoryManager pattern) ─────────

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
                input: text.slice(0, 8000), // limit input to avoid token limits
            }),
        });

        if (!response.ok) {
            log.warn({ status: response.statusText }, "Embedding generation failed");
            return null;
        }

        const data: any = await response.json();
        return data.data[0].embedding;
    } catch (err) {
        log.warn({ err }, "Embedding error");
        return null;
    }
}

function vectorToSql(vec: number[]): string {
    return `[${vec.join(",")}]`;
}

// ─── Text Extraction ──────────────────────────────────

async function extractText(filePath: string, mimeType: string): Promise<string> {
    if (mimeType === "application/pdf") {
        const pdfModule = await import("pdf-parse");
        const pdfParse = (pdfModule as any).default || pdfModule;
        const buffer = readFileSync(filePath);
        const data = await pdfParse(buffer);
        return data.text;
    }

    // Plain text formats: txt, md, csv, json
    const raw = readFileSync(filePath, "utf-8");

    if (mimeType === "application/json") {
        try {
            return JSON.stringify(JSON.parse(raw), null, 2);
        } catch {
            return raw;
        }
    }

    return raw;
}

// ─── Chunking ─────────────────────────────────────────

function chunkText(text: string): string[] {
    const chunks: string[] = [];
    let start = 0;

    while (start < text.length) {
        let end = start + CHUNK_SIZE;

        // Try to break at a paragraph or sentence boundary
        if (end < text.length) {
            const slice = text.slice(start, end + 200);
            const paraBreak = slice.lastIndexOf("\n\n");
            if (paraBreak > CHUNK_SIZE * 0.5) {
                end = start + paraBreak + 2;
            } else {
                const sentenceBreak = slice.lastIndexOf(". ");
                if (sentenceBreak > CHUNK_SIZE * 0.5) {
                    end = start + sentenceBreak + 2;
                }
            }
        }

        chunks.push(text.slice(start, Math.min(end, text.length)).trim());
        start = Math.max(start + 1, end - CHUNK_OVERLAP);
    }

    return chunks.filter(c => c.length > 20); // skip tiny chunks
}

// ─── Manager ──────────────────────────────────────────

export class KnowledgeBaseManager {
    constructor(private db: DatabaseClient) {}

    /**
     * Add a document: extract text, chunk, embed, and store.
     * @param filePath Temp file path from multer
     * @param filename Original filename
     * @param mimeType MIME type
     * @param fileSize File size in bytes
     * @param userId Owner user ID
     * @returns Document ID
     */
    async addDocument(
        userId: string,
        filePath: string,
        filename: string,
        mimeType: string,
        fileSize: number,
    ): Promise<string> {
        // Extract text
        const text = await extractText(filePath, mimeType);
        if (!text.trim()) {
            throw new Error("Could not extract text from document");
        }

        // Clean up temp file
        try { unlinkSync(filePath); } catch { /* ignore */ }

        // Chunk
        const chunks = chunkText(text);
        log.info({ filename, chunks: chunks.length, textLen: text.length }, "Document chunked");

        // Insert document record
        const docResult = await this.db.query(
            `INSERT INTO kb_documents (user_id, filename, mime_type, file_size, chunk_count)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [userId, filename, mimeType, fileSize, chunks.length],
        );
        const docId = docResult.rows[0].id;

        // Insert chunks with embeddings
        for (let i = 0; i < chunks.length; i++) {
            const embedding = await generateEmbedding(chunks[i]);

            if (embedding) {
                await this.db.query(
                    `INSERT INTO kb_chunks (document_id, user_id, chunk_index, content, embedding)
                     VALUES ($1, $2, $3, $4, $5::vector)`,
                    [docId, userId, i, chunks[i], vectorToSql(embedding)],
                );
            } else {
                await this.db.query(
                    `INSERT INTO kb_chunks (document_id, user_id, chunk_index, content)
                     VALUES ($1, $2, $3, $4)`,
                    [docId, userId, i, chunks[i]],
                );
            }
        }

        log.info({ docId, filename, chunks: chunks.length }, "Document stored in knowledge base");
        return docId;
    }

    /** Delete a document and all its chunks (CASCADE) */
    async deleteDocument(docId: string, userId?: string): Promise<void> {
        const sql = userId
            ? `DELETE FROM kb_documents WHERE id = $1 AND user_id = $2 RETURNING id`
            : `DELETE FROM kb_documents WHERE id = $1 RETURNING id`;
        const params = userId ? [docId, userId] : [docId];
        const result = await this.db.query(sql, params);
        if (result.rows.length === 0) {
            throw new Error("Document not found");
        }
    }

    /** List all documents */
    async listDocuments(userId?: string): Promise<KBDocument[]> {
        const sql = userId
            ? `SELECT id, filename, mime_type, file_size, chunk_count, created_at
               FROM kb_documents WHERE user_id = $1
               ORDER BY created_at DESC`
            : `SELECT id, filename, mime_type, file_size, chunk_count, created_at
               FROM kb_documents
               ORDER BY created_at DESC`;
        const params = userId ? [userId] : [];
        const result = await this.db.query(sql, params);
        return result.rows.map((r: any) => ({
            id: r.id,
            filename: r.filename,
            mimeType: r.mime_type,
            fileSize: r.file_size,
            chunkCount: r.chunk_count,
            createdAt: new Date(r.created_at),
        }));
    }

    /**
     * Hybrid semantic search across KB chunks.
     * Score = 0.7 * cosine_similarity + 0.3 * keyword_match
     */
    async search(query: string, userId?: string, limit: number = 5): Promise<KBChunk[]> {
        const queryEmbedding = await generateEmbedding(query);

        if (queryEmbedding) {
            const sql = userId
                ? `SELECT id, document_id, chunk_index, content,
                          CASE WHEN embedding IS NOT NULL
                              THEN 0.7 * (1 - (embedding <=> $1::vector)) +
                                   0.3 * CASE WHEN content ILIKE $2 THEN 1.0 ELSE 0.0 END
                              ELSE CASE WHEN content ILIKE $2 THEN 0.5 ELSE 0.0 END
                          END AS relevance
                   FROM kb_chunks
                   WHERE user_id = $3
                     AND (embedding IS NOT NULL OR content ILIKE $2)
                   ORDER BY relevance DESC
                   LIMIT $4`
                : `SELECT id, document_id, chunk_index, content,
                          CASE WHEN embedding IS NOT NULL
                              THEN 0.7 * (1 - (embedding <=> $1::vector)) +
                                   0.3 * CASE WHEN content ILIKE $2 THEN 1.0 ELSE 0.0 END
                              ELSE CASE WHEN content ILIKE $2 THEN 0.5 ELSE 0.0 END
                          END AS relevance
                   FROM kb_chunks
                   WHERE (embedding IS NOT NULL OR content ILIKE $2)
                   ORDER BY relevance DESC
                   LIMIT $3`;
            const params = userId
                ? [vectorToSql(queryEmbedding), `%${query}%`, userId, limit]
                : [vectorToSql(queryEmbedding), `%${query}%`, limit];
            const result = await this.db.query(sql, params);

            return result.rows
                .filter((r: any) => r.relevance > 0.2)
                .map(this.rowToChunk);
        }

        // Fallback: keyword-only
        const result = await this.db.query(
            `SELECT id, document_id, chunk_index, content
             FROM kb_chunks
             WHERE user_id = $1 AND content ILIKE $2
             ORDER BY created_at DESC
             LIMIT $3`,
            [userId, `%${query}%`, limit],
        );
        return result.rows.map(this.rowToChunk);
    }

    /**
     * Build context string for the system prompt.
     * Searches KB for chunks relevant to the conversation context.
     */
    async buildContext(userId: string, conversationContext: string): Promise<string> {
        // Check if user has any KB documents
        const docCount = await this.db.query(
            `SELECT COUNT(*)::int as cnt FROM kb_documents WHERE user_id = $1`,
            [userId],
        );
        if (docCount.rows[0].cnt === 0) return "";

        const chunks = await this.search(conversationContext, userId, 5);
        if (chunks.length === 0) return "";

        // Build markdown context
        let context = "## Knowledge Base Context\n";
        context += "The following relevant excerpts were found in the user's uploaded documents:\n\n";
        for (const chunk of chunks) {
            context += `---\n${chunk.content}\n\n`;
        }
        return context;
    }

    private rowToChunk(row: any): KBChunk {
        return {
            id: row.id,
            documentId: row.document_id,
            chunkIndex: row.chunk_index,
            content: row.content,
            relevance: row.relevance ? parseFloat(row.relevance) : undefined,
        };
    }
}
