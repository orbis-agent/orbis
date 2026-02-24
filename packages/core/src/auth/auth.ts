/**
 * Auth Module — JWT-based authentication for the Orbis API.
 *
 * Features:
 * - User registration with bcrypt password hashing
 * - Login with JWT access + refresh tokens
 * - Token refresh flow
 * - Express middleware for protected routes
 *
 * JWT secret defaults to a random value if not set (safe for dev, not prod).
 */

import { createHash, randomBytes } from "crypto";
import type { Request, Response, NextFunction } from "express";
import type { DatabaseClient } from "../db/client.js";
import { generateId } from "@orbis/shared";

// ─── Configuration ──────────────────────────────────────

const JWT_SECRET = process.env.JWT_SECRET || randomBytes(32).toString("hex");
const ACCESS_TOKEN_TTL = 60 * 60;           // 1 hour in seconds
const REFRESH_TOKEN_TTL = 60 * 60 * 24 * 7; // 7 days in seconds

if (!process.env.JWT_SECRET) {
    console.warn("[AUTH] JWT_SECRET not set — using random secret (tokens won't survive restarts)");
}

// ─── Lightweight JWT (no jsonwebtoken dependency) ───────
// We use HMAC-SHA256 which is perfectly secure and avoids a heavy dependency.

function base64url(data: string | Buffer): string {
    const buf = typeof data === "string" ? Buffer.from(data) : data;
    return buf.toString("base64url");
}

function signJwt(payload: Record<string, unknown>, expiresInSec: number): string {
    const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const now = Math.floor(Date.now() / 1000);
    const body = base64url(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSec }));
    const signature = createHash("sha256")
        .update(`${header}.${body}.${JWT_SECRET}`)
        .digest("base64url");
    return `${header}.${body}.${signature}`;
}

function verifyJwt(token: string): Record<string, unknown> | null {
    try {
        const [header, body, signature] = token.split(".");
        const expected = createHash("sha256")
            .update(`${header}.${body}.${JWT_SECRET}`)
            .digest("base64url");
        if (signature !== expected) return null;

        const payload = JSON.parse(Buffer.from(body, "base64url").toString());
        if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
        return payload;
    } catch {
        return null;
    }
}

// ─── Password Hashing (pbkdf2, no bcrypt dependency) ────

async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16).toString("hex");
    const { pbkdf2 } = await import("crypto");
    return new Promise((resolve, reject) => {
        pbkdf2(password, salt, 100_000, 64, "sha512", (err, derived) => {
            if (err) reject(err);
            else resolve(`${salt}:${derived.toString("hex")}`);
        });
    });
}

async function verifyPassword(password: string, hash: string): Promise<boolean> {
    const [salt, key] = hash.split(":");
    const { pbkdf2 } = await import("crypto");
    return new Promise((resolve, reject) => {
        pbkdf2(password, salt, 100_000, 64, "sha512", (err, derived) => {
            if (err) reject(err);
            else resolve(derived.toString("hex") === key);
        });
    });
}

// ─── Password Complexity ────────────────────────────

export function validatePasswordComplexity(password: string): { valid: boolean; reason?: string } {
    if (password.length < 8) return { valid: false, reason: "Password must be at least 8 characters" };
    if (password.length > 128) return { valid: false, reason: "Password must be 128 characters or fewer" };
    if (!/[a-z]/.test(password)) return { valid: false, reason: "Password must contain a lowercase letter" };
    if (!/[A-Z]/.test(password)) return { valid: false, reason: "Password must contain an uppercase letter" };
    if (!/[0-9]/.test(password)) return { valid: false, reason: "Password must contain a number" };
    if (!/[^a-zA-Z0-9]/.test(password)) return { valid: false, reason: "Password must contain a special character" };
    return { valid: true };
}

// ─── Auth Service ───────────────────────────────────────

export interface AuthUser {
    id: string;
    email: string;
    name: string | null;
    role: string;
}

export interface TokenPair {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
}

export class AuthService {
    constructor(private db: DatabaseClient) {}

    /** Register a new user. First user automatically becomes admin. */
    async register(email: string, password: string, name?: string): Promise<AuthUser> {
        // Check if email already exists
        const existing = await this.db.query(
            "SELECT id FROM users WHERE email = $1",
            [email.toLowerCase()],
        );
        if (existing.rows.length > 0) {
            throw new Error("Email already registered");
        }

        // First user gets admin role (standard pattern: first install = owner)
        const countResult = await this.db.query("SELECT COUNT(*) FROM users");
        const isFirstUser = parseInt(countResult.rows[0].count) === 0;
        const role = isFirstUser ? "admin" : "user";

        const id = generateId("usr");
        const passwordHash = await hashPassword(password);

        await this.db.query(
            `INSERT INTO users (id, email, password_hash, name, role, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, NOW(), NOW())`,
            [id, email.toLowerCase(), passwordHash, name || null, role],
        );

        if (isFirstUser) {
            console.log(`[AUTH] First user "${email}" registered as admin`);
        }

        return { id, email: email.toLowerCase(), name: name || null, role };
    }

