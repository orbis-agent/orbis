#!/usr/bin/env node

/**
 * create-orbis — Interactive CLI to scaffold a new Orbis AI agent project.
 *
 * Usage: npx create-orbis [project-name]
 *
 * Guided onboarding wizard that:
 * 1. Asks where you're deploying (local PC vs VPS)
 * 2. Configures LLM provider + API key
 * 3. Selects channels, plugins, cognitive layers
 * 4. Creates admin account with strong password
 * 5. Generates JWT_SECRET automatically
 * 6. Sets HOST=127.0.0.1 (never exposes ports to network)
 * 7. Scaffolds project with all configs + security defaults
 */

import inquirer from "inquirer";
import chalk from "chalk";
import ora from "ora";
import { resolve, join } from "path";
import { mkdirSync, writeFileSync, existsSync, chmodSync } from "fs";
import { execSync } from "child_process";
import { randomBytes } from "crypto";
import { generateEnv } from "./generators/env.js";
import { generateDockerCompose } from "./generators/docker-compose.js";
import { generatePackageJson } from "./generators/package-json.js";
import type { OrbisConfig } from "./types.js";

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

// ─── Main Wizard ────────────────────────────────────────

async function main(): Promise<void> {
    console.log(ORBIS_BANNER);
    console.log(chalk.gray("  Setup wizard — follow the steps to configure your agent\n"));

    // ── Step 1: Project name ────────────────────────────

    let projectName = process.argv[2];

    if (!projectName) {
        const { name } = await inquirer.prompt([{
            type: "input",
            name: "name",
            message: chalk.bold("Project name:"),
            default: "my-orbis-agent",
            validate: (v: string) => /^[a-z0-9-_]+$/.test(v) || "Use lowercase letters, numbers, hyphens, underscores only",
        }]);
        projectName = name;
    }

    // ── Step 2: Deployment mode ─────────────────────────

    console.log("");
    console.log(chalk.cyan.bold("  Step 1/6 — Where are you installing?"));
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

    // VPS: ask for domain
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

    // ── Step 3: LLM Provider ────────────────────────────

    console.log(chalk.cyan.bold("  Step 2/6 — LLM Provider"));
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

    // API key prompt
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

    // ── Step 4: Features ────────────────────────────────

    console.log("");
    console.log(chalk.cyan.bold("  Step 3/6 — Channels & Features"));
    console.log("");

    const features = await inquirer.prompt([
        {
            type: "checkbox",
            name: "channels",
            message: "Channels to enable:",
            choices: [
                { name: `Web UI ${chalk.gray("— browser-based chat interface")}`, value: "web", checked: true },
                { name: `Voice ${chalk.gray("— talk to your agent via microphone")}`, value: "voice" },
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

    // ── Step 5: Cognitive layers ─────────────────────────

    console.log("");
    console.log(chalk.cyan.bold("  Step 4/6 — Cognitive Layers"));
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

    // ── Step 6: Database ────────────────────────────────

    console.log("");
    console.log(chalk.cyan.bold("  Step 5/6 — Database"));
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
            when: (a: any) => a.database === "external",
            default: "postgresql://orbis:orbis@localhost:5432/orbis",
        },
    ]);

    // ── Step 7: Admin Account ───────────────────────────

    console.log("");
    console.log(chalk.cyan.bold("  Step 6/6 — Admin Account"));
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
            validate: (v: string, answers: any) => v === answers.password || "Passwords do not match",
        },
    ]);

    // ── Generate JWT Secret ─────────────────────────────

    const jwtSecret = randomBytes(48).toString("base64url");

    // ── Build config ────────────────────────────────────

    const config: OrbisConfig = {
        projectName: projectName!,
        deployment,
        provider,
        apiKey,
        channels: features.channels,
        plugins: features.plugins,
        cognition,
        database: dbAnswers.database,
        databaseUrl: dbAnswers.databaseUrl || "postgresql://orbis:orbis@localhost:5432/orbis",
        adminEmail: admin.email,
        adminPassword: admin.password,
        jwtSecret,
        domain,
    };

    // ── Scaffold ────────────────────────────────────────

    console.log("");
    const spinner = ora("Creating Orbis project...").start();

    try {
        const projectDir = resolve(process.cwd(), config.projectName);
        scaffoldProject(projectDir, config);
        spinner.succeed("Project created!");

        // Install dependencies
        spinner.start("Installing dependencies...");
        try {
            execSync("npm install", { cwd: projectDir, stdio: "pipe", timeout: 120000 });
            spinner.succeed("Dependencies installed!");
        } catch {
            spinner.warn("npm install failed. Run it manually after setup.");
        }

        // Start Docker if selected
        if (config.database === "docker") {
            spinner.start("Starting PostgreSQL via Docker...");
            try {
                execSync("docker compose up -d db", { cwd: projectDir, stdio: "pipe", timeout: 60000 });
                spinner.succeed("PostgreSQL running!");
            } catch {
                spinner.warn("Could not start Docker. Start it manually: docker compose up -d db");
            }
        }

        // ── Print Success ────────────────────────────────

        console.log("");
        console.log(chalk.green.bold("  Orbis is ready!"));
        console.log("");

        const hr = chalk.gray("─".repeat(55));
        console.log(hr);
        console.log("");
        console.log(`  ${chalk.bold("Quick Start:")}`);
        console.log("");
        console.log(`  ${chalk.cyan("cd")} ${config.projectName}`);
        if (config.database === "docker") {
            console.log(`  ${chalk.cyan("docker compose up -d db")}  ${chalk.gray("# start database (if not running)")}`);
        }
        console.log(`  ${chalk.cyan("npm start")}                ${chalk.gray("# launch Orbis")}`);
        console.log("");

        if (config.channels.includes("web")) {
            console.log(`  ${chalk.bold("Open in browser:")} ${chalk.underline.cyan("http://localhost:3002")}`);
        }
        console.log(`  ${chalk.bold("API endpoint:")}    ${chalk.underline.cyan("http://localhost:3000")}`);
        console.log("");

        console.log(`  ${chalk.bold("Login:")}`);
        console.log(`  ${chalk.gray("Email:")}    ${config.adminEmail}`);
        console.log(`  ${chalk.gray("Password:")} ${chalk.gray("(the one you just set)")}`);
        console.log("");
        console.log(hr);
        console.log("");

        // Security summary
        console.log(`  ${chalk.bold("Security:")}`);
        console.log(`  ${chalk.green("+")} Server binds to ${chalk.bold("127.0.0.1")} only (not exposed to network)`);
        console.log(`  ${chalk.green("+")} JWT secret auto-generated (48 bytes, base64url)`);
        console.log(`  ${chalk.green("+")} PII redaction enabled by default`);
        console.log(`  ${chalk.green("+")} Prompt injection detection active`);
        console.log(`  ${chalk.green("+")} Brute force protection on login`);
        console.log(`  ${chalk.green("+")} HTTP security headers (CSP, HSTS, X-Frame-Options)`);
        if (config.deployment === "vps") {
            console.log("");
            console.log(chalk.yellow(`  VPS: Use Caddy or nginx as reverse proxy for HTTPS`));
            if (config.domain) {
                console.log(chalk.yellow(`  CORS configured for: https://${config.domain}`));
            }
        }
        console.log("");

        console.log(`  ${chalk.gray("Config:")}  ${join(projectDir, ".env")}`);
        console.log(`  ${chalk.gray("Skills:")}  ${join(projectDir, "skills/")}`);
        console.log(`  ${chalk.gray("Docs:")}    https://github.com/orbis-ai/orbis`);
        console.log("");

    } catch (err) {
        spinner.fail("Setup failed");
        console.error(chalk.red((err as Error).message));
        process.exit(1);
    }
}

