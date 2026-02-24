#!/usr/bin/env tsx
/**
 * Create an admin user directly in the database.
 *
 * Usage:
 *   npx tsx scripts/create-admin.ts <email> <password> [name]
 *
 * This script bypasses the API and inserts directly into PostgreSQL.
 * Uses the same PBKDF2-SHA512 hashing as auth.ts (100k iterations).
 * Useful for:
 *   - Initial setup when the server is not running
 *   - Recovery (reset admin password)
 *   - CI/CD automation
 */

import { pbkdf2, randomBytes } from "crypto";

const [, , email, password, name] = process.argv;

if (!email || !password) {
    console.error("Usage: npx tsx scripts/create-admin.ts <email> <password> [name]");
    console.error("");
    console.error("Examples:");
    console.error('  npx tsx scripts/create-admin.ts admin@example.com "MyStr0ng!Pass"');
    console.error('  npx tsx scripts/create-admin.ts admin@example.com "MyStr0ng!Pass" "Admin"');
    process.exit(1);
}

// Validate email
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error("Error: invalid email format");
    process.exit(1);
}

// Validate password
if (password.length < 8) {
    console.error("Error: password must be at least 8 characters");
    process.exit(1);
}

// Password hashing — matches auth.ts exactly: PBKDF2-SHA512, 100k iterations, 16-byte salt
function hashPassword(pw: string): Promise<string> {
    const salt = randomBytes(16).toString("hex");
    return new Promise((resolve, reject) => {
        pbkdf2(pw, salt, 100_000, 64, "sha512", (err, derived) => {
            if (err) reject(err);
            else resolve(`${salt}:${derived.toString("hex")}`);
        });
    });
}

const DATABASE_URL = process.env.DATABASE_URL || "postgresql://orbis:orbis@localhost:5432/orbis";

// Dynamic import: pg is a dependency of @orbis/core, hoisted to root node_modules
const pg = await import("pg");
const pool = new pg.default.Pool({ connectionString: DATABASE_URL });

try {
    const passwordHash = await hashPassword(password);
    const id = `usr_${randomBytes(12).toString("hex")}`;

    // Upsert: create new or update existing (useful for password reset)
    const result = await pool.query(
        `INSERT INTO users (id, email, password_hash, name, role, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'admin', NOW(), NOW())
         ON CONFLICT (email) DO UPDATE SET
           password_hash = EXCLUDED.password_hash,
           role = 'admin',
           updated_at = NOW()
         RETURNING id, email, role`,
        [id, email.toLowerCase(), passwordHash, name || null],
    );

    const user = result.rows[0];
    console.log(`✓ Admin user ready: ${user.email} (${user.id})`);
} catch (err) {
    console.error(`✗ Failed: ${(err as Error).message}`);
    console.error("");
    console.error("Make sure:");
    console.error("  1. PostgreSQL is running (docker compose up -d db)");
    console.error("  2. DATABASE_URL is correct in .env");
    console.error("  3. Database migrations have been applied");
    process.exit(1);
} finally {
    await pool.end();
}
