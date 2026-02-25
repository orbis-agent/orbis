/**
 * @orbis/discord — Discord Bot integration for Orbis.
 *
 * Features:
 * - Text messages → Core agent → Response
 * - Slash commands: /ask, /tools, /memory
 * - Thread-based conversations (one session per thread)
 * - DM support (private conversations)
 * - Message splitting for Discord's 2000 char limit
 *
 * Uses discord.js v14 for type-safe Discord API interaction.
 */

import {
    Client, GatewayIntentBits, Events, REST, Routes, SlashCommandBuilder,
    ActionRowBuilder, ButtonBuilder, ButtonStyle,
} from "discord.js";
import type { Message, Interaction } from "discord.js";

const CORE_API_URL = process.env.CORE_API_URL || "http://localhost:3000";
const SERVICE_TOKEN = process.env.ORBIS_SERVICE_TOKEN || process.env.JWT_SECRET || "";

// ─── Load config: try core API first, fall back to env vars ─

async function loadConfig(): Promise<{ botToken: string; clientId: string }> {
    try {
        const res = await fetch(`${CORE_API_URL}/api/internal/integration-config/discord`);
        if (res.ok) {
            const data = await res.json() as Record<string, string>;
            const botToken = data.DISCORD_BOT_TOKEN || process.env.DISCORD_BOT_TOKEN || "";
            const clientId = data.DISCORD_CLIENT_ID || process.env.DISCORD_CLIENT_ID || "";
            if (botToken) {
                console.log("[DISCORD] Loaded config from Orbis dashboard");
                return { botToken, clientId };
            }
        }
    } catch { /* Core API not available, fall back to env */ }

    return {
        botToken: process.env.DISCORD_BOT_TOKEN || "",
        clientId: process.env.DISCORD_CLIENT_ID || "",
    };
}

const config = await loadConfig();

if (!config.botToken) {
    console.error("[DISCORD] DISCORD_BOT_TOKEN not set. Configure it in Orbis Settings > Integraciones or in your .env file.");
    process.exit(1);
}

const BOT_TOKEN = config.botToken;
const CLIENT_ID = config.clientId;

// Session tracking: channelId/threadId → sessionId
const sessions = new Map<string, string>();

// ─── Discord Client ─────────────────────────────────────

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.MessageContent,
    ],
});

// ─── Slash Commands Registration ────────────────────────

const commands = [
    new SlashCommandBuilder()
        .setName("ask")
        .setDescription("Ask Orbis a question")
        .addStringOption(opt =>
            opt.setName("question").setDescription("Your question").setRequired(true),
        ),
    new SlashCommandBuilder()
        .setName("tools")
        .setDescription("List available Orbis tools"),
    new SlashCommandBuilder()
        .setName("reset")
        .setDescription("Reset your conversation session"),
];

async function registerCommands(): Promise<void> {
    if (!CLIENT_ID) return;
    const rest = new REST({ version: "10" }).setToken(BOT_TOKEN!);
    try {
        await rest.put(Routes.applicationCommands(CLIENT_ID), {
            body: commands.map(c => c.toJSON()),
        });
        console.log("[DISCORD] Slash commands registered");
    } catch (err) {
        console.error("[DISCORD] Failed to register commands:", (err as Error).message);
    }
}

// ─── Core API Helpers ───────────────────────────────────

async function getOrCreateSession(contextId: string, userId: string): Promise<string> {
    const existing = sessions.get(contextId);
    if (existing) return existing;

    const res = await fetch(`${CORE_API_URL}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `dc_${userId}`, channel: "discord" }),
    });
    const data: any = await res.json();
    sessions.set(contextId, data.id);
    return data.id;
}

async function sendToAgent(sessionId: string, userId: string, content: string): Promise<string> {
    const res = await fetch(`${CORE_API_URL}/api/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: `dc_${userId}`, content }),
    });
    const data: any = await res.json();
    return data.response || "No response";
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

// ─── Approval Helpers ────────────────────────────────────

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

// ─── Message Handler ────────────────────────────────────

