/**
 * @orbis/whatsapp — WhatsApp integration for Orbis via Baileys.
 *
 * Features:
 * - Multi-device WhatsApp Web protocol (no phone needed after pairing)
 * - Text messages → Core agent → Response
 * - Voice messages → STT → Core agent → Response
 * - QR code pairing on first run
 * - Session persistence (auth state saved to disk)
 * - Message splitting for WhatsApp's limits
 *
 * Uses Baileys — open-source WhatsApp Web API (no official API key needed).
 */

import { makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage } from "baileys";
import { Boom } from "@hapi/boom";
import { mkdir } from "node:fs/promises";

const CORE_API_URL = process.env.CORE_API_URL || "http://localhost:3000";
const VOICE_SERVER_URL = process.env.VOICE_SERVER_URL || "http://localhost:3001";
const AUTH_DIR = process.env.WHATSAPP_AUTH_DIR || "./whatsapp-auth";
const SERVICE_TOKEN = process.env.ORBIS_SERVICE_TOKEN || process.env.JWT_SECRET || "";

// Session tracking: remoteJid → sessionId
const sessions = new Map<string, string>();

// Pending approval tracking: jid → approvalId (for text-based approval responses)
const pendingApprovalsByJid = new Map<string, string>();

// ─── Core API Helpers ───────────────────────────────────

async function getOrCreateSession(jid: string): Promise<string> {
    const existing = sessions.get(jid);
    if (existing) return existing;

    // Use phone number as userId (strip @s.whatsapp.net)
    const phone = jid.split("@")[0];
    const res = await fetch(`${CORE_API_URL}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `wa_${phone}`, channel: "whatsapp" }),
    });
    const data: any = await res.json();
    sessions.set(jid, data.id);
    return data.id;
}

async function sendToAgent(sessionId: string, userId: string, content: string): Promise<string> {
    const res = await fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, content }),
    });
    const data: any = await res.json();
    return data.response || "No response";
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

// ─── Approval Helpers ───────────────────────────────────

interface PendingApprovalInfo {
    id: string;
    toolName: string;
    riskLevel: string;
}

async function fetchPendingApprovals(userId: string): Promise<PendingApprovalInfo[]> {
    try {
        const res = await fetch(
            `${CORE_API_URL}/api/internal/approvals/pending?userId=${encodeURIComponent(userId)}`,
            { headers: { "X-Service-Token": SERVICE_TOKEN } },
        );
        if (!res.ok) return [];
        return (await res.json()) as PendingApprovalInfo[];
    } catch { return []; }
}

async function respondToApproval(approvalId: string, approved: boolean): Promise<void> {
    await fetch(`${CORE_API_URL}/api/internal/approvals/${approvalId}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Service-Token": SERVICE_TOKEN },
        body: JSON.stringify({ approved }),
    });
}

// ─── WhatsApp Connection ────────────────────────────────

