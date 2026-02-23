#!/usr/bin/env tsx
/**
 * Orbis Onboard — Interactive user setup via API.
 *
 * Registers a user, configures agent preferences, and optionally
 * sets up email — all through the running Orbis API.
 *
 * Usage:
 *   npx tsx scripts/onboard.ts                    # Interactive
 *   npx tsx scripts/onboard.ts --api-url http://localhost:3000  # Custom URL
 */

import { createInterface } from "readline";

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
                // Ctrl+C
                process.exit(1);
            } else {
                input += c;
                process.stdout.write("*");
            }
        };
        stdin.on("data", onData);
    });
}

// ─── API helpers ─────────────────────────────────────────
const API_URL = process.argv.find(a => a.startsWith("--api-url="))?.split("=")[1]
    || `http://localhost:${process.env.PORT || 3000}`;

async function api(method: string, path: string, body?: unknown, token?: string): Promise<any> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch(`${API_URL}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
}

// ─── Email providers ─────────────────────────────────────
const EMAIL_PROVIDERS = [
    { key: "gmail", name: "Gmail", note: "Requires App Password (Google Security > 2FA > App Passwords)" },
    { key: "outlook", name: "Outlook / Hotmail", note: "" },
    { key: "yahoo", name: "Yahoo Mail", note: "Requires App Password" },
    { key: "icloud", name: "iCloud Mail", note: "Requires App-Specific Password" },
    { key: "zoho", name: "Zoho Mail", note: "" },
    { key: "protonmail", name: "ProtonMail", note: "Requires ProtonMail Bridge running" },
];

// ─── Banner ──────────────────────────────────────────────
console.log(`\n${CYAN}${BOLD}  Orbis — User Onboarding${NC}\n`);

// ─── Check API ───────────────────────────────────────────
section("Checking API");

try {
    const health = await api("GET", "/health");
    pass(`API is running (${health.provider}, ${health.plugins} tools)`);
} catch {
    fail(`Cannot reach API at ${API_URL}`);
    info("Make sure Orbis is running: npm run dev  or  docker compose up -d");
    rl.close();
    process.exit(1);
}

// ─── Step 1: User Account ────────────────────────────────
section("Step 1/3: Your Account");

const userName = await ask("Your name");
const userEmail = await ask("Your email");

let userPassword = "";
while (true) {
    userPassword = await askSecret("Password (min 8 chars)");
    if (userPassword.length >= 8) break;
    warn("Password must be at least 8 characters");
}

const confirmPassword = await askSecret("Confirm password");
if (userPassword !== confirmPassword) {
    fail("Passwords don't match");
    rl.close();
    process.exit(1);
}

// Register
try {
    await api("POST", "/api/auth/register", {
        email: userEmail,
        password: userPassword,
        name: userName,
    });
    pass(`User "${userName}" registered`);
} catch (err) {
    const msg = (err as Error).message;
    if (msg.includes("already registered")) {
        warn("Email already registered — logging in instead");
    } else {
        fail(`Registration failed: ${msg}`);
        rl.close();
        process.exit(1);
    }
}

// Login
let accessToken = "";
try {
    const loginResult = await api("POST", "/api/auth/login", {
        email: userEmail,
        password: userPassword,
    });
    accessToken = loginResult.tokens.accessToken;
    pass("Logged in successfully");
} catch (err) {
    fail(`Login failed: ${(err as Error).message}`);
    rl.close();
    process.exit(1);
}

// ─── Step 2: Agent Personalization ───────────────────────
section("Step 2/3: Agent Personalization");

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
const customInstructions = await ask("Custom instructions (optional, press Enter to skip)");

// Save preferences
try {
    const prefs: Record<string, string> = {
        agentName,
        tone: agentTone,
        language: agentLang,
    };
    if (customInstructions) prefs.customInstructions = customInstructions;

    await api("PUT", "/api/preferences/prompt", prefs, accessToken);
    pass(`Agent "${agentName}" configured (${agentTone}, ${agentLang})`);
} catch (err) {
    warn(`Could not save preferences: ${(err as Error).message}`);
}

// ─── Step 3: Email Configuration ─────────────────────────
section("Step 3/3: Email Configuration (optional)");

console.log(`\n  Configure email to send/read through the agent?\n`);
for (let i = 0; i < EMAIL_PROVIDERS.length; i++) {
    const p = EMAIL_PROVIDERS[i];
    const note = p.note ? ` — ${p.note}` : "";
    console.log(`    ${BOLD}${i + 1})${NC} ${p.name}${note}`);
}
console.log(`    ${BOLD}${EMAIL_PROVIDERS.length + 1})${NC} Custom SMTP`);
console.log(`    ${BOLD}${EMAIL_PROVIDERS.length + 2})${NC} Skip for now`);
console.log("");

const emailChoice = await ask("Select", String(EMAIL_PROVIDERS.length + 2));
const emailIndex = parseInt(emailChoice, 10) - 1;
const skipEmail = emailIndex >= EMAIL_PROVIDERS.length + 1 || emailIndex < 0;

if (!skipEmail) {
    const isCustom = emailIndex === EMAIL_PROVIDERS.length;
    const provider = isCustom ? "custom" : EMAIL_PROVIDERS[emailIndex].key;
    const providerName = isCustom ? "Custom SMTP" : EMAIL_PROVIDERS[emailIndex].name;

    const emailAddress = await ask(`${providerName} email address`);
    const emailPassword = await askSecret("App Password / SMTP password");
    const fromName = await ask("Display name (From header)", userName || "Orbis");

    let smtpHost: string | undefined;
    let smtpPort: number | undefined;
    if (isCustom) {
        smtpHost = await ask("SMTP host (e.g., smtp.example.com)");
        const portStr = await ask("SMTP port", "587");
        smtpPort = parseInt(portStr, 10);
    }

    try {
        const body: Record<string, unknown> = {
            provider,
            email: emailAddress,
            password: emailPassword,
            fromName,
        };
        if (smtpHost) body.smtpHost = smtpHost;
        if (smtpPort) body.smtpPort = smtpPort;

        await api("POST", "/api/email/config", body, accessToken);
        pass(`Email configured (${providerName}: ${emailAddress})`);

        // Verify connection
        info("Testing SMTP connection...");
        try {
            await api("POST", "/api/email/config/verify", {}, accessToken);
            pass("SMTP connection verified!");
        } catch (err) {
            warn(`SMTP verification failed: ${(err as Error).message}`);
            info("You can fix this later via POST /api/email/config");
        }
    } catch (err) {
        warn(`Could not save email config: ${(err as Error).message}`);
    }
} else {
    info("Skipped email configuration");
    info("You can configure it later: POST /api/email/config");
}

// ─── Summary ─────────────────────────────────────────────
section("Setup Complete!");

console.log(`
  ${BOLD}User:${NC}        ${userName} <${userEmail}>
  ${BOLD}Agent:${NC}       ${agentName} (${agentTone}, ${agentLang})
  ${BOLD}Email:${NC}       ${skipEmail ? "not configured" : "configured"}
  ${BOLD}API:${NC}         ${API_URL}

  ${BOLD}Start chatting:${NC}
    curl -X POST ${API_URL}/api/sessions \\
      -H "Authorization: Bearer ${accessToken.substring(0, 20)}..." \\
      -H "Content-Type: application/json" \\
      -d '{"channel":"api"}'

  ${BOLD}Run diagnostics:${NC}  npm run doctor
  ${BOLD}Re-onboard:${NC}       npm run onboard

${GREEN}${BOLD}  Welcome to Orbis!${NC}
`);

rl.close();
