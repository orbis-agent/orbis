/**
 * @orbis/teams — Microsoft Teams integration for Orbis.
 *
 * Features:
 * - Direct messages → Core agent → Response
 * - @mentions in channels → Thread-based response
 * - Typing indicators
 * - Enterprise SSO via Azure AD
 *
 * Uses Bot Framework SDK with CloudAdapter for Teams-optimized bot.
 *
 * Setup:
 * 1. Register an app in Azure AD
 * 2. Create a Bot Framework registration
 * 3. Set TEAMS_APP_ID and TEAMS_APP_PASSWORD in .env
 */

import {
    CloudAdapter,
    ConfigurationBotFrameworkAuthentication,
    TurnContext,
    ActivityTypes,
} from "botbuilder";
import express from "express";

const CORE_API_URL = process.env.CORE_API_URL || "http://localhost:3000";
const TEAMS_APP_ID = process.env.TEAMS_APP_ID || "";
const TEAMS_APP_PASSWORD = process.env.TEAMS_APP_PASSWORD || "";
const TEAMS_PORT = parseInt(process.env.TEAMS_PORT || "3005", 10);

if (!TEAMS_APP_ID || !TEAMS_APP_PASSWORD) {
    console.error("[TEAMS] TEAMS_APP_ID and TEAMS_APP_PASSWORD are required.");
    console.error("[TEAMS] Register a bot at https://dev.botframework.com/bots/new");
    process.exit(1);
}

// Session tracking: conversationId → sessionId
const sessions = new Map<string, string>();

// ─── Core API Helpers ───────────────────────────────────

async function getOrCreateSession(conversationId: string, userId: string): Promise<string> {
    const existing = sessions.get(conversationId);
    if (existing) return existing;

    const res = await fetch(`${CORE_API_URL}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `teams_${userId}`, channel: "teams" }),
    });
    const data = (await res.json()) as { id: string };
    sessions.set(conversationId, data.id);
    return data.id;
}

async function sendToAgent(sessionId: string, userId: string, content: string): Promise<string> {
    const res = await fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `teams_${userId}`, content }),
    });
    const data = (await res.json()) as { response?: string };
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

// ─── Bot Framework Setup ────────────────────────────────

const botFrameworkAuth = new ConfigurationBotFrameworkAuthentication({
    MicrosoftAppId: TEAMS_APP_ID,
    MicrosoftAppPassword: TEAMS_APP_PASSWORD,
    MicrosoftAppType: "SingleTenant",
});

const adapter = new CloudAdapter(botFrameworkAuth);

// Error handler
adapter.onTurnError = async (context: TurnContext, error: Error) => {
    console.error("[TEAMS] Turn error:", error.message);
    await context.sendActivity("An error occurred. Please try again.").catch(() => {});
};

// ─── Message Handler ────────────────────────────────────

async function handleMessage(context: TurnContext): Promise<void> {
    if (context.activity.type !== ActivityTypes.Message) return;

    let text = context.activity.text || "";

    // Strip @mention from channel messages
    if (context.activity.entities) {
        for (const entity of context.activity.entities) {
            if (entity.type === "mention" && entity.mentioned?.id === TEAMS_APP_ID) {
                text = text.replace(entity.text || "", "").trim();
            }
        }
    }

    if (!text) return;

    const conversationId = context.activity.conversation?.id || "unknown";
    const userId = context.activity.from?.aadObjectId || context.activity.from?.id || "unknown";

    console.log(`[TEAMS] ${userId}: ${text.substring(0, 50)}...`);

    // Send typing indicator
    await context.sendActivity({ type: ActivityTypes.Typing });

    try {
        const sessionId = await getOrCreateSession(conversationId, userId);
        const response = await sendToAgent(sessionId, userId, text);

        const chunks = splitMessage(response);
        for (const chunk of chunks) {
            await context.sendActivity(chunk);
        }
    } catch (err) {
        console.error(`[TEAMS] Error processing message:`, (err as Error).message);
        await context.sendActivity("An error occurred. Please try again.").catch(() => {});
    }
}

// ─── Express Server ─────────────────────────────────────

const app = express();
app.use(express.json());

app.post("/api/messages", async (req, res) => {
    await adapter.process(req, res, handleMessage);
});

app.get("/health", (_req, res) => {
    res.json({ status: "ok", channel: "teams" });
});

// ─── Start ──────────────────────────────────────────────

app.listen(TEAMS_PORT, () => {
    console.log(`[TEAMS] Orbis Teams bot running on port ${TEAMS_PORT}`);
    console.log(`[TEAMS] Messaging endpoint: http://localhost:${TEAMS_PORT}/api/messages`);
    console.log(`[TEAMS] Waiting for incoming messages...`);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
