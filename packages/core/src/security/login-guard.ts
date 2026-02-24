/**
 * LoginGuard — Brute force protection for authentication endpoints.
 *
 * - Per-email lockout after N failed attempts (progressive delay)
 * - Per-IP rate limiting (stricter than global rate limit)
 * - Tracks attempts in DB for persistence across restarts
 * - Automatic unlock after cooldown period
 * - Fail-open: if the guard itself errors, the attempt is allowed
 */

import type { DatabaseClient } from "../db/client.js";
import { logger } from "../logger.js";

const log = logger.child({ module: "login-guard" });

const MAX_ATTEMPTS = parseInt(process.env.SECURITY_MAX_LOGIN_ATTEMPTS || "5", 10);
const LOCKOUT_BASE_SECONDS = parseInt(process.env.SECURITY_LOCKOUT_SECONDS || "300", 10);
const IP_RATE_WINDOW = 60_000;
const IP_RATE_MAX = 10;

const ipAttempts = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of ipAttempts) {
        if (now > entry.resetAt) ipAttempts.delete(key);
    }
}, 300_000);

export class LoginGuard {
    constructor(private db: DatabaseClient) {}

    /** Check if a login attempt should be allowed */
    async checkAttempt(email: string, ip: string): Promise<{ allowed: boolean; retryAfter?: number }> {
        const ipCheck = this.checkIpRate(ip);
        if (!ipCheck.allowed) return ipCheck;
        return this.checkEmailLockout(email);
    }

    /** Record a failed login attempt */
    async recordFailure(email: string, ip: string): Promise<void> {
        try {
            await this.db.query(
                `INSERT INTO login_attempts (email, ip_address, success, created_at)
                 VALUES ($1, $2, false, NOW())`,
                [email.toLowerCase(), ip],
            );
            await this.db.query(
                `INSERT INTO security_events (event_type, ip_address, metadata, created_at)
                 VALUES ('login_failed', $1, $2, NOW())`,
                [ip, JSON.stringify({ email: email.toLowerCase() })],
            );
        } catch (err) {
            log.error({ err, email }, "Failed to record login attempt");
        }
    }

    /** Record a successful login (resets attempt count) */
    async recordSuccess(email: string, ip: string): Promise<void> {
        try {
            await this.db.query(
                `DELETE FROM login_attempts WHERE email = $1 AND success = false`,
                [email.toLowerCase()],
            );
            await this.db.query(
                `INSERT INTO login_attempts (email, ip_address, success, created_at)
                 VALUES ($1, $2, true, NOW())`,
                [email.toLowerCase(), ip],
            );
        } catch (err) {
            log.error({ err, email }, "Failed to record login success");
        }
    }

    private checkIpRate(ip: string): { allowed: boolean; retryAfter?: number } {
        const now = Date.now();
        let entry = ipAttempts.get(ip);
        if (!entry || now > entry.resetAt) {
            entry = { count: 0, resetAt: now + IP_RATE_WINDOW };
            ipAttempts.set(ip, entry);
        }
        entry.count++;
        if (entry.count > IP_RATE_MAX) {
            return { allowed: false, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
        }
        return { allowed: true };
    }

    private async checkEmailLockout(email: string): Promise<{ allowed: boolean; retryAfter?: number }> {
        try {
            const result = await this.db.query(
                `SELECT COUNT(*) as attempts, MAX(created_at) as last_attempt
                 FROM login_attempts
                 WHERE email = $1 AND success = false
                   AND created_at > NOW() - INTERVAL '1 hour'`,
                [email.toLowerCase()],
            );

            const attempts = parseInt(result.rows[0].attempts, 10);
            if (attempts < MAX_ATTEMPTS) return { allowed: true };

            const excess = attempts - MAX_ATTEMPTS;
            const lockoutSeconds = LOCKOUT_BASE_SECONDS * Math.pow(2, Math.min(excess, 5));
            const lastAttempt = new Date(result.rows[0].last_attempt);
            const unlockAt = new Date(lastAttempt.getTime() + lockoutSeconds * 1000);
            const now = new Date();

            if (now < unlockAt) {
                const retryAfter = Math.ceil((unlockAt.getTime() - now.getTime()) / 1000);
                log.warn({ email, attempts, retryAfter }, "Account locked out");
                return { allowed: false, retryAfter };
            }

            return { allowed: true };
        } catch (err) {
            log.error({ err }, "Login guard check failed — allowing attempt");
            return { allowed: true };
        }
    }
}
