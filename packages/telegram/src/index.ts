/**
 * @orbis/telegram — Telegram Bot integration for Orbis.
 *
 * Features:
 * - Text messages → Core agent → Response
 * - Voice messages → STT → Core agent → TTS → Voice note response
 * - Commands: /start, /help, /memory, /tools
 * - Inline mode for quick queries
 *
 * Uses grammY framework for clean, type-safe bot development.
 */

import { Bot, Context, session, InlineKeyboard } from "grammy";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CORE_API_URL = process.env.CORE_API_URL || "http://localhost:3000";
const SERVICE_TOKEN = process.env.ORBIS_SERVICE_TOKEN || process.env.JWT_SECRET || "";

if (!BOT_TOKEN) {
    console.error("[TELEGRAM] TELEGRAM_BOT_TOKEN not set");
    process.exit(1);
}

// Session data per user
interface SessionData {
    sessionId: string | null;
}

const bot = new Bot<Context & { session: SessionData }>(BOT_TOKEN);

// Session middleware
bot.use(session({
    initial: (): SessionData => ({ sessionId: null }),
}));

// ─── Commands ───────────────────────────────────────────

bot.command("start", async (ctx) => {
    await ctx.reply(
        "Hello! I'm Orbis, your AI assistant.\n\n" +
        "I can help you with research, analysis, web scraping, email, and much more.\n\n" +
        "Just send me a message or a voice note to get started!\n\n" +
        "Commands:\n" +
        "/help — Show available commands\n" +
        "/tools — List available tools\n" +
        "/memory — View saved memories\n" +
        "/reset — Start a new session",
    );
});

bot.command("help", async (ctx) => {
    await ctx.reply(
        "How to use Orbis:\n\n" +
        "Send a text message — I'll process it and respond\n" +
        "Send a voice note — I'll transcribe, process, and respond with voice\n\n" +
        "I have tools for:\n" +
        "- Web browsing and scraping\n" +
        "- Google search and Maps\n" +
        "- Email sending and reading\n" +
        "- Data analysis and reports\n" +
        "- Competitor monitoring\n" +
        "...and more!",
    );
});

bot.command("tools", async (ctx) => {
    try {
        const response = await fetch(`${CORE_API_URL}/api/tools`);
        const tools = (await response.json()) as any[];
        const toolList = tools
            .map(t => `- ${t.name}: ${t.description}`)
            .join("\n");
        await ctx.reply(`Available tools (${tools.length}):\n\n${toolList}`);
    } catch {
        await ctx.reply("Could not fetch tools list. Is the core server running?");
    }
});

bot.command("reset", async (ctx) => {
    (ctx as any).session.sessionId = null;
    await ctx.reply("Session reset. Send a new message to start fresh.");
});

// ─── Text Messages ──────────────────────────────────────

bot.on("message:text", async (ctx) => {
    const userId = `tg_${ctx.from.id}`;
    const text = ctx.message.text;

    // Ensure session exists
    let sessionId = (ctx as any).session.sessionId;
    if (!sessionId) {
        try {
            const res = await fetch(`${CORE_API_URL}/api/sessions`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId, channel: "telegram" }),
            });
            const data: any = await res.json();
            sessionId = data.id;
            (ctx as any).session.sessionId = sessionId;
        } catch {
            await ctx.reply("Could not connect to Orbis core. Please try again later.");
            return;
        }
    }

    // Show typing indicator
    await ctx.replyWithChatAction("typing");

    try {
        // Start message processing (may block if tool needs approval)
        const messagePromise = fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, content: text }),
        });

        // Poll for pending approvals while waiting for response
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
                    const keyboard = new InlineKeyboard()
                        .text("Approve", `approve_${a.id}`)
                        .text("Deny", `deny_${a.id}`);
                    await ctx.reply(
                        `Action approval required (${a.riskLevel} risk)\n` +
                        `Tool: ${a.toolName}\n` +
                        `Auto-deny in 60 seconds.`,
                        { reply_markup: keyboard },
                    );
                }
            }
        })();

        const res = await messagePromise;
        polling = false;
        await pollLoop.catch(() => {});

        const data: any = await res.json();

        // Split long messages (Telegram limit: 4096 chars)
        const response = data.response || "No response";
        if (response.length <= 4096) {
            await ctx.reply(response);
        } else {
            const chunks = splitMessage(response, 4096);
            for (const chunk of chunks) {
                await ctx.reply(chunk);
            }
        }
    } catch (err) {
        console.error("[TELEGRAM] Error:", (err as Error).message);
        await ctx.reply("An error occurred. Please try again.");
    }
});

