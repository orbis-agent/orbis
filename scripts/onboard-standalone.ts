#!/usr/bin/env tsx
/**
 * Orbis Standalone Onboard — Direct database setup (no API required)
 *
 * This script works WITHOUT needing the Orbis server to be running.
 * It connects directly to PostgreSQL to create your account.
 */

import { createInterface } from "readline";
import { randomBytes, pbkdf2 } from "crypto";
import pg from "pg";

// ─── Colors ──────────────────────────────────────────────
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const BLUE = "\x1b[34m";
const CYAN = "\x1b[36m";
const BOLD = "\x1b[1m";
const NC = "\x1b[0m";

const pass = (msg: string) => console.log(`  ${GREEN}✓${NC} ${msg}`);
const fail = (msg: string) => console.log(`  ${RED}✗${NC} ${msg}`);
const warn = (msg: string) => console.log(`  ${YELLOW}!${NC} ${msg}`);
const info = (msg: string) => console.log(`  ${BLUE}ℹ${NC} ${msg}`);
const section = (msg: string) => console.log(`\n${CYAN}${BOLD}── ${msg} ──${NC}`);

// ─── Readline helpers ────────────────────────────────────
const rl = createInterface({ input: process.stdin, output: process.stdout });

function ask(prompt: string, defaultVal?: string): Promise<string> {
    const suffix = defaultVal ? ` [${defaultVal}]` : "";
    return new Promise((resolve) => {
        rl.question(`  ${BOLD}${prompt}${NC}${suffix}: `, (answer) => {
            resolve(answer.trim() || defaultVal || "");
        });
    });
}

function askSecret(prompt: string): Promise<string> {
    return new Promise((resolve) => {
        process.stdout.write(`  ${BOLD}${prompt}${NC}: `);
        const stdin = process.stdin;
        const wasRaw = stdin.isRaw;
        if (stdin.isTTY) {
            stdin.setRawMode(true);
        }
        stdin.resume();

        let input = "";
        const onData = (char: Buffer) => {
            const c = char.toString("utf8");
            if (c === "\n" || c === "\r") {
                stdin.removeListener("data", onData);
                if (stdin.isTTY) stdin.setRawMode(wasRaw ?? false);
                process.stdout.write("\n");
                resolve(input);
            } else if (c === "\u007f" || c === "\b") {
                if (input.length > 0) {
                    input = input.slice(0, -1);
                    process.stdout.write("\b \b");
                }
            } else if (c === "\u0003") {
                process.exit(1);
            } else {
                input += c;
                process.stdout.write("*");
            }
        };
        stdin.on("data", onData);
    });
}

// ─── Password hashing ────────────────────────────────────
async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16).toString("hex");
    return new Promise((resolve, reject) => {
        pbkdf2(password, salt, 100_000, 64, "sha512", (err, derived) => {
            if (err) reject(err);
            else resolve(`${salt}:${derived.toString("hex")}`);
        });
    });
}

function validatePassword(password: string): { valid: boolean; reason?: string } {
    if (password.length < 8) return { valid: false, reason: "Password must be at least 8 characters" };
    if (password.length > 128) return { valid: false, reason: "Password must be 128 characters or fewer" };
    if (!/[a-z]/.test(password)) return { valid: false, reason: "Password must contain a lowercase letter" };
    if (!/[A-Z]/.test(password)) return { valid: false, reason: "Password must contain an uppercase letter" };
    if (!/[0-9]/.test(password)) return { valid: false, reason: "Password must contain a number" };
    if (!/[^a-zA-Z0-9]/.test(password)) return { valid: false, reason: "Password must contain a special character" };
    return { valid: true };
}

// ─── ID generation ───────────────────────────────────────
function generateId(prefix: string): string {
    return `${prefix}_${randomBytes(16).toString("hex")}`;
}

// ─── Banner ──────────────────────────────────────────────
console.log(`\n${CYAN}${BOLD}  Orbis — Standalone Onboarding${NC}\n`);

// ─── Load .env ───────────────────────────────────────────
section("Loading Configuration");

// Simple .env parser
const envPath = new URL("../.env", import.meta.url);
let DATABASE_URL = process.env.DATABASE_URL || "postgresql://orbis:orbis@localhost:5432/orbis";

try {
    const fs = await import("fs");
    const envContent = fs.readFileSync(envPath, "utf-8");
    envContent.split("\n").forEach(line => {
        const match = line.match(/^DATABASE_URL=(.+)$/);
        if (match) DATABASE_URL = match[1].trim();
    });
    pass("Loaded .env configuration");
} catch {
    warn("No .env file found, using defaults");
}

info(`Database: ${DATABASE_URL.replace(/:[^:]*@/, ':****@')}`);

// ─── Connect to database ─────────────────────────────────
section("Connecting to Database");

const { Client } = pg;
let client = new Client({ connectionString: DATABASE_URL });

