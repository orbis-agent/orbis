/**
 * HelpPage — Manual del usuario, troubleshooting y referencia CLI.
 * Secciones colapsables con toda la informacion necesaria para operar Orbis.
 */

import React, { useState } from "react";

// ─── Styles (matches SettingsPage) ──────────────────────

const CARD: React.CSSProperties = {
    background: "#161b22", border: "1px solid #21262d", borderRadius: 8,
    padding: 24, marginBottom: 16, cursor: "pointer",
};
const TITLE: React.CSSProperties = { color: "#e6edf3", fontSize: 16, fontWeight: 600 };
const TEXT: React.CSSProperties = { color: "#8b949e", fontSize: 14, lineHeight: 1.7, marginTop: 12 };
const CODE: React.CSSProperties = {
    background: "#0d1117", border: "1px solid #30363d", borderRadius: 6,
    padding: "10px 14px", fontFamily: "monospace", fontSize: 13, color: "#79c0ff",
    display: "block", marginTop: 8, marginBottom: 8, overflowX: "auto",
    whiteSpace: "pre",
};
const INLINE_CODE: React.CSSProperties = {
    background: "#0d1117", padding: "2px 6px", borderRadius: 4,
    fontFamily: "monospace", fontSize: 13, color: "#79c0ff",
};
const H3: React.CSSProperties = { color: "#e6edf3", fontSize: 14, fontWeight: 600, marginTop: 16, marginBottom: 8 };
const UL: React.CSSProperties = { color: "#8b949e", fontSize: 14, lineHeight: 2, paddingLeft: 20, marginTop: 4 };
const WARNING: React.CSSProperties = {
    background: "#1c1305", border: "1px solid #533d08", borderRadius: 6,
    padding: "12px 16px", marginTop: 12, marginBottom: 8,
};
const TABLE: React.CSSProperties = {
    width: "100%", borderCollapse: "collapse" as const, marginTop: 12, fontSize: 13,
};
const TH: React.CSSProperties = {
    textAlign: "left" as const, padding: "8px 12px", color: "#e6edf3",
    borderBottom: "1px solid #30363d", fontWeight: 600, fontSize: 12,
    textTransform: "uppercase" as const, letterSpacing: 0.5,
};
const TD: React.CSSProperties = {
    padding: "8px 12px", color: "#8b949e", borderBottom: "1px solid #21262d",
};

// ─── Collapsible Section ────────────────────────────────

function Section({ title, icon, children, defaultOpen = false }: {
    title: string;
    icon: string;
    children: React.ReactNode;
    defaultOpen?: boolean;
}) {
    const [open, setOpen] = useState(defaultOpen);

    return (
        <div style={CARD} onClick={() => setOpen(!open)}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontSize: 18 }}>{icon}</span>
                    <span style={TITLE}>{title}</span>
                </div>
                <span style={{ color: "#484f58", fontSize: 18, transform: open ? "rotate(90deg)" : "none", transition: "transform 0.2s" }}>
                    ›
                </span>
            </div>
            {open && (
                <div onClick={e => e.stopPropagation()} style={{ cursor: "default" }}>
                    {children}
                </div>
            )}
        </div>
    );
}

// ─── Help Page ──────────────────────────────────────────

