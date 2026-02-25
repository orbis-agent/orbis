/**
 * @orbis/imessage — iMessage integration for Orbis (macOS only).
 *
 * Features:
 * - Polls ~/Library/Messages/chat.db (SQLite, read-only)
 * - Sends responses via AppleScript
 * - Per-contact sessions with im_ prefix
 * - Unique to Orbis — no other AI agent framework has native iMessage
 *
 * Requirements:
 * - macOS only
 * - Full Disk Access granted to terminal (System Settings > Privacy)
 */

import Database from "better-sqlite3";
import { execSync } from "child_process";
import { existsSync } from "fs";
import { homedir } from "os";

const CORE_API_URL = process.env.CORE_API_URL || "http://localhost:3000";
const POLL_INTERVAL_MS = parseInt(process.env.IMESSAGE_POLL_MS || "2000", 10);
const CHAT_DB_PATH = `${homedir()}/Library/Messages/chat.db`;

// Session tracking: handle_id → sessionId
const sessions = new Map<string, string>();

// Track last processed message ROWID
let lastRowId = 0;

// ─── Core API Helpers ───────────────────────────────────

async function getOrCreateSession(handleId: string): Promise<string> {
    const existing = sessions.get(handleId);
    if (existing) return existing;

    const res = await fetch(`${CORE_API_URL}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `im_${handleId}`, channel: "imessage" }),
    });
    const data = (await res.json()) as { id: string };
    sessions.set(handleId, data.id);
    return data.id;
}

async function sendToAgent(sessionId: string, userId: string, content: string): Promise<string> {
    const res = await fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `im_${userId}`, content }),
    });
    const data = (await res.json()) as { response?: string };
    return data.response || "No response";
}

// ─── AppleScript Send ───────────────────────────────────

function sendIMessage(handle: string, text: string): void {
    // Escape special characters for AppleScript
    const escaped = text
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n");

    const script = `
        tell application "Messages"
            set targetService to 1st account whose service type = iMessage
            set targetBuddy to participant "${handle}" of targetService
            send "${escaped}" to targetBuddy
        end tell
    `;

    try {
        execSync(`osascript -e '${script.replace(/'/g, "'\\''")}'`, {
            timeout: 10_000,
            stdio: "pipe",
        });
    } catch (err) {
        console.error(`[iMESSAGE] Failed to send to ${handle}:`, (err as Error).message);
    }
}

function splitMessage(text: string, maxLength: number = 2000): string[] {
    const chunks: string[] = [];
    let remaining = text;
    while (remaining.length > 0) {
        if (remaining.length <= maxLength) {
            chunks.push(remaining);
            break;
        }
        let splitIndex = remaining.lastIndexOf("\n", maxLength);
        if (splitIndex === -1 || splitIndex < maxLength / 2) {
            splitIndex = remaining.lastIndexOf(" ", maxLength);
        }
        if (splitIndex === -1) splitIndex = maxLength;
        chunks.push(remaining.substring(0, splitIndex));
        remaining = remaining.substring(splitIndex).trimStart();
    }
    return chunks;
}

// ─── Database Polling ───────────────────────────────────

function initDb(): Database.Database {
    if (!existsSync(CHAT_DB_PATH)) {
        console.error("[iMESSAGE] chat.db not found. This only works on macOS.");
        console.error(`[iMESSAGE] Expected path: ${CHAT_DB_PATH}`);
        process.exit(1);
    }

    try {
        const db = new Database(CHAT_DB_PATH, { readonly: true, fileMustExist: true });
        // Get the latest ROWID to avoid processing old messages
        const row = db.prepare("SELECT MAX(ROWID) as maxId FROM message").get() as { maxId: number } | undefined;
        lastRowId = row?.maxId || 0;
        console.log(`[iMESSAGE] Connected to chat.db, starting from ROWID ${lastRowId}`);
        return db;
    } catch (err) {
        console.error("[iMESSAGE] Cannot open chat.db. Grant Full Disk Access to your terminal.");
        console.error(`[iMESSAGE] System Settings > Privacy & Security > Full Disk Access`);
        console.error(`[iMESSAGE] Error: ${(err as Error).message}`);
        process.exit(1);
    }
}

interface MessageRow {
    ROWID: number;
    text: string;
    handle_id: string;
}

async function pollMessages(db: Database.Database): Promise<void> {
    try {
        const rows = db.prepare(`
            SELECT m.ROWID, m.text, h.id as handle_id
            FROM message m
            JOIN handle h ON m.handle_id = h.ROWID
            WHERE m.ROWID > ?
              AND m.is_from_me = 0
              AND m.text IS NOT NULL
              AND m.text != ''
            ORDER BY m.ROWID ASC
            LIMIT 20
        `).all(lastRowId) as MessageRow[];

        for (const row of rows) {
            lastRowId = row.ROWID;
            console.log(`[iMESSAGE] ${row.handle_id}: ${row.text.substring(0, 50)}...`);

            try {
                const sessionId = await getOrCreateSession(row.handle_id);
                const response = await sendToAgent(sessionId, row.handle_id, row.text);

                const chunks = splitMessage(response);
                for (const chunk of chunks) {
                    sendIMessage(row.handle_id, chunk);
                }
            } catch (err) {
                console.error(`[iMESSAGE] Error processing message from ${row.handle_id}:`, (err as Error).message);
            }
        }
    } catch (err) {
        console.error("[iMESSAGE] Poll error:", (err as Error).message);
    }
}

// ─── Start ──────────────────────────────────────────────

const db = initDb();

console.log(`[iMESSAGE] Orbis iMessage bot running (polling every ${POLL_INTERVAL_MS}ms)`);
console.log(`[iMESSAGE] Waiting for incoming messages...`);

const interval = setInterval(() => pollMessages(db), POLL_INTERVAL_MS);

process.on("SIGINT", () => { clearInterval(interval); db.close(); process.exit(0); });
process.on("SIGTERM", () => { clearInterval(interval); db.close(); process.exit(0); });
