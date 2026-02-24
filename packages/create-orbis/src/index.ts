#!/usr/bin/env node

/**
 * create-orbis — Interactive CLI to bootstrap a new Orbis AI agent.
 *
 * Usage: npx create-orbis [project-name]
 *
 * Complete onboarding:
 * 1. Checks prerequisites (git, node >= 20, docker)
 * 2. Guided wizard: provider, channels, plugins, cognition, admin, agent
 * 3. Clones the Orbis monorepo from GitHub
 * 4. Writes .env with all configuration
 * 5. Installs npm dependencies
 * 6. Starts PostgreSQL via Docker and runs migrations
 * 7. Creates admin user and configures agent via API
 * 8. Ready to use
 */

import inquirer from "inquirer";
import chalk from "chalk";
import ora from "ora";
import { resolve, join } from "path";
import { writeFileSync, existsSync, mkdirSync, rmSync } from "fs";
import { execSync, spawn, type ChildProcess } from "child_process";
import { randomBytes } from "crypto";
import { generateEnv } from "./generators/env.js";
import type { OrbisConfig } from "./types.js";

const REPO_URL = "https://github.com/orbis-agent/orbis.git";

const ORBIS_BANNER = `
${chalk.cyan("╔═══════════════════════════════════════════════════╗")}
${chalk.cyan("║")}                                                   ${chalk.cyan("║")}
${chalk.cyan("║")}   ${chalk.bold.white("Orbis")} ${chalk.gray("— AI Agent Platform")}                     ${chalk.cyan("║")}
${chalk.cyan("║")}   ${chalk.gray("The agent that listens, speaks, acts")}           ${chalk.cyan("║")}
${chalk.cyan("║")}                                                   ${chalk.cyan("║")}
${chalk.cyan("╚═══════════════════════════════════════════════════╝")}
`;

// ─── Password Validation ────────────────────────────────

function validatePassword(password: string): true | string {
    if (password.length < 8) return "Password must be at least 8 characters";
    if (password.length > 128) return "Password must be 128 characters or fewer";
    if (!/[a-z]/.test(password)) return "Must contain a lowercase letter";
    if (!/[A-Z]/.test(password)) return "Must contain an uppercase letter";
    if (!/[0-9]/.test(password)) return "Must contain a number";
    if (!/[^a-zA-Z0-9]/.test(password)) return "Must contain a special character (!@#$%...)";
    return true;
}

// ─── Prerequisites ──────────────────────────────────────

interface Prerequisites {
    git: boolean;
    gitVersion: string;
    node: boolean;
    nodeVersion: string;
    docker: boolean;
    dockerVersion: string;
    compose: boolean;
}

function checkPrerequisites(): Prerequisites {
    const result: Prerequisites = {
        git: false, gitVersion: "",
        node: false, nodeVersion: "",
        docker: false, dockerVersion: "",
        compose: false,
    };

    try {
        result.gitVersion = execSync("git --version", { stdio: "pipe" })
            .toString().trim().replace("git version ", "");
        result.git = true;
    } catch { /* not installed */ }

    try {
        result.nodeVersion = execSync("node -v", { stdio: "pipe" }).toString().trim();
        const major = parseInt(result.nodeVersion.replace("v", "").split(".")[0]);
        result.node = major >= 20;
    } catch { /* not installed */ }

    try {
        result.dockerVersion = execSync("docker --version", { stdio: "pipe" })
            .toString().trim().replace(/Docker version\s+/, "").split(",")[0];
        result.docker = true;
    } catch { /* not installed */ }

    try {
        execSync("docker compose version", { stdio: "pipe" });
        result.compose = true;
    } catch { /* not installed */ }

    return result;
}

// ─── API Helpers ────────────────────────────────────────