export function HelpPage() {
    return (
        <div style={{ maxWidth: 800, margin: "0 auto", padding: "40px 24px" }}>
            <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 700, marginBottom: 8 }}>
                Help & Documentation
            </h1>
            <p style={{ color: "#484f58", fontSize: 14, marginBottom: 32 }}>
                Everything you need to operate your Orbis agent
            </p>

            {/* ── Quick Start ──────────────────────────────── */}
            <Section title="Quick Start" icon="⚡" defaultOpen={true}>
                <div style={TEXT}>
                    <p style={{ marginTop: 8 }}>Start all services (core API, web UI, voice):</p>
                    <code style={CODE}>npm run dev</code>

                    <p>Open in your browser:</p>
                    <code style={CODE}>http://localhost:3002</code>

                    <p>Stop everything:</p>
                    <code style={CODE}>Ctrl+C</code>

                    <div style={H3}>After restarting your computer</div>
                    <code style={CODE}>{`cd my-agent\ndocker compose up -d db    # start database\nnpm run dev                # start Orbis`}</code>

                    <p>The database runs in Docker and persists your data between restarts. Your conversations, settings, and account are stored safely in PostgreSQL.</p>
                </div>
            </Section>

            {/* ── Using the Agent ──────────────────────────── */}
            <Section title="Using the Agent" icon="●">
                <div style={TEXT}>
                    <div style={H3}>Chat</div>
                    <p>Type your message in the input field and press Enter. The agent responds using the LLM provider you configured during setup. Conversations are saved as sessions — click "New Chat" to start a fresh session.</p>

                    <div style={H3}>Voice</div>
                    <ul style={UL}>
                        <li>Click the <strong>microphone icon</strong> to start listening</li>
                        <li>Speak naturally — the agent transcribes using Whisper</li>
                        <li>Click again to stop — the agent responds with text-to-speech</li>
                        <li>Configure voice speed and pitch in <strong>Settings &gt; Voice</strong></li>
                    </ul>

                    <div style={H3}>Vision</div>
                    <ul style={UL}>
                        <li>Click the <strong>camera icon</strong> to share your webcam</li>
                        <li>The agent periodically captures frames and can describe what it sees</li>
                        <li>Configure capture interval and quality in <strong>Settings &gt; Vision</strong></li>
                    </ul>

                    <div style={H3}>Knowledge Base</div>
                    <ul style={UL}>
                        <li>Click <strong>Knowledge</strong> in the left panel (inside Agent view)</li>
                        <li>Upload PDF, TXT, or other documents</li>
                        <li>The agent can reference these documents when answering questions</li>
                        <li>Documents are vectorized for semantic search</li>
                    </ul>

                    <div style={H3}>Tool Approval</div>
                    <p>Some tools require your approval before execution (file operations, emails, etc.). When the agent requests approval, a dialog appears — review the action and click <strong>Approve</strong> or <strong>Deny</strong>.</p>
                </div>
            </Section>

            {/* ── Dashboard & CRM ──────────────────────────── */}
            <Section title="Dashboard & CRM" icon="■">
                <div style={TEXT}>
                    <div style={H3}>Dashboard</div>
                    <p>Overview of your CRM data: total contacts, active deals, recent activity, and key metrics.</p>

                    <div style={H3}>Contacts</div>
                    <p>Search, view, and manage your contacts. Each contact has name, email, phone, company, and notes. The agent can create contacts through conversation — just say "add a contact for John Doe".</p>

                    <div style={H3}>Calendar</div>
                    <p>View upcoming appointments and events. The agent can schedule meetings — say "schedule a call with Maria tomorrow at 3pm".</p>

                    <div style={H3}>Invoices</div>
                    <p>Create, view, and track invoices. Includes status tracking (draft, sent, paid, overdue).</p>

                    <div style={H3}>Deals</div>
                    <p>Sales pipeline with stages. Track deals from prospect to close. The agent can update deal status through conversation.</p>
                </div>
            </Section>

            {/* ── Channels ─────────────────────────────────── */}
            <Section title="Integration Channels" icon="↔">
                <div style={TEXT}>
                    <p style={{ marginTop: 8 }}>Connect your agent to messaging platforms. Configure tokens in <strong>Settings &gt; Integrations</strong>.</p>

                    <div style={H3}>WhatsApp</div>
                    <p>Uses Baileys (no API key needed). On first run, scan the QR code displayed in the terminal. Start:</p>
                    <code style={CODE}>npm run whatsapp</code>

                    <div style={H3}>Discord</div>
                    <ul style={UL}>
                        <li>Create a bot at <span style={INLINE_CODE}>discord.com/developers/applications</span></li>
                        <li>Copy the bot token to Settings &gt; Integrations</li>
                        <li>Invite the bot to your server using the OAuth2 URL</li>
                    </ul>
                    <code style={CODE}>npm run discord</code>

                    <div style={H3}>Slack</div>
                    <ul style={UL}>
                        <li>Create an app at <span style={INLINE_CODE}>api.slack.com/apps</span></li>
                        <li>Enable Socket Mode and copy the tokens</li>
                        <li>Install the app to your workspace</li>
                    </ul>
                    <code style={CODE}>npm run slack</code>

                    <div style={H3}>Telegram</div>
                    <ul style={UL}>
                        <li>Talk to <span style={INLINE_CODE}>@BotFather</span> on Telegram</li>
                        <li>Create a new bot with <span style={INLINE_CODE}>/newbot</span></li>
                        <li>Copy the token to Settings &gt; Integrations</li>
                    </ul>
                    <code style={CODE}>npm run telegram</code>
                </div>
            </Section>

            {/* ── Troubleshooting ──────────────────────────── */}
            <Section title="Troubleshooting & Emergencies" icon="⚠">
                <div style={TEXT}>

                    <div style={H3}>Server won't start</div>
                    <ol style={{ ...UL, listStyleType: "decimal" }}>
                        <li>Check if Docker is running: <span style={INLINE_CODE}>docker ps</span></li>
                        <li>Start the database: <span style={INLINE_CODE}>docker compose up -d db</span></li>
                        <li>Check your <span style={INLINE_CODE}>.env</span> file exists and has valid values</li>
                        <li>Run diagnostics: <span style={INLINE_CODE}>npm run doctor</span></li>
                    </ol>

                    <div style={H3}>Forgot password</div>
                    <p>Reset directly in the database (no server needed):</p>
                    <code style={CODE}>{`npx tsx scripts/create-admin.ts your@email.com "NewStr0ng!Pass"`}</code>
                    <p>This updates the password and sets the account to admin role.</p>

                    <div style={H3}>Port already in use</div>
                    <p>If port 3000 or 3002 is occupied:</p>
                    <code style={CODE}>{`# Find what's using the port\nlsof -i :3000\n\n# Kill the process\nkill <PID>`}</code>

                    <div style={H3}>Database issues</div>
                    <div style={WARNING}>
                        <strong style={{ color: "#d29922" }}>Warning:</strong>
                        <span style={{ color: "#8b949e" }}> The command below deletes ALL data. Only use as last resort.</span>
                    </div>
                    <code style={CODE}>{`# Reset database completely (DELETES ALL DATA)\ndocker compose down -v\ndocker compose up -d db\n\n# Then re-run setup\nnpm run onboard`}</code>

                    <div style={H3}>npm install fails</div>
                    <code style={CODE}>{`rm -rf node_modules package-lock.json\nnpm install`}</code>

                    <div style={H3}>Re-configure everything</div>
                    <code style={CODE}>{`# Interactive wizard (creates account + configures agent)\nnpm run onboard\n\n# Full setup (including infrastructure)\nbash setup.sh`}</code>
                </div>
            </Section>

            {/* ── CLI Commands ─────────────────────────────── */}
            <Section title="CLI Commands Reference" icon="$">
                <div style={TEXT}>
                    <table style={TABLE}>
                        <thead>
                            <tr>
                                <th style={TH}>Command</th>
                                <th style={TH}>Description</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run dev</td><td style={TD}>Start all services (core + web + voice)</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run core</td><td style={TD}>Start core API server only (port 3000)</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run web</td><td style={TD}>Start web UI only (port 3002)</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run voice</td><td style={TD}>Start voice server only (port 3001)</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run discord</td><td style={TD}>Start Discord bot</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run slack</td><td style={TD}>Start Slack bot</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run whatsapp</td><td style={TD}>Start WhatsApp bot (QR pairing)</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run telegram</td><td style={TD}>Start Telegram bot</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run doctor</td><td style={TD}>Run diagnostics</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>npm run onboard</td><td style={TD}>Re-run account setup wizard</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>bash setup.sh</td><td style={TD}>Full setup wizard (infra + account)</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>docker compose up -d db</td><td style={TD}>Start PostgreSQL</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>docker compose logs -f core</td><td style={TD}>View core server logs</td></tr>
                            <tr><td style={{ ...TD, fontFamily: "monospace", color: "#79c0ff" }}>docker compose down</td><td style={TD}>Stop all Docker services</td></tr>
                        </tbody>
                    </table>
                </div>
            </Section>

            {/* ── Architecture ─────────────────────────────── */}
            <Section title="Architecture" icon="◈">
                <div style={TEXT}>
                    <code style={{ ...CODE, fontSize: 12, lineHeight: 1.6 }}>{`┌──────────────┐     ┌──────────────────┐     ┌──────────────┐
│  Web UI      │────▶│  Core API        │────▶│  PostgreSQL  │
│  :3002       │     │  :3000           │     │  :5432       │
└──────────────┘     │                  │     └──────────────┘
                     │  - LLM Provider  │
┌──────────────┐     │  - Plugins       │
│  Voice       │────▶│  - Auth          │
│  :3001       │     │  - Memory        │
└──────────────┘     │  - Cognition     │
                     └──────────────────┘
┌──────────────┐            ▲
│  Channels    │────────────┘
│  Discord     │
│  Slack       │
│  WhatsApp    │
│  Telegram    │
└──────────────┘`}</code>

                    <div style={H3}>Components</div>
                    <ul style={UL}>
                        <li><strong>Core API</strong> — The brain. Handles LLM calls, memory, tools, authentication, and all business logic.</li>
                        <li><strong>Web UI</strong> — This dashboard. React app served on port 3002.</li>
                        <li><strong>Voice Server</strong> — WebSocket server for real-time audio (STT with Whisper, TTS with Kokoro).</li>
                        <li><strong>PostgreSQL</strong> — Stores users, conversations, contacts, embeddings (pgvector), and all persistent data.</li>
                        <li><strong>Channels</strong> — Optional bots that connect to messaging platforms and relay messages to the Core API.</li>
                        <li><strong>Plugins</strong> — Extend the agent's capabilities (email, web search, browser, file manager, calendar).</li>
                        <li><strong>Cognition</strong> — Optional cognitive layers: chain-of-thought, reflection, self-evaluation, knowledge graph, planning.</li>
                    </ul>

                    <div style={H3}>Data Flow</div>
                    <p>User sends message → Core API processes with LLM → Agent may use tools → Response stored in DB → Sent back to user. All channels (web, voice, Discord, etc.) communicate through the same Core API.</p>
                </div>
            </Section>

            {/* Footer */}
            <div style={{ textAlign: "center", padding: "32px 0", color: "#484f58", fontSize: 12 }}>
                Orbis — The AI agent that listens, speaks, and acts
            </div>
        </div>
    );
}
