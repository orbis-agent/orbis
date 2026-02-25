/**
 * @orbis/slack — Slack Bot integration for Orbis.
 *
 * Features:
 * - Direct messages → Core agent → Response
 * - @mentions in channels → Thread-based response
 * - Slash commands: /orbis, /orbis-tools
 * - Thread-aware sessions (one agent session per Slack thread)
 * - Block Kit formatting for rich responses
 *
 * Uses @slack/bolt for clean, event-driven Slack app development.
 */

import pkg from "@slack/bolt";
const { App } = pkg;

const CORE_API_URL = process.env.CORE_API_URL || "http://localhost:3000";
const SERVICE_TOKEN = process.env.ORBIS_SERVICE_TOKEN || process.env.JWT_SECRET || "";

// ─── Load config: try core API first, fall back to env vars ─

async function loadConfig(): Promise<{ botToken: string; appToken: string; signingSecret: string }> {
    try {
        const res = await fetch(`${CORE_API_URL}/api/internal/integration-config/slack`);
        if (res.ok) {
            const data = await res.json() as Record<string, string>;
            const botToken = data.SLACK_BOT_TOKEN || process.env.SLACK_BOT_TOKEN || "";
            const appToken = data.SLACK_APP_TOKEN || process.env.SLACK_APP_TOKEN || "";
            const signingSecret = data.SLACK_SIGNING_SECRET || process.env.SLACK_SIGNING_SECRET || "";
            if (botToken) {
                console.log("[SLACK] Loaded config from Orbis dashboard");
                return { botToken, appToken, signingSecret };
            }
        }
    } catch { /* Core API not available, fall back to env */ }

    return {
        botToken: process.env.SLACK_BOT_TOKEN || "",
        appToken: process.env.SLACK_APP_TOKEN || "",
        signingSecret: process.env.SLACK_SIGNING_SECRET || "",
    };
}

const config = await loadConfig();

if (!config.botToken) {
    console.error("[SLACK] SLACK_BOT_TOKEN not set. Configure it in Orbis Settings > Integraciones or in your .env file.");
    process.exit(1);
}

const SLACK_BOT_TOKEN = config.botToken;
const SLACK_APP_TOKEN = config.appToken;
const SLACK_SIGNING_SECRET = config.signingSecret;

// Session tracking: threadTs or channelId → sessionId
const sessions = new Map<string, string>();

// ─── Slack App ──────────────────────────────────────────

const app = new App({
    token: SLACK_BOT_TOKEN,
    ...(SLACK_APP_TOKEN
        ? { socketMode: true, appToken: SLACK_APP_TOKEN }
        : { signingSecret: SLACK_SIGNING_SECRET }),
});

// ─── Core API Helpers ───────────────────────────────────