client.on(Events.MessageCreate, async (message: Message) => {
    // Ignore bots and system messages
    if (message.author.bot) return;
    if (!message.content.trim()) return;

    // Only respond to DMs or mentions
    const isDM = !message.guild;
    const isMentioned = message.mentions.has(client.user!);
    if (!isDM && !isMentioned) return;

    // Clean mention from message
    let content = message.content;
    if (isMentioned) {
        content = content.replace(/<@!?\d+>/g, "").trim();
    }
    if (!content) return;

    // Use thread/channel as conversation context
    const contextId = message.channel.id;
    const userId = message.author.id;

    try {
        if ("sendTyping" in message.channel) await (message.channel as any).sendTyping();
        const sessionId = await getOrCreateSession(contextId, userId);

        // Start agent processing (may block on tool approval)
        const agentUserId = `dc_${userId}`;
        const messagePromise = sendToAgent(sessionId, userId, content);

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
                    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                        new ButtonBuilder()
                            .setCustomId(`approve_${a.id}`)
                            .setLabel("Approve")
                            .setStyle(ButtonStyle.Success),
                        new ButtonBuilder()
                            .setCustomId(`deny_${a.id}`)
                            .setLabel("Deny")
                            .setStyle(ButtonStyle.Danger),
                    );
                    await message.reply({
                        content: `**Action approval required** (${a.riskLevel} risk)\nTool: \`${a.toolName}\`\nAuto-deny in 60 seconds.`,
                        components: [row],
                    });
                }
            }
        })();

        const response = await messagePromise;
        polling = false;
        await pollLoop.catch(() => {});

        const chunks = splitMessage(response);
        for (const chunk of chunks) {
            await message.reply(chunk);
        }
    } catch (err) {
        console.error("[DISCORD] Error:", (err as Error).message);
        await message.reply("An error occurred. Please try again.").catch(() => {});
    }
});

// ─── Slash Command Handler ──────────────────────────────

client.on(Events.InteractionCreate, async (interaction: Interaction) => {
    // Handle approval button clicks
    if (interaction.isButton()) {
        const match = interaction.customId.match(/^(approve|deny)_(.+)$/);
        if (match) {
            const approved = match[1] === "approve";
            const approvalId = match[2];
            try {
                await respondToApproval(approvalId, approved);
                await interaction.update({
                    content: approved
                        ? "Tool approved. Continuing execution..."
                        : "Tool denied. Action was blocked.",
                    components: [],
                });
            } catch {
                await interaction.reply({
                    content: "Error — approval may have expired.",
                    ephemeral: true,
                });
            }
            return;
        }
    }

    if (!interaction.isChatInputCommand()) return;

    const userId = interaction.user.id;
    const contextId = interaction.channelId;

    switch (interaction.commandName) {
        case "ask": {
            const question = interaction.options.getString("question", true);
            await interaction.deferReply();

            try {
                const sessionId = await getOrCreateSession(contextId, userId);
                const response = await sendToAgent(sessionId, userId, question);
                const chunks = splitMessage(response);
                await interaction.editReply(chunks[0]);
                for (let i = 1; i < chunks.length; i++) {
                    await interaction.followUp(chunks[i]);
                }
            } catch {
                await interaction.editReply("An error occurred. Please try again.");
            }
            break;
        }

        case "tools": {
            try {
                const res = await fetch(`${CORE_API_URL}/api/tools`);
                const tools = (await res.json()) as any[];
                const list = tools.slice(0, 25).map(t => `\`${t.name}\` — ${t.description}`).join("\n");
                await interaction.reply(`**Available tools (${tools.length}):**\n${list}`);
            } catch {
                await interaction.reply("Could not fetch tools. Is the core server running?");
            }
            break;
        }

        case "reset": {
            sessions.delete(contextId);
            await interaction.reply("Session reset. Start a new conversation!");
            break;
        }
    }
});

// ─── Start Bot ──────────────────────────────────────────

client.once(Events.ClientReady, (c) => {
    console.log(`[DISCORD] Bot ready: ${c.user.tag} (${c.guilds.cache.size} servers)`);
    registerCommands();
});

console.log("[DISCORD] Starting Orbis bot...");
client.login(BOT_TOKEN);

// Graceful shutdown
process.on("SIGINT", () => { client.destroy(); process.exit(0); });
process.on("SIGTERM", () => { client.destroy(); process.exit(0); });