// ─── Voice Messages ─────────────────────────────────────

bot.on("message:voice", async (ctx) => {
    const userId = `tg_${ctx.from.id}`;
    const VOICE_SERVER_URL = process.env.VOICE_SERVER_URL || "http://localhost:3001";

    await ctx.replyWithChatAction("typing");

    try {
        // 1. Download voice file from Telegram
        const file = await ctx.getFile();
        const fileUrl = `https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`;
        const audioResponse = await fetch(fileUrl);
        if (!audioResponse.ok) {
            await ctx.reply("Could not download voice message. Please try again.");
            return;
        }
        const audioBuffer = Buffer.from(await audioResponse.arrayBuffer());

        // 2. Transcribe via voice server STT endpoint
        const sttResponse = await fetch(`${VOICE_SERVER_URL}/stt`, {
            method: "POST",
            headers: { "Content-Type": "audio/ogg" },
            body: audioBuffer,
        });

        let transcript: string;
        if (sttResponse.ok) {
            const sttData: any = await sttResponse.json();
            transcript = sttData.text || "";
        } else {
            await ctx.reply(
                "Voice transcription is not available. " +
                "Please type your message or ensure the voice server is running.",
            );
            return;
        }

        if (!transcript.trim()) {
            await ctx.reply("I couldn't understand the voice message. Could you try again or type it out?");
            return;
        }

        // Show the transcription
        await ctx.reply(`Heard: "${transcript}"`);
        await ctx.replyWithChatAction("typing");

        // 3. Ensure session exists
        let sessionId = (ctx as any).session.sessionId;
        if (!sessionId) {
            const res = await fetch(`${CORE_API_URL}/api/sessions`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId, channel: "telegram" }),
            });
            const data: any = await res.json();
            sessionId = data.id;
            (ctx as any).session.sessionId = sessionId;
        }

        // 4. Send transcribed text to core agent
        const res = await fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, content: transcript }),
        });
        const data: any = await res.json();

        // 5. Reply with text
        const response = data.response || "No response";
        if (response.length <= 4096) {
            await ctx.reply(response);
        } else {
            const chunks = splitMessage(response, 4096);
            for (const chunk of chunks) {
                await ctx.reply(chunk);
            }
        }
    } catch (err) {
        console.error("[TELEGRAM] Voice error:", (err as Error).message);
        await ctx.reply("An error occurred processing your voice message. Please try again or type your message.");
    }
});

// ─── Approval Helpers ───────────────────────────────────

interface PendingApprovalInfo {
    id: string;
    toolName: string;
    toolArgs: Record<string, unknown>;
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

// Approval callback handler — inline keyboard buttons
bot.callbackQuery(/^(approve|deny)_(.+)$/, async (ctx) => {
    const match = ctx.callbackQuery.data?.match(/^(approve|deny)_(.+)$/);
    if (!match) return;

    const approved = match[1] === "approve";
    const approvalId = match[2];

    try {
        await respondToApproval(approvalId, approved);
        await ctx.editMessageText(
            approved
                ? "Tool approved. Continuing execution..."
                : "Tool denied. Action was blocked.",
        );
        await ctx.answerCallbackQuery(approved ? "Approved" : "Denied");
    } catch {
        await ctx.answerCallbackQuery("Error — approval may have expired");
    }
});

// ─── Helpers ────────────────────────────────────────────

function splitMessage(text: string, maxLength: number): string[] {
    const chunks: string[] = [];
    let remaining = text;
    while (remaining.length > 0) {
        if (remaining.length <= maxLength) {
            chunks.push(remaining);
            break;
        }
        // Try to split at a newline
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

// ─── Start Bot ──────────────────────────────────────────

console.log("[TELEGRAM] Starting Orbis bot...");
bot.start({
    onStart: (info) => {
        console.log(`[TELEGRAM] Bot started: @${info.username}`);
    },
});

// Graceful shutdown
process.on("SIGINT", () => bot.stop());
process.on("SIGTERM", () => bot.stop());