// ─── Scaffold Project ───────────────────────────────────

function scaffoldProject(dir: string, config: OrbisConfig): void {
    // Create directory structure
    const dirs = [
        dir,
        join(dir, "skills"),
        join(dir, "data"),
        join(dir, "logs"),
    ];

    for (const d of dirs) {
        if (!existsSync(d)) mkdirSync(d, { recursive: true });
    }

    // Generate files
    writeFileSync(join(dir, "package.json"), generatePackageJson(config));
    writeFileSync(join(dir, ".env"), generateEnv(config));
    writeFileSync(join(dir, "docker-compose.yml"), generateDockerCompose(config));
    writeFileSync(join(dir, ".gitignore"), GITIGNORE_TEMPLATE);
    writeFileSync(join(dir, "orbis.config.json"), JSON.stringify(generateOrbisConfig(config), null, 2) + "\n");

    // Create start script with auto-open browser
    const hasWeb = config.channels.includes("web");
    const startScript = `#!/usr/bin/env node
/**
 * Orbis Agent — Start Script
 * Generated by create-orbis
 */
import { createServer } from "@orbis/core";
${hasWeb ? `import { exec } from "child_process";
import { platform } from "os";` : ""}

const server = await createServer();

const port = process.env.PORT || 3000;
const webPort = process.env.WEB_PORT || 3002;
const host = process.env.HOST || "127.0.0.1";

console.log("");
console.log("  Orbis agent running!");
console.log(\`  API: http://\${host}:\${port}\`);
${hasWeb ? `console.log(\`  Web: http://\${host}:\${webPort}\`);` : ""}
console.log("");
${hasWeb ? `
// Auto-open browser after short delay
setTimeout(() => {
    const url = \`http://localhost:\${webPort}\`;
    const cmd = platform() === "darwin" ? "open"
              : platform() === "win32" ? "start"
              : "xdg-open";
    exec(\`\${cmd} \${url}\`, () => {});
}, 1500);
` : ""}`;
    writeFileSync(join(dir, "start.js"), startScript);
    chmodSync(join(dir, "start.js"), 0o755);

    // Caddy config for VPS deployments
    if (config.deployment === "vps") {
        const caddyConfig = `# Caddyfile — reverse proxy for Orbis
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
        writeFileSync(join(dir, "Caddyfile"), caddyConfig);
    }

    // Create example skill
    writeFileSync(join(dir, "skills", "hello.js"), EXAMPLE_SKILL);
}

function generateOrbisConfig(config: OrbisConfig): Record<string, unknown> {
    return {
        name: config.projectName,
        version: "0.1.0",
        deployment: config.deployment,
        provider: config.provider,
        channels: config.channels,
        plugins: config.plugins,
        cognition: {
            thinking: config.cognition.includes("thinking"),
            reflection: config.cognition.includes("reflection"),
            evaluation: config.cognition.includes("evaluation"),
            knowledgeGraph: config.cognition.includes("knowledgeGraph"),
            planning: config.cognition.includes("planning"),
            metacognition: config.cognition.includes("metacognition"),
            proactive: config.cognition.includes("proactive"),
        },
        security: {
            host: "127.0.0.1",
            piiRedaction: true,
            promptGuard: "warn",
        },
    };
}

const GITIGNORE_TEMPLATE = `node_modules/
dist/
.env
*.log
data/
logs/
.DS_Store
`;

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