async function startWhatsApp(): Promise<void> {
    await mkdir(AUTH_DIR, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        auth: state,
        printQRInTerminal: true,
        browser: ["Orbis Agent", "Desktop", "1.0.0"],
    });

    // Save auth credentials on update
    sock.ev.on("creds.update", saveCreds);

    // Handle connection events
    sock.ev.on("connection.update", (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            console.log("[WHATSAPP] Scan the QR code above with your WhatsApp app");
        }

        if (connection === "close") {
            const reason = (lastDisconnect?.error as Boom)?.output?.statusCode;
            const shouldReconnect = reason !== DisconnectReason.loggedOut;

            console.log(`[WHATSAPP] Connection closed. Reason: ${reason}`);
            if (shouldReconnect) {
                console.log("[WHATSAPP] Reconnecting...");
                setTimeout(startWhatsApp, 3000);
            } else {
                console.log("[WHATSAPP] Logged out. Delete auth folder and restart to re-pair.");
            }
        }

        if (connection === "open") {
            console.log("[WHATSAPP] Connected successfully!");
        }
    });

    // Handle incoming messages
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
        if (type !== "notify") return;

        for (const msg of messages) {
            // Skip self messages, status updates, and group messages
            if (msg.key.fromMe) continue;
            if (msg.key.remoteJid === "status@broadcast") continue;
            if (msg.key.remoteJid?.endsWith("@g.us")) continue; // Groups (can enable later)

            const jid = msg.key.remoteJid!;
            const phone = jid.split("@")[0];
            const userId = `wa_${phone}`;

            // Handle text messages
            const textContent = msg.message?.conversation
                || msg.message?.extendedTextMessage?.text;

            if (textContent) {
                // Check for approval responses (reply "1" to approve, "2" to deny)
                const pendingApprovalId = pendingApprovalsByJid.get(jid);
                if (pendingApprovalId && (textContent === "1" || textContent === "2")) {
                    const approved = textContent === "1";
                    pendingApprovalsByJid.delete(jid);
                    try {
                        await respondToApproval(pendingApprovalId, approved);
                        await sock.sendMessage(jid, {
                            text: approved
                                ? "Tool approved. Continuing..."
                                : "Tool denied. Action was blocked.",
                        });
                    } catch {
                        await sock.sendMessage(jid, { text: "Error — approval may have expired." });
                    }
                    continue;
                }

                try {
                    // Show typing indicator
                    await sock.presenceSubscribe(jid);
                    await sock.sendPresenceUpdate("composing", jid);

                    const sessionId = await getOrCreateSession(jid);

                    // Start agent processing (may block on tool approval)
                    const messagePromise = sendToAgent(sessionId, userId, textContent);

                    // Poll for approvals while waiting
                    const shownApprovals = new Set<string>();
                    let polling = true;

                    const pollLoop = (async () => {
                        while (polling) {
                            await new Promise(r => setTimeout(r, 2000));
                            if (!polling) break;
                            const approvals = await fetchPendingApprovals(userId);
                            for (const a of approvals) {
                                if (shownApprovals.has(a.id)) continue;
                                shownApprovals.add(a.id);
                                pendingApprovalsByJid.set(jid, a.id);
                                await sock.sendMessage(jid, {
                                    text: `Action approval required (${a.riskLevel} risk)\n` +
                                        `Tool: ${a.toolName}\n\n` +
                                        `Reply *1* to Approve\n` +
                                        `Reply *2* to Deny\n\n` +
                                        `Auto-deny in 60 seconds.`,
                                });
                            }
                        }
                    })();

                    const response = await messagePromise;
                    polling = false;
                    await pollLoop.catch(() => {});
                    pendingApprovalsByJid.delete(jid);

                    await sock.sendPresenceUpdate("paused", jid);

                    const chunks = splitMessage(response);
                    for (const chunk of chunks) {
                        await sock.sendMessage(jid, { text: chunk });
                    }
                } catch (err) {
                    console.error("[WHATSAPP] Error:", (err as Error).message);
                    await sock.sendMessage(jid, {
                        text: "An error occurred. Please try again.",
                    }).catch(() => {});
                }
                continue;
            }

            // Handle audio messages
            const audioMessage = msg.message?.audioMessage;
            if (audioMessage) {
                try {
                    await sock.sendPresenceUpdate("composing", jid);

                    // Download audio
                    const audioBuffer = await downloadMediaMessage(msg, "buffer", {}) as Buffer;

                    // Transcribe via voice server
                    const sttResponse = await fetch(`${VOICE_SERVER_URL}/stt`, {
                        method: "POST",
                        headers: { "Content-Type": "audio/ogg" },
                        body: audioBuffer,
                    });

                    if (!sttResponse.ok) {
                        await sock.sendMessage(jid, {
                            text: "Voice transcription is not available. Please type your message.",
                        });
                        continue;
                    }

                    const sttData: any = await sttResponse.json();
                    const transcript = sttData.text || "";

                    if (!transcript.trim()) {
                        await sock.sendMessage(jid, {
                            text: "I couldn't understand the voice message. Could you try again?",
                        });
                        continue;
                    }

                    // Show transcription
                    await sock.sendMessage(jid, { text: `_Heard: "${transcript}"_` });

                    const sessionId = await getOrCreateSession(jid);
                    const response = await sendToAgent(sessionId, userId, transcript);

                    await sock.sendPresenceUpdate("paused", jid);

                    const responseChunks = splitMessage(response);
                    for (const chunk of responseChunks) {
                        await sock.sendMessage(jid, { text: chunk });
                    }
                } catch (err) {
                    console.error("[WHATSAPP] Voice error:", (err as Error).message);
                    await sock.sendMessage(jid, {
                        text: "Error processing voice message. Please try again.",
                    }).catch(() => {});
                }
            }
        }
    });
}

// ─── Start ──────────────────────────────────────────────

console.log("[WHATSAPP] Starting Orbis WhatsApp bot...");
startWhatsApp().catch((err) => {
    console.error("[WHATSAPP] Fatal error:", err);
    process.exit(1);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