async function apiCall(
    port: number,
    method: string,
    path: string,
    body?: unknown,
    token?: string,
): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch(`http://localhost:${port}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });

    const data = await res.json() as Record<string, unknown>;
    if (!res.ok) throw new Error((data.error as string) || `HTTP ${res.status}`);
    return data;
}

async function waitForApi(port: number, maxAttempts = 45): Promise<boolean> {
    for (let i = 0; i < maxAttempts; i++) {
        try {
            const res = await fetch(`http://localhost:${port}/health`);
            if (res.ok) return true;
        } catch { /* server not ready yet */ }
        await new Promise(r => setTimeout(r, 2000));
    }
    return false;
}

function sleep(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
}

// ─── Main Wizard ────────────────────────────────────────

async function main(): Promise<void> {
    console.log(ORBIS_BANNER);
    console.log(chalk.gray("  Setup wizard — follow the steps to configure your agent\n"));

    // ═════════════════════════════════════════════════════
    // PREREQUISITES
    // ═════════════════════════════════════════════════════

    console.log(chalk.cyan.bold("  Checking prerequisites...\n"));

    const prereqs = checkPrerequisites();

    if (prereqs.git) {
        console.log(chalk.green("  ✓") + ` Git ${chalk.gray(prereqs.gitVersion)}`);
    } else {
        console.log(chalk.red("  ✗") + " Git — " + chalk.red("required"));
        console.log(chalk.gray("    Install: https://git-scm.com/downloads"));
        process.exit(1);
    }

    if (prereqs.node) {
        console.log(chalk.green("  ✓") + ` Node.js ${chalk.gray(prereqs.nodeVersion)}`);
    } else {
        console.log(chalk.red("  ✗") + " Node.js >= 20 — " + chalk.red("required"));
        console.log(chalk.gray("    Install: https://nodejs.org/"));
        process.exit(1);
    }

    if (prereqs.docker) {
        console.log(chalk.green("  ✓") + ` Docker ${chalk.gray(prereqs.dockerVersion)}`);
    } else {
        console.log(chalk.yellow("  !") + " Docker — " + chalk.yellow("needed for database"));
        console.log(chalk.gray("    Install: https://docker.com/get-started"));
    }

    if (prereqs.compose) {
        console.log(chalk.green("  ✓") + " Docker Compose");
    } else if (prereqs.docker) {
        console.log(chalk.yellow("  !") + " Docker Compose — " + chalk.yellow("needed for database"));
    }

    console.log("");

    // ═════════════════════════════════════════════════════
    // STEP 0: PROJECT NAME
    // ═════════════════════════════════════════════════════

    let projectName = process.argv[2];

    if (!projectName) {
        const { name } = await inquirer.prompt([{
            type: "input",
            name: "name",
            message: chalk.bold("Project directory name:"),
            default: "my-orbis-agent",
            validate: (v: string) => {
                if (!/^[a-z0-9-_]+$/.test(v)) return "Use lowercase letters, numbers, hyphens, underscores only";
                if (existsSync(resolve(process.cwd(), v))) return `Directory "${v}" already exists`;
                return true;
            },
        }]);
        projectName = name;
    } else {
        const dir = resolve(process.cwd(), projectName);
        if (existsSync(dir)) {
            console.error(chalk.red(`  Error: directory "${projectName}" already exists`));
            process.exit(1);
        }
    }

    // ═════════════════════════════════════════════════════
    // STEP 1/7: DEPLOYMENT MODE
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.cyan.bold("  Step 1/7 — Where are you deploying?"));
    console.log("");

    const { deployment } = await inquirer.prompt([{
        type: "list",
        name: "deployment",
        message: "Deployment mode:",
        choices: [
            {
                name: `${chalk.green("Local (my PC)")} ${chalk.gray("— data stays on your machine, accessible only from localhost")}`,
                value: "local",
            },
            {
                name: `${chalk.yellow("VPS / Server")} ${chalk.gray("— remote server with domain, requires reverse proxy")}`,
                value: "vps",
            },
        ],
    }]);

    let domain: string | undefined;
    if (deployment === "vps") {
        const { domainInput } = await inquirer.prompt([{
            type: "input",
            name: "domainInput",
            message: "Your domain (optional, for CORS/HTTPS):",
            default: "",
        }]);
        if (domainInput) domain = domainInput;

        console.log("");
        console.log(chalk.yellow("  Important: Use a reverse proxy (Caddy recommended) in front of Orbis."));
        console.log(chalk.yellow("  Orbis will bind to 127.0.0.1 — only the proxy should face the internet."));
        console.log("");
    }

    // ═════════════════════════════════════════════════════
    // STEP 2/7: LLM PROVIDER
    // ═════════════════════════════════════════════════════

    console.log(chalk.cyan.bold("  Step 2/7 — LLM Provider"));
    console.log("");

    const { provider } = await inquirer.prompt([{
        type: "list",
        name: "provider",
        message: "Which AI model provider?",
        choices: [
            { name: `Anthropic (Claude) ${chalk.gray("— recommended for agent reasoning")}`, value: "anthropic" },
            { name: `OpenAI (GPT-4) ${chalk.gray("— also used for embeddings")}`, value: "openai" },
            { name: `Ollama ${chalk.green("FREE")} ${chalk.gray("— runs locally, no API key needed")}`, value: "ollama" },
            { name: `Groq ${chalk.gray("— ultra-fast inference")}`, value: "groq" },
        ],
    }]);

    const apiKeyPrompts: Record<string, string> = {
        anthropic: "Anthropic API key (sk-ant-...):",
        openai: "OpenAI API key (sk-...):",
        groq: "Groq API key (gsk_...):",
    };

    let apiKey = "";
    if (provider !== "ollama") {
        const { key } = await inquirer.prompt([{
            type: "password",
            name: "key",
            message: apiKeyPrompts[provider] || "API key:",
            mask: "*",
            validate: (v: string) => v.length > 5 || "API key is required for this provider",
        }]);
        apiKey = key;
    }

    // ═════════════════════════════════════════════════════
    // STEP 3/7: CHANNELS & PLUGINS
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.cyan.bold("  Step 3/7 — Channels & Features"));
    console.log("");

    const features = await inquirer.prompt([
        {
            type: "checkbox",
            name: "channels",
            message: "Channels to enable:",
            choices: [
                { name: `Web UI ${chalk.gray("— browser-based chat interface")}`, value: "web", checked: true },
                { name: `Voice ${chalk.gray("— talk to your agent via microphone")}`, value: "voice" },
                { name: `WhatsApp ${chalk.green("(no API key)")} ${chalk.gray("— QR pairing via Baileys")}`, value: "whatsapp" },
                { name: `Discord ${chalk.gray("— bot for DMs, mentions, slash commands")}`, value: "discord" },
                { name: `Slack ${chalk.gray("— bot for DMs, mentions, Socket Mode")}`, value: "slack" },
                { name: `Telegram Bot ${chalk.gray("— requires bot token")}`, value: "telegram" },
                { name: `API Only ${chalk.gray("— REST API for integrations")}`, value: "api", checked: true },
            ],
        },
        {
            type: "checkbox",
            name: "plugins",
            message: "Plugins to enable:",
            choices: [
                { name: `Web Search ${chalk.gray("(Google)")}`, value: "search" },
                { name: `Web Browser ${chalk.gray("(Puppeteer)")}`, value: "browser" },
                { name: `Email ${chalk.gray("(SMTP)")}`, value: "email" },
                { name: `File Manager`, value: "files" },
                { name: `Calendar ${chalk.gray("(Google)")}`, value: "calendar" },
                { name: `CRM ${chalk.gray("(contacts, invoices, deals)")}`, value: "crm" },
            ],
        },
    ]);

    // ── Channel token prompts ────────────────────────────

    let discordToken = "";
    let discordClientId = "";
    let slackBotToken = "";
    let slackAppToken = "";
    let telegramToken = "";

    if (features.channels.includes("discord")) {
        console.log("");
        console.log(chalk.cyan("  Discord Setup"));
        console.log(chalk.gray(`  Create a bot at: ${chalk.underline("https://discord.com/developers/applications")}`));
        console.log(chalk.gray("  Bot > Reset Token > copy the token\n"));

        const discord = await inquirer.prompt([
            {
                type: "password",
                name: "token",
                message: "Discord Bot Token:",
                mask: "*",
                validate: (v: string) => v.length > 10 || "Token is required (or press Ctrl+C to skip)",
            },
            {
                type: "input",
                name: "clientId",
                message: `Client ID ${chalk.gray("(optional, for slash commands)")}:`,
                default: "",
            },
        ]);
        discordToken = discord.token;
        discordClientId = discord.clientId;
    }

    if (features.channels.includes("slack")) {
        console.log("");
        console.log(chalk.cyan("  Slack Setup"));
        console.log(chalk.gray(`  Create an app at: ${chalk.underline("https://api.slack.com/apps")}`));
        console.log(chalk.gray("  Install to workspace > copy Bot User OAuth Token\n"));

        const slack = await inquirer.prompt([
            {
                type: "password",
                name: "botToken",
                message: "Slack Bot Token (xoxb-...):",
                mask: "*",
                validate: (v: string) => v.length > 10 || "Token is required",
            },
            {
                type: "password",
                name: "appToken",
                message: `App-Level Token ${chalk.gray("(xapp-..., for Socket Mode)")}:`,
                mask: "*",
                default: "",
            },
        ]);
        slackBotToken = slack.botToken;
        slackAppToken = slack.appToken;
    }

    if (features.channels.includes("telegram")) {
        console.log("");
        console.log(chalk.cyan("  Telegram Setup"));
        console.log(chalk.gray(`  Talk to ${chalk.underline("@BotFather")} on Telegram > /newbot > copy token\n`));

        const tg = await inquirer.prompt([{
            type: "password",
            name: "token",
            message: "Telegram Bot Token:",
            mask: "*",
            validate: (v: string) => v.length > 10 || "Token is required",
        }]);
        telegramToken = tg.token;
    }

    if (features.channels.includes("whatsapp")) {
        console.log("");
        console.log(chalk.green("  WhatsApp: No token needed! Just scan the QR code when you start the bot."));
    }

    // ═════════════════════════════════════════════════════
    // STEP 4/7: COGNITIVE LAYERS
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.cyan.bold("  Step 4/7 — Cognitive Layers"));
    console.log(chalk.gray("  These make your agent smarter over time\n"));

    const { cognition } = await inquirer.prompt([{
        type: "checkbox",
        name: "cognition",
        message: "Enable cognitive abilities:",
        choices: [
            { name: `Chain-of-thought ${chalk.gray("— agent thinks before acting")}`, value: "thinking", checked: true },
            { name: `Reflection ${chalk.gray("— learns from conversations")}`, value: "reflection", checked: true },
            { name: `Self-evaluation ${chalk.gray("— scores its own performance")}`, value: "evaluation" },
            { name: `Knowledge Graph ${chalk.gray("— entity-relationship memory")}`, value: "knowledgeGraph" },
            { name: `Task Planning ${chalk.gray("— multi-step task decomposition")}`, value: "planning" },
            { name: `Meta-cognition ${chalk.gray("— self-improvement")}`, value: "metacognition" },
            { name: `Proactive Engine ${chalk.gray("— pattern detection")}`, value: "proactive" },
        ],
    }]);

    // ═════════════════════════════════════════════════════
    // STEP 5/7: DATABASE
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.cyan.bold("  Step 5/7 — Database"));
    console.log("");

    const dbAnswers = await inquirer.prompt([
        {
            type: "list",
            name: "database",
            message: "PostgreSQL setup:",
            choices: [
                { name: `Docker ${chalk.green("(automatic)")} ${chalk.gray("— recommended, zero config")}`, value: "docker" },
                { name: `External PostgreSQL ${chalk.gray("— I have my own server")}`, value: "external" },
            ],
        },
        {
            type: "input",
            name: "databaseUrl",
            message: "PostgreSQL connection URL:",
            when: (a: Record<string, unknown>) => a.database === "external",
            default: "postgresql://orbis:orbis@localhost:5432/orbis",
        },
    ]);

    if (dbAnswers.database === "docker" && !prereqs.compose) {
        console.log("");
        console.log(chalk.yellow("  Warning: Docker Compose is not installed."));
        console.log(chalk.yellow("  The setup will continue, but you'll need to start PostgreSQL manually."));
        console.log(chalk.gray("  Install Docker: https://docker.com/get-started"));
    }

    // ═════════════════════════════════════════════════════
    // STEP 6/7: ADMIN ACCOUNT
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.cyan.bold("  Step 6/7 — Admin Account"));
    console.log(chalk.gray("  This is your login to access Orbis\n"));

    const admin = await inquirer.prompt([
        {
            type: "input",
            name: "email",
            message: "Admin email:",
            validate: (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || "Enter a valid email address",
        },
        {
            type: "password",
            name: "password",
            message: "Admin password:",
            mask: "*",
            validate: validatePassword,
        },
        {
            type: "password",
            name: "confirmPassword",
            message: "Confirm password:",
            mask: "*",
            validate: (v: string, answers: Record<string, unknown>) =>
                v === answers.password || "Passwords do not match",
        },
    ]);

    // ═════════════════════════════════════════════════════
    // STEP 7/7: AGENT PERSONALIZATION
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.cyan.bold("  Step 7/7 — Agent Personalization"));
    console.log(chalk.gray("  Customize how your agent behaves\n"));

    const agentSetup = await inquirer.prompt([
        {
            type: "input",
            name: "agentName",
            message: "Agent name:",
            default: "Orbis",
        },
        {
            type: "list",
            name: "agentTone",
            message: "Communication tone:",
            choices: [
                { name: `Casual ${chalk.gray("— friendly, conversational")}`, value: "casual" },
                { name: `Formal ${chalk.gray("— professional, structured")}`, value: "formal" },
                { name: `Technical ${chalk.gray("— precise, developer-focused")}`, value: "technical" },
            ],
        },
        {
            type: "input",
            name: "agentLang",
            message: `Language ${chalk.gray("(en, es, fr, pt, de...)")}:`,
            default: "en",
        },
        {
            type: "input",
            name: "customInstructions",
            message: `Custom instructions ${chalk.gray("(optional, press Enter to skip)")}:`,
            default: "",
        },
    ]);

    // ═════════════════════════════════════════════════════
    // BUILD CONFIG
    // ═════════════════════════════════════════════════════

    const jwtSecret = randomBytes(48).toString("base64url");

    const config: OrbisConfig = {
        projectName: projectName!,
        deployment,
        provider,
        apiKey,
        channels: features.channels,
        plugins: features.plugins,
        cognition,
        database: dbAnswers.database as "docker" | "external",
        databaseUrl: (dbAnswers.databaseUrl as string) || "postgresql://orbis:orbis@localhost:5432/orbis",
        adminEmail: admin.email,
        adminPassword: admin.password,
        jwtSecret,
        domain,
        discordToken,
        discordClientId,
        slackBotToken,
        slackAppToken,
        telegramToken,
        agentName: agentSetup.agentName,
        agentTone: agentSetup.agentTone,
        agentLang: agentSetup.agentLang,
        customInstructions: agentSetup.customInstructions || undefined,
    };

    // ═════════════════════════════════════════════════════
    // SETUP: Clone → Configure → Install → Start
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.cyan.bold("  Setting up your Orbis agent...\n"));

    const projectDir = resolve(process.cwd(), config.projectName);
    const spinner = ora();
    const port = 3000;
    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

    // Track spawned processes for cleanup on unexpected exit
    let coreProcess: ChildProcess | null = null;

    const cleanup = () => {
        if (coreProcess) {
            try { coreProcess.kill("SIGTERM"); } catch { /* already dead */ }
        }
    };
    process.on("SIGINT", () => { cleanup(); process.exit(1); });
    process.on("SIGTERM", () => { cleanup(); process.exit(1); });

    // ── 1. Clone repository ─────────────────────────────

    spinner.start("Cloning Orbis repository...");
    try {
        execSync(
            `git clone --depth 1 "${REPO_URL}" "${projectDir}"`,
            { stdio: "pipe", timeout: 120000 },
        );
        // Remove .git so user starts fresh (can `git init` later)
        rmSync(join(projectDir, ".git"), { recursive: true, force: true });
        spinner.succeed("Repository cloned");
    } catch (err) {
        spinner.fail("Failed to clone repository");
        console.error(chalk.gray(`  ${(err as Error).message}`));
        console.error(chalk.gray("  Check your internet connection and try again"));
        process.exit(1);
    }

    // ── 2. Write .env ───────────────────────────────────

    spinner.start("Writing configuration...");
    writeFileSync(join(projectDir, ".env"), generateEnv(config));
    spinner.succeed("Configuration written (.env)");

    // ── 3. Create user skills directory + example ───────

    const skillsDir = join(projectDir, "skills");
    if (!existsSync(skillsDir)) mkdirSync(skillsDir, { recursive: true });
    writeFileSync(join(skillsDir, "hello.js"), EXAMPLE_SKILL);

    // ── 4. Generate Caddyfile for VPS deployments ───────

    if (config.deployment === "vps") {
        writeFileSync(join(projectDir, "Caddyfile"), generateCaddyfile(config));
        spinner.info("Caddyfile generated for reverse proxy");
    }

    // ── 5. Install dependencies ─────────────────────────

    spinner.start("Installing dependencies (this may take a few minutes)...");
    try {
        execSync(`${npmCmd} install`, {
            cwd: projectDir,
            stdio: "pipe",
            timeout: 600000,
        });
        spinner.succeed("Dependencies installed");
    } catch {
        spinner.warn("npm install had issues — run it again manually with: npm install");
    }

    // ── 6. Start PostgreSQL ─────────────────────────────

    let dbReady = false;

    if (config.database === "docker" && prereqs.compose) {
        spinner.start("Starting PostgreSQL via Docker...");
        try {
            execSync("docker compose up -d db", {
                cwd: projectDir,
                stdio: "pipe",
                timeout: 60000,
            });

            // Wait for healthy (up to 30 seconds)
            for (let i = 0; i < 30; i++) {
                try {
                    execSync(
                        "docker compose exec -T db pg_isready -U orbis",
                        { cwd: projectDir, stdio: "pipe" },
                    );
                    dbReady = true;
                    break;
                } catch {
                    await sleep(1000);
                }
            }

            if (dbReady) {
                spinner.succeed("PostgreSQL running");
            } else {
                spinner.warn("PostgreSQL started but may need more time to initialize");
            }
        } catch {
            spinner.warn("Could not start PostgreSQL — run manually: docker compose up -d db");
        }
    } else if (config.database === "external") {
        dbReady = true;
    }

    // ── 7. Register admin & configure agent via API ─────

    let adminConfigured = false;

    if (dbReady) {
        spinner.start("Configuring admin account and agent...");

        // Start core server temporarily
        coreProcess = spawn(npmCmd, ["run", "core"], {
            cwd: projectDir,
            stdio: "pipe",
            env: { ...process.env, PORT: String(port) },
        });

        try {
            const apiReady = await waitForApi(port, 45);

            if (apiReady) {
                // Register admin (first user = admin automatically)
                await apiCall(port, "POST", "/api/auth/register", {
                    email: config.adminEmail,
                    password: config.adminPassword,
                    name: config.adminEmail.split("@")[0],
                });

                // Login to get token
                const loginResult = await apiCall(port, "POST", "/api/auth/login", {
                    email: config.adminEmail,
                    password: config.adminPassword,
                });
                const tokens = loginResult.tokens as Record<string, string>;
                const token = tokens.accessToken;

                // Set agent preferences
                const prefs: Record<string, string> = {
                    agentName: config.agentName,
                    tone: config.agentTone,
                    language: config.agentLang,
                };
                if (config.customInstructions) {
                    prefs.customInstructions = config.customInstructions;
                }
                await apiCall(port, "PUT", "/api/preferences/prompt", prefs, token);

                adminConfigured = true;
                spinner.succeed(`Admin account created (${config.adminEmail})`);
            } else {
                spinner.warn("Server did not start in time — configure manually: npm run onboard");
            }
        } catch (err) {
            spinner.warn(`Auto-configuration: ${(err as Error).message}`);
        }

        // Stop core server
        if (coreProcess) {
            coreProcess.kill("SIGTERM");
            await sleep(2000);
            try { coreProcess.kill("SIGKILL"); } catch { /* already exited */ }
            coreProcess = null;
        }
    }

    // ═════════════════════════════════════════════════════
    // SUCCESS OUTPUT
    // ═════════════════════════════════════════════════════

    console.log("");
    console.log(chalk.green.bold("  Orbis is ready!"));
    console.log("");

    const hr = chalk.gray("─".repeat(55));
    console.log(hr);
    console.log("");
    console.log(`  ${chalk.bold("Quick Start:")}`);
    console.log("");
    console.log(`  ${chalk.cyan("cd")} ${config.projectName}`);
    if (!dbReady && config.database === "docker") {
        console.log(`  ${chalk.cyan("docker compose up -d db")}  ${chalk.gray("# start database")}`);
    }
    console.log(`  ${chalk.cyan("npm run dev")}              ${chalk.gray("# start all services")}`);
    console.log("");

    if (config.channels.includes("web")) {
        console.log(`  ${chalk.bold("Open in browser:")} ${chalk.underline.cyan("http://localhost:3002")}`);
    }
    console.log(`  ${chalk.bold("API endpoint:")}    ${chalk.underline.cyan("http://localhost:3000")}`);

    // Channel-specific instructions
    const channelNotes: string[] = [];
    if (config.channels.includes("whatsapp")) channelNotes.push("WhatsApp: scan QR on first run");
    if (config.channels.includes("discord")) channelNotes.push("Discord: invite bot to your server");
    if (config.channels.includes("slack")) channelNotes.push("Slack: install app to workspace");
    if (channelNotes.length > 0) {
        console.log("");
        console.log(`  ${chalk.bold("Channels:")}`);
        for (const note of channelNotes) {
            console.log(`  ${chalk.gray("-")} ${note}`);
        }
        console.log(`  ${chalk.gray("Configure tokens in Settings > Integraciones after login")}`);
    }
    console.log("");

    console.log(`  ${chalk.bold("Login:")}`);
    console.log(`  ${chalk.gray("Email:")}    ${config.adminEmail}`);
    console.log(`  ${chalk.gray("Password:")} ${chalk.gray("(the one you just set)")}`);
    if (adminConfigured) {
        console.log(`  ${chalk.gray("Role:")}     ${chalk.green("admin")}`);
    }
    console.log("");
    console.log(hr);
    console.log("");

    // Security summary
    console.log(`  ${chalk.bold("Security:")}`);
    console.log(`  ${chalk.green("+")} Server binds to ${chalk.bold("127.0.0.1")} only (not exposed to network)`);
    console.log(`  ${chalk.green("+")} JWT secret auto-generated (48 bytes, base64url)`);
    console.log(`  ${chalk.green("+")} Email encryption key auto-generated`);
    console.log(`  ${chalk.green("+")} PII redaction enabled by default`);
    console.log(`  ${chalk.green("+")} Prompt injection detection active`);
    console.log(`  ${chalk.green("+")} Brute force protection on login`);
    console.log(`  ${chalk.green("+")} HTTP security headers (CSP, HSTS, X-Frame-Options)`);
    if (config.deployment === "vps") {
        console.log("");
        console.log(chalk.yellow(`  VPS: Use Caddy or nginx as reverse proxy for HTTPS`));
        console.log(chalk.yellow(`  Caddyfile generated in project root`));
        if (config.domain) {
            console.log(chalk.yellow(`  CORS configured for: https://${config.domain}`));
        }
    }
    console.log("");

    // Manual fallback instructions (if auto-config failed)
    if (!adminConfigured) {
        console.log(hr);
        console.log("");
        console.log(`  ${chalk.yellow.bold("Manual setup needed:")}`);
        console.log(`  ${chalk.gray("The admin account could not be auto-configured.")}`);
        console.log(`  ${chalk.gray("After starting the server, run:")}`);
        console.log("");
        console.log(`  ${chalk.cyan("npm run onboard")}   ${chalk.gray("# interactive account setup")}`);
        console.log(`  ${chalk.gray("  — or —")}`);
        console.log(`  ${chalk.cyan("bash setup.sh")}     ${chalk.gray("# full setup wizard")}`);
        console.log(`  ${chalk.gray("  — or —")}`);
        console.log(`  ${chalk.cyan("npx tsx scripts/create-admin.ts")} ${chalk.gray("<email> <password>")}`);
        console.log("");
    }

    // Useful commands
    console.log(`  ${chalk.bold("Useful commands:")}`);
    console.log(`  ${chalk.cyan("npm run dev")}        ${chalk.gray("# start all services (core + web + voice)")}`);
    console.log(`  ${chalk.cyan("npm run core")}       ${chalk.gray("# start core server only")}`);
    console.log(`  ${chalk.cyan("npm run web")}        ${chalk.gray("# start web UI only")}`);
    console.log(`  ${chalk.cyan("npm run doctor")}     ${chalk.gray("# run diagnostics")}`);
    console.log(`  ${chalk.cyan("npm run onboard")}    ${chalk.gray("# re-run account setup")}`);
    console.log("");

    console.log(`  ${chalk.gray("Config:")}  ${join(projectDir, ".env")}`);
    console.log(`  ${chalk.gray("Skills:")}  ${join(projectDir, "skills/")}`);
    console.log(`  ${chalk.gray("Docs:")}    https://github.com/orbis-agent/orbis`);
    console.log("");
    console.log(`${chalk.green.bold("  Welcome to Orbis!")}`);
    console.log("");
}