async function getOrCreateSession(contextId: string, userId: string): Promise<string> {
    const existing = sessions.get(contextId);
    if (existing) return existing;

    const res = await fetch(`${CORE_API_URL}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `sl_${userId}`, channel: "slack" }),
    });
    const data = (await res.json()) as { id: string };
    sessions.set(contextId, data.id);
    return data.id;
}

async function sendToAgent(sessionId: string, userId: string, content: string): Promise<string> {
    const res = await fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `sl_${userId}`, content }),
    });
    const data = (await res.json()) as { response?: string };
    return data.response || "No response";
}

function splitMessage(text: string, maxLength: number = 3000): string[] {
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

// Approval button action handlers
app.action(/^approve_/, async ({ action, ack, respond }) => {
    await ack();
    const approvalId = (action as any).action_id.replace("approve_", "");
    try {
        await respondToApproval(approvalId, true);
        await respond({ text: "Tool approved. Continuing execution...", replace_original: true });
    } catch {
        await respond({ text: "Error — approval may have expired.", replace_original: false });
    }
});

app.action(/^deny_/, async ({ action, ack, respond }) => {
    await ack();
    const approvalId = (action as any).action_id.replace("deny_", "");
    try {
        await respondToApproval(approvalId, false);
        await respond({ text: "Tool denied. Action was blocked.", replace_original: true });
    } catch {
        await respond({ text: "Error — approval may have expired.", replace_original: false });
    }
});

// ─── Message Handler (DMs + Mentions) ───────────────────

app.event("message", async ({ event, say }) => {
    // Skip bot messages and message_changed events
    if ("bot_id" in event) return;
    if (event.subtype) return;
    if (!("text" in event) || !event.text) return;

    const text = event.text.replace(/<@[A-Z0-9]+>/g, "").trim();
    if (!text) return;

    const userId = event.user!;
    // Use thread_ts for threaded conversations, channel for DMs
    const contextId = event.thread_ts || event.ts;
    const threadTs = event.thread_ts || event.ts;

    try {
        const sessionId = await getOrCreateSession(contextId, userId);
        const agentUserId = `sl_${userId}`;

        // Start agent processing (may block on tool approval)
        const messagePromise = sendToAgent(sessionId, userId, text);

        // Poll for approvals while waiting
        const shownApprovals = new Set<string>();
        let polling = true;

        const pollLoop = (async () => {
            while (polling) {
                await new Promise(r => setTimeout(r, 2000));
                if (!polling) break;
                const approvals = await fetchPendingApprovals(agentUserId);
                for (const a of approvals) {
                    if (shownApprovals.has(a.id)) continue;
                    shownApprovals.add(a.id);
                    await say({
                        thread_ts: threadTs,
                        text: `Action approval required (${a.riskLevel} risk): ${a.toolName}`,
                        blocks: [
                            {
                                type: "section",
                                text: {
                                    type: "mrkdwn",
                                    text: `*Action approval required* (${a.riskLevel} risk)\nTool: \`${a.toolName}\`\nAuto-deny in 60 seconds.`,
                                },
                            },
                            {
                                type: "actions",
                                elements: [
                                    {
                                        type: "button",
                                        text: { type: "plain_text", text: "Approve" },
                                        style: "primary",
                                        action_id: `approve_${a.id}`,
                                    },
                                    {
                                        type: "button",
                                        text: { type: "plain_text", text: "Deny" },
                                        style: "danger",
                                        action_id: `deny_${a.id}`,
                                    },
                                ],
                            },
                        ],
                    });
                }
            }
        })();

        const response = await messagePromise;
        polling = false;
        await pollLoop.catch(() => {});

        const chunks = splitMessage(response);
        for (const chunk of chunks) {
            await say({ text: chunk, thread_ts: threadTs });
        }
    } catch (err) {
        console.error("[SLACK] Error:", (err as Error).message);
        await say({
            text: "An error occurred. Please try again.",
            thread_ts: threadTs,
        }).catch(() => {});
    }
});

// ─── App Mention Handler ────────────────────────────────

app.event("app_mention", async ({ event, say }) => {
    const text = event.text.replace(/<@[A-Z0-9]+>/g, "").trim();
    if (!text) return;

    const userId = event.user || "unknown";
    const contextId = event.thread_ts ?? event.ts;
    const threadTs = event.thread_ts ?? event.ts;

    try {
        const sessionId = await getOrCreateSession(contextId!, userId);
        const response = await sendToAgent(sessionId, userId, text);

        const chunks = splitMessage(response);
        for (const chunk of chunks) {
            await say({ text: chunk, thread_ts: threadTs });
        }
    } catch (err) {
        console.error("[SLACK] Mention error:", (err as Error).message);
        await say({
            text: "An error occurred. Please try again.",
            thread_ts: threadTs,
        }).catch(() => {});
    }
});

// ─── Slash Commands ─────────────────────────────────────

app.command("/orbis", async ({ command, ack, respond }) => {
    await ack();

    const userId = command.user_id;
    const text = command.text.trim();

    if (!text) {
        await respond("Usage: `/orbis <your question>`\nExample: `/orbis What's the weather in Miami?`");
        return;
    }

    const contextId = `cmd_${command.channel_id}_${Date.now()}`;

    try {
        const sessionId = await getOrCreateSession(contextId, userId);
        const response = await sendToAgent(sessionId, userId, text);

        const chunks = splitMessage(response);
        await respond(chunks[0]);
        // Follow-ups would need the response_url for additional messages
    } catch {
        await respond("An error occurred. Please try again.");
    }
});

app.command("/orbis-tools", async ({ ack, respond }) => {
    await ack();

    try {
        const res = await fetch(`${CORE_API_URL}/api/tools`);
        const tools = (await res.json()) as Array<{ name: string; description: string }>;
        const list = tools.slice(0, 30).map(t => `\`${t.name}\` — ${t.description}`).join("\n");
        await respond(`*Available tools (${tools.length}):*\n${list}`);
    } catch {
        await respond("Could not fetch tools. Is the core server running?");
    }
});

// ─── Start ──────────────────────────────────────────────

(async () => {
    const port = parseInt(process.env.SLACK_PORT || "3003", 10);
    await app.start(port);
    console.log(`[SLACK] Orbis Slack bot running (port ${port})`);
})();

process.on("SIGINT", async () => { await app.stop(); process.exit(0); });
process.on("SIGTERM", async () => { await app.stop(); process.exit(0); });
