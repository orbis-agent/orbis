/**
 * @orbis/signal — Signal Messenger integration for Orbis.
 *
 * Features:
 * - End-to-end encrypted messaging via Signal
 * - Uses signal-cli-rest-api Docker container (HTTP polling)
 * - Per-contact sessions with sig_ prefix
 * - Zero dependencies beyond @orbis/shared (native fetch)
 *
 * Setup:
 * 1. docker run -p 8080:8080 bbernhard/signal-cli-rest-api
 * 2. Link phone via QR: GET http://localhost:8080/v1/qrcodelink?device_name=orbis
 * 3. Set SIGNAL_CLI_URL and SIGNAL_PHONE_NUMBER in .env
 */

const CORE_API_URL = process.env.CORE_API_URL || "http://localhost:3000";
const SIGNAL_CLI_URL = process.env.SIGNAL_CLI_URL || "http://localhost:8080";
const SIGNAL_PHONE = process.env.SIGNAL_PHONE_NUMBER || "";
const POLL_INTERVAL_MS = parseInt(process.env.SIGNAL_POLL_MS || "2000", 10);

if (!SIGNAL_PHONE) {
    console.error("[SIGNAL] SIGNAL_PHONE_NUMBER not set.");
    console.error("[SIGNAL] Set it in your .env file or Orbis Settings > Integraciones.");
    process.exit(1);
}

// Session tracking: sender phone → sessionId
const sessions = new Map<string, string>();

// ─── Core API Helpers ───────────────────────────────────

async function getOrCreateSession(senderPhone: string): Promise<string> {
    const existing = sessions.get(senderPhone);
    if (existing) return existing;

    const res = await fetch(`${CORE_API_URL}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `sig_${senderPhone}`, channel: "signal" }),
    });
    const data = (await res.json()) as { id: string };
    sessions.set(senderPhone, data.id);
    return data.id;
}

async function sendToAgent(sessionId: string, userId: string, content: string): Promise<string> {
    const res = await fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `sig_${userId}`, content }),
    });
    const data = (await res.json()) as { response?: string };
    return data.response || "No response";
}

// ─── Signal Send ────────────────────────────────────────

async function sendSignalMessage(recipient: string, text: string): Promise<void> {
    try {
        await fetch(`${SIGNAL_CLI_URL}/v2/send`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                message: text,
                number: SIGNAL_PHONE,
                recipients: [recipient],
            }),
        });
    } catch (err) {
        console.error(`[SIGNAL] Failed to send to ${recipient}:`, (err as Error).message);
    }
}

function splitMessage(text: string, maxLength: number = 4096): string[] {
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

// ─── Signal Polling ─────────────────────────────────────

interface SignalMessage {
    envelope?: {
        source?: string;
        dataMessage?: {
            message?: string;
            timestamp?: number;
        };
    };
}

async function pollMessages(): Promise<void> {
    try {
        const res = await fetch(
            `${SIGNAL_CLI_URL}/v1/receive/${encodeURIComponent(SIGNAL_PHONE)}`,
            { signal: AbortSignal.timeout(10_000) },
        );

        if (!res.ok) {
            if (res.status !== 204) {
                console.error(`[SIGNAL] Poll error: ${res.status} ${res.statusText}`);
            }
            return;
        }

        const messages = (await res.json()) as SignalMessage[];

        for (const msg of messages) {
            const source = msg.envelope?.source;
            const text = msg.envelope?.dataMessage?.message;

            if (!source || !text) continue;
            // Skip our own messages
            if (source === SIGNAL_PHONE) continue;

            console.log(`[SIGNAL] ${source}: ${text.substring(0, 50)}...`);

            try {
                const sessionId = await getOrCreateSession(source);
                const response = await sendToAgent(sessionId, source, text);

                const chunks = splitMessage(response);
                for (const chunk of chunks) {
                    await sendSignalMessage(source, chunk);
                }
            } catch (err) {
                console.error(`[SIGNAL] Error processing message from ${source}:`, (err as Error).message);
            }
        }
    } catch (err) {
        // Timeout or connection error — signal-cli might not be running
        const message = (err as Error).message;
        if (!message.includes("abort") && !message.includes("timeout")) {
            console.error("[SIGNAL] Poll error:", message);
        }
    }
}

// ─── Start ──────────────────────────────────────────────

console.log(`[SIGNAL] Orbis Signal bot running (polling every ${POLL_INTERVAL_MS}ms)`);
console.log(`[SIGNAL] Phone: ${SIGNAL_PHONE}`);
console.log(`[SIGNAL] Signal CLI: ${SIGNAL_CLI_URL}`);
console.log(`[SIGNAL] Waiting for incoming messages...`);

const interval = setInterval(pollMessages, POLL_INTERVAL_MS);

process.on("SIGINT", () => { clearInterval(interval); process.exit(0); });
process.on("SIGTERM", () => { clearInterval(interval); process.exit(0); });