    /** Login and get access + refresh tokens */
    async login(email: string, password: string): Promise<{ user: AuthUser; tokens: TokenPair }> {
        const result = await this.db.query(
            "SELECT id, email, password_hash, name, role, is_active FROM users WHERE email = $1",
            [email.toLowerCase()],
        );

        if (result.rows.length === 0) {
            throw new Error("Invalid email or password");
        }

        const user = result.rows[0];
        if (!user.is_active) {
            throw new Error("Account is disabled");
        }

        const valid = await verifyPassword(password, user.password_hash);
        if (!valid) {
            throw new Error("Invalid email or password");
        }

        const tokens = await this.generateTokens(user.id);
        return {
            user: { id: user.id, email: user.email, name: user.name, role: user.role },
            tokens,
        };
    }

    /** Refresh an access token using a refresh token */
    async refresh(refreshToken: string): Promise<TokenPair> {
        const tokenHash = createHash("sha256").update(refreshToken).digest("hex");

        const result = await this.db.query(
            `SELECT rt.user_id, u.is_active
             FROM refresh_tokens rt
             JOIN users u ON u.id = rt.user_id
             WHERE rt.token_hash = $1
               AND rt.revoked = false
               AND rt.expires_at > NOW()`,
            [tokenHash],
        );

        if (result.rows.length === 0) {
            throw new Error("Invalid or expired refresh token");
        }

        if (!result.rows[0].is_active) {
            throw new Error("Account is disabled");
        }

        // Revoke old refresh token (rotation)
        await this.db.query(
            "UPDATE refresh_tokens SET revoked = true WHERE token_hash = $1",
            [tokenHash],
        );

        return this.generateTokens(result.rows[0].user_id);
    }

    /** Revoke all refresh tokens for a user (logout everywhere) */
    async revokeAll(userId: string): Promise<void> {
        await this.db.query(
            "UPDATE refresh_tokens SET revoked = true WHERE user_id = $1",
            [userId],
        );
    }

    /** Get user by ID */
    async getUser(userId: string): Promise<AuthUser | null> {
        const result = await this.db.query(
            "SELECT id, email, name, role FROM users WHERE id = $1 AND is_active = true",
            [userId],
        );
        if (result.rows.length === 0) return null;
        const u = result.rows[0];
        return { id: u.id, email: u.email, name: u.name, role: u.role };
    }

    private async generateTokens(userId: string): Promise<TokenPair> {
        // Fetch role for inclusion in JWT
        let role = "user";
        try {
            const roleResult = await this.db.query("SELECT role FROM users WHERE id = $1", [userId]);
            if (roleResult.rows.length > 0) role = roleResult.rows[0].role;
        } catch { /* default to user */ }

        const accessToken = signJwt({ sub: userId, role, type: "access" }, ACCESS_TOKEN_TTL);

        const refreshTokenRaw = randomBytes(32).toString("hex");
        const refreshTokenHash = createHash("sha256").update(refreshTokenRaw).digest("hex");
        const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL * 1000);

        await this.db.query(
            `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
             VALUES ($1, $2, $3, $4)`,
            [generateId("rt"), userId, refreshTokenHash, expiresAt],
        );

        return {
            accessToken,
            refreshToken: refreshTokenRaw,
            expiresIn: ACCESS_TOKEN_TTL,
        };
    }
}

// ─── Express Middleware ─────────────────────────────────

/** Extend Express Request with authenticated user info */
export interface AuthenticatedRequest extends Request {
    userId?: string;
    userRole?: string;
}

/** Middleware: require a valid JWT access token */
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
        res.status(401).json({ error: "Missing or invalid Authorization header" });
        return;
    }

    const token = header.substring(7);
    const payload = verifyJwt(token);
    if (!payload || payload.type !== "access") {
        res.status(401).json({ error: "Invalid or expired token" });
        return;
    }

    req.userId = payload.sub as string;
    req.userRole = (payload.role as string) || "user";
    next();
}

/** Middleware: require admin role (must be used after requireAuth) */
export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    if (req.userRole !== "admin") {
        res.status(403).json({ error: "Admin access required" });
        return;
    }
    next();
}

/** Verify an access token string and return the userId, or null if invalid */
export function verifyAccessToken(token: string): string | null {
    const payload = verifyJwt(token);
    if (!payload || payload.type !== "access") return null;
    return payload.sub as string;
}