// Try to connect, if it fails, start the database
let connected = false;
try {
    await client.connect();
    pass("Connected to PostgreSQL");
    connected = true;
} catch (err) {
    warn(`Database not running: ${(err as Error).message}`);
    info("Starting PostgreSQL with Docker...");

    try {
        // Start database
        const { execSync } = await import("child_process");
        execSync("docker compose up db -d", { stdio: "inherit", cwd: new URL("..", import.meta.url).pathname });
        pass("Database container started");

        // Wait for database to be ready
        info("Waiting for database to be ready...");
        for (let i = 0; i < 30; i++) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            try {
                client = new Client({ connectionString: DATABASE_URL });
                await client.connect();
                pass("Connected to PostgreSQL");
                connected = true;
                break;
            } catch {
                process.stdout.write(".");
            }
        }
        process.stdout.write("\n");

        if (!connected) {
            fail("Database did not start in time");
            info("Try manually: docker compose up db -d");
            rl.close();
            process.exit(1);
        }
    } catch (startErr) {
        fail(`Failed to start database: ${(startErr as Error).message}`);
        info("Make sure Docker is running and try: npm run db:up");
        rl.close();
        process.exit(1);
    }
}

// ─── Check if owner exists ───────────────────────────────
section("Checking Existing Users");

try {
    const result = await client.query("SELECT COUNT(*) FROM users");
    const count = parseInt(result.rows[0].count);

    if (count > 0) {
        const users = await client.query("SELECT email, name FROM users");
        warn(`This instance already has ${count} user(s):`);
        users.rows.forEach(u => info(`  - ${u.name || 'Unknown'} <${u.email}>`));
        console.log("");
        const proceed = await ask("Do you want to add another user? (yes/no)", "no");
        if (proceed.toLowerCase() !== "yes" && proceed.toLowerCase() !== "y") {
            info("Onboarding cancelled");
            await client.end();
            rl.close();
            process.exit(0);
        }
    } else {
        info("No users found. Let's create the owner account.");
    }
} catch (err) {
    fail(`Database error: ${(err as Error).message}`);
    await client.end();
    rl.close();
    process.exit(1);
}

// ─── Step 1: User Account ────────────────────────────────
section("Step 1/2: Your Account");

const userName = await ask("Your name");
const userEmail = await ask("Your email");

// Validate email
if (!userEmail.includes("@")) {
    fail("Invalid email address");
    await client.end();
    rl.close();
    process.exit(1);
}

// Check if email exists
const existing = await client.query("SELECT id FROM users WHERE email = $1", [userEmail.toLowerCase()]);
if (existing.rows.length > 0) {
    fail("Email already registered");
    await client.end();
    rl.close();
    process.exit(1);
}

let userPassword = "";
while (true) {
    userPassword = await askSecret("Password (8+ chars, uppercase, lowercase, number, special)");
    const validation = validatePassword(userPassword);
    if (validation.valid) break;
    warn(validation.reason!);
}

const confirmPassword = await askSecret("Confirm password");
if (userPassword !== confirmPassword) {
    fail("Passwords don't match");
    await client.end();
    rl.close();
    process.exit(1);
}

// Hash password
info("Hashing password...");
const passwordHash = await hashPassword(userPassword);

// Create user
try {
    const userId = generateId("usr");
    await client.query(
        `INSERT INTO users (id, email, password_hash, name, role, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'admin', NOW(), NOW())`,
        [userId, userEmail.toLowerCase(), passwordHash, userName || null]
    );
    pass(`User "${userName}" <${userEmail}> created successfully`);
} catch (err) {
    fail(`Failed to create user: ${(err as Error).message}`);
    await client.end();
    rl.close();
    process.exit(1);
}

// ─── Step 2: Agent Personalization ───────────────────────
section("Step 2/2: Agent Personalization");

const agentName = await ask("Agent name", "Orbis");

console.log(`\n  Choose the agent's tone:\n`);
console.log(`    ${BOLD}1)${NC} Casual (friendly, conversational) — ${GREEN}recommended${NC}`);
console.log(`    ${BOLD}2)${NC} Formal (professional, structured)`);
console.log(`    ${BOLD}3)${NC} Technical (precise, developer-focused)`);
console.log("");
const toneChoice = await ask("Select tone", "1");
const toneMap: Record<string, string> = { "1": "casual", "2": "formal", "3": "technical" };
const agentTone = toneMap[toneChoice] || "casual";

const agentLang = await ask("Agent language (e.g., en, es, fr, pt)", "en");

info(`Agent configured: ${agentName} (${agentTone}, ${agentLang})`);

// ─── Summary ─────────────────────────────────────────────
await client.end();
section("Setup Complete!");

console.log(`
  ${BOLD}User:${NC}        ${userName} <${userEmail}>
  ${BOLD}Agent:${NC}       ${agentName} (${agentTone}, ${agentLang})

  ${BOLD}Next steps:${NC}

    1. Start Orbis:
       ${GREEN}npm run dev${NC}

    2. Open in browser:
       ${GREEN}http://localhost:3002${NC}

    3. Log in with:
       Email:    ${userEmail}
       Password: ${BOLD}(the one you just created)${NC}

  ${BOLD}Troubleshooting:${NC}
    npm run doctor          # Check system health
    npm run db:up           # Start database only

${GREEN}${BOLD}  Welcome to Orbis!${NC}
`);

rl.close();