// ─── Caddyfile Generator ────────────────────────────────

function generateCaddyfile(config: OrbisConfig): string {
    return `# Caddyfile — reverse proxy for Orbis
# Place this at /etc/caddy/Caddyfile and run: sudo systemctl reload caddy
#
# Caddy automatically provisions HTTPS certificates via Let's Encrypt.

${config.domain || "your-domain.com"} {
    # API + WebSocket
    reverse_proxy /api/* localhost:3000
    reverse_proxy /ws localhost:3000
    reverse_proxy /health localhost:3000

    # Voice WebSocket
    reverse_proxy /voice/* localhost:3001

    # Web UI (everything else)
    reverse_proxy localhost:3002
}
`;
}

// ─── Example Skill ──────────────────────────────────────

const EXAMPLE_SKILL = `/**
 * Example Orbis skill — Hello World
 *
 * Skills are JavaScript files that export a tool definition.
 * They're auto-loaded from the skills/ directory.
 */

export default {
    name: "hello_world",
    description: "A simple greeting skill that demonstrates the skill format",
    parameters: {
        type: "object",
        properties: {
            name: {
                type: "string",
                description: "Name of the person to greet",
            },
        },
        required: ["name"],
    },
    async execute({ name }) {
        return { message: \`Hello, \${name}! Welcome to Orbis.\` };
    },
};
`;

main().catch((err) => {
    console.error(chalk.red("Fatal error:"), err.message);
    process.exit(1);
});
