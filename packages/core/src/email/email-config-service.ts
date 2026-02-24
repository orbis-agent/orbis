/**
 * EmailConfigService — CRUD for per-user email configurations.
 *
 * Passwords are encrypted at rest using pgcrypto's pgp_sym_encrypt.
 * Provider templates from @orbis/shared resolve SMTP host/port for known providers.
 */

import type { DatabaseClient } from "../db/client.js";
import { generateId, getProviderTemplate } from "@orbis/shared";

const ENCRYPTION_KEY = process.env.EMAIL_ENCRYPTION_KEY || process.env.JWT_SECRET;

if (!ENCRYPTION_KEY) {
    console.error(
        "[SECURITY] Neither EMAIL_ENCRYPTION_KEY nor JWT_SECRET is set. " +
        "Email password encryption will fail. Set one of these before using email features.",
    );
}

// ─── Types ─────────────────────────────────────────────

export interface UserEmailConfig {
    id: string;
    userId: string;
    provider: string;
    email: string;
    smtpHost?: string;
    smtpPort?: number;
    fromName?: string;
    isActive: boolean;
}

export interface ResolvedEmailConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    fromName?: string;
}

// ─── Service ───────────────────────────────────────────

export class EmailConfigService {
    constructor(private db: DatabaseClient) {}

    /** Save or update a user's email configuration (upsert) */
    async save(
        userId: string,
        provider: string,
        email: string,
        password: string,
        options?: { smtpHost?: string; smtpPort?: number; fromName?: string },
    ): Promise<UserEmailConfig> {
        if (!ENCRYPTION_KEY) {
            throw new Error("Email encryption key not configured. Set EMAIL_ENCRYPTION_KEY or JWT_SECRET.");
        }

        const id = generateId("emc");
        const result = await this.db.query(
            `INSERT INTO user_email_configs (id, user_id, provider, email, encrypted_password, smtp_host, smtp_port, from_name, updated_at)
             VALUES ($1, $2, $3, $4, pgp_sym_encrypt($5, $6), $7, $8, $9, NOW())
             ON CONFLICT (user_id) DO UPDATE SET
                provider = $3, email = $4,
                encrypted_password = pgp_sym_encrypt($5, $6),
                smtp_host = $7, smtp_port = $8, from_name = $9,
                is_active = true, updated_at = NOW()
             RETURNING id, user_id, provider, email, smtp_host, smtp_port, from_name, is_active`,
            [
                id, userId, provider, email, password, ENCRYPTION_KEY,
                options?.smtpHost || null, options?.smtpPort || null,
                options?.fromName || null,
            ],
        );

        const row = result.rows[0];
        return this.mapRow(row);
    }

    /** Get a user's email config (without password — safe for API responses) */
    async get(userId: string): Promise<UserEmailConfig | null> {
        const result = await this.db.query(
            `SELECT id, user_id, provider, email, smtp_host, smtp_port, from_name, is_active
             FROM user_email_configs WHERE user_id = $1 AND is_active = true`,
            [userId],
        );
        if (result.rows.length === 0) return null;
        return this.mapRow(result.rows[0]);
    }

    /** Resolve full email config with decrypted password for sending */
    async resolve(userId: string): Promise<ResolvedEmailConfig | null> {
        if (!ENCRYPTION_KEY) {
            throw new Error("Email encryption key not configured. Set EMAIL_ENCRYPTION_KEY or JWT_SECRET.");
        }

        const result = await this.db.query(
            `SELECT provider, email, smtp_host, smtp_port, from_name,
                    pgp_sym_decrypt(encrypted_password::bytea, $2) as password
             FROM user_email_configs WHERE user_id = $1 AND is_active = true`,
            [userId, ENCRYPTION_KEY],
        );
        if (result.rows.length === 0) return null;

        const row = result.rows[0];

        // Custom provider: use user-provided host/port
        if (row.provider === "custom") {
            if (!row.smtp_host) return null;
            return {
                host: row.smtp_host,
                port: row.smtp_port || 587,
                secure: (row.smtp_port || 587) === 465,
                user: row.email,
                pass: row.password,
                fromName: row.from_name || undefined,
            };
        }

        // Known provider: resolve from template
        const template = getProviderTemplate(row.provider);
        if (!template) return null;

        return {
            host: template.host,
            port: template.port,
            secure: template.secure,
            user: row.email,
            pass: row.password,
            fromName: row.from_name || undefined,
        };
    }

    /** Delete a user's email configuration */
    async delete(userId: string): Promise<void> {
        await this.db.query(
            "DELETE FROM user_email_configs WHERE user_id = $1",
            [userId],
        );
    }

    private mapRow(row: any): UserEmailConfig {
        return {
            id: row.id,
            userId: row.user_id,
            provider: row.provider,
            email: row.email,
            smtpHost: row.smtp_host || undefined,
            smtpPort: row.smtp_port || undefined,
            fromName: row.from_name || undefined,
            isActive: row.is_active,
        };
    }
}
