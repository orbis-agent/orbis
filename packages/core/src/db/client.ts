/**
 * Database client — PostgreSQL via pg.
 *
 * Fully self-hosted, no external dependencies like Supabase.
 * The DB schema is initialized via SQL migration files.
 */

import pg from "pg";

export interface DatabaseClient {
    query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
    end(): Promise<void>;
}

let pool: pg.Pool | null = null;

export function getDb(): DatabaseClient {
    if (!pool) {
        pool = new pg.Pool({
            connectionString: process.env.DATABASE_URL || "postgresql://orbis:orbis@localhost:5432/orbis",
            max: 10,
            idleTimeoutMillis: 30_000,
        });

        pool.on("error", (err) => {
            console.error("[DB] Pool error:", err.message);
        });
    }
    return {
        query: (sql, params) => pool!.query(sql, params),
        end: () => pool!.end(),
    };
}

export const db = getDb();
