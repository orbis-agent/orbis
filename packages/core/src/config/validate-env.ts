/**
 * Environment variable validation for Orbis core.
 *
 * Called at server startup to ensure every required variable is present,
 * warn about missing optional ones, and print a clean summary of what
 * features are configured.
 */

// ─── Types ───────────────────────────────────────────────

type Severity = "error" | "warn" | "info";

interface Issue {
    variable: string;
    severity: Severity;
    message: string;
}

const VALID_PROVIDERS = ["anthropic", "openai", "ollama", "groq"] as const;
type LLMProvider = (typeof VALID_PROVIDERS)[number];

const PROVIDER_KEY_MAP: Record<Exclude<LLMProvider, "ollama">, string> = {
    anthropic: "ANTHROPIC_API_KEY",
    openai: "OPENAI_API_KEY",
    groq: "GROQ_API_KEY",
};

// ─── Optional feature flags ──────────────────────────────

interface OptionalFeature {
    name: string;
    envVar: string;
    label: string;
}

const OPTIONAL_FEATURES: OptionalFeature[] = [
    { name: "voice", envVar: "DEEPGRAM_API_KEY", label: "Voice (Deepgram)" },
    { name: "telegram", envVar: "TELEGRAM_BOT_TOKEN", label: "Telegram bot" },
    { name: "email", envVar: "SMTP_HOST", label: "Email (SMTP)" },
    { name: "search", envVar: "TAVILY_API_KEY", label: "Web search (Tavily)" },
    { name: "browser", envVar: "BROWSERLESS_TOKEN", label: "Browser automation" },
    { name: "browserCDP", envVar: "BROWSER_MODE", label: "Browser CDP mode (attach to Chrome)" },
    { name: "thinking", envVar: "COGNITION_THINKING", label: "Chain-of-thought reasoning" },
    { name: "reflection", envVar: "COGNITION_REFLECTION", label: "Reflective memory" },
    { name: "evaluation", envVar: "COGNITION_EVALUATION", label: "Self-evaluation" },
    { name: "knowledgeGraph", envVar: "COGNITION_KNOWLEDGE_GRAPH", label: "Knowledge graph" },
    { name: "planning", envVar: "COGNITION_PLANNING", label: "Autonomous planning" },
    { name: "metacognition", envVar: "COGNITION_METACOGNITION", label: "Meta-cognition" },
    { name: "proactive", envVar: "COGNITION_PROACTIVE", label: "Proactive engine" },
    { name: "autoSkills", envVar: "COGNITION_AUTO_SKILLS", label: "Auto-skill generation" },
    { name: "providerRotation", envVar: "LLM_FALLBACK_PROVIDERS", label: "Provider rotation (fallback chain)" },
    { name: "genome", envVar: "GENOME_ENABLED", label: "Prompt genome (auto-evolving)" },
    { name: "proofs", envVar: "EXECUTION_PROOFS_ENABLED", label: "Execution proofs (audit chain)" },
    { name: "sentinel", envVar: "SENTINEL_ENABLED", label: "Context sentinel (24/7 awareness)" },
    { name: "agentProtocol", envVar: "AGENT_API_KEY", label: "Agent protocol (A2A)" },
    { name: "decisionLedger", envVar: "DECISION_LEDGER_ENABLED", label: "Decision ledger (audit chain)" },
    { name: "adaptiveSecurity", envVar: "ADAPTIVE_SECURITY_ENABLED", label: "Adaptive security (trust-based)" },
];

// ─── Box-drawing helpers ─────────────────────────────────

const BOX = {
    tl: "\u250C", tr: "\u2510", bl: "\u2514", br: "\u2518",
    h: "\u2500", v: "\u2502", lj: "\u251C", rj: "\u2524",
} as const;

function drawRow(cols: string[], widths: number[]): string {
    const cells = cols.map((c, i) => ` ${c.padEnd(widths[i])} `);
    return `${BOX.v}${cells.join(BOX.v)}${BOX.v}`;
}

function drawLine(left: string, mid: string, right: string, widths: number[]): string {
    return `${left}${widths.map(w => BOX.h.repeat(w + 2)).join(mid)}${right}`;
}

function printTable(headers: string[], rows: string[][]): void {
    const widths = headers.map((h, i) =>
        Math.max(h.length, ...rows.map(r => (r[i] || "").length)),
    );

    console.log(drawLine(BOX.tl, BOX.h, BOX.tr, widths));      // use plain h for inner joins too – simple style
    console.log(drawRow(headers, widths));
    console.log(drawLine(BOX.lj, BOX.h, BOX.rj, widths));
    for (const row of rows) {
        console.log(drawRow(row, widths));
    }
    console.log(drawLine(BOX.bl, BOX.h, BOX.br, widths));
}

// ─── Core validation ─────────────────────────────────────

export function validateEnv(): void {
    const issues: Issue[] = [];
    const env = process.env;

    // ── 1. LLM_PROVIDER ──────────────────────────────────

    const rawProvider = env.LLM_PROVIDER;

    if (!rawProvider) {
        issues.push({
            variable: "LLM_PROVIDER",
            severity: "error",
            message: `Not set. Must be one of: ${VALID_PROVIDERS.join(", ")}`,
        });
    } else if (!VALID_PROVIDERS.includes(rawProvider as LLMProvider)) {
        issues.push({
            variable: "LLM_PROVIDER",
            severity: "error",
            message: `Invalid value "${rawProvider}". Must be one of: ${VALID_PROVIDERS.join(", ")}`,
        });
    }

    // ── 2. Provider API key ──────────────────────────────

    const provider = rawProvider as LLMProvider | undefined;

    if (provider && VALID_PROVIDERS.includes(provider)) {
        if (provider !== "ollama") {
            const requiredKey = PROVIDER_KEY_MAP[provider as Exclude<LLMProvider, "ollama">];
            if (!env[requiredKey]) {
                issues.push({
                    variable: requiredKey,
                    severity: "error",
                    message: `Required for provider "${provider}" but not set`,
                });
            }
        }
    }

    // ── 2b. Fallback providers ────────────────────────────

    const fallbacksRaw = env.LLM_FALLBACK_PROVIDERS;
    if (fallbacksRaw) {
        const fallbacks = fallbacksRaw.split(",").map(s => s.trim()).filter(Boolean);
        for (const fb of fallbacks) {
            if (!VALID_PROVIDERS.includes(fb as LLMProvider)) {
                issues.push({
                    variable: "LLM_FALLBACK_PROVIDERS",
                    severity: "warn",
                    message: `Invalid fallback provider "${fb}". Valid: ${VALID_PROVIDERS.join(", ")}`,
                });
            } else if (fb !== "ollama") {
                const key = PROVIDER_KEY_MAP[fb as Exclude<LLMProvider, "ollama">];
                if (!env[key]) {
                    issues.push({
                        variable: key,
                        severity: "warn",
                        message: `Fallback provider "${fb}" configured but ${key} not set — will be skipped`,
                    });
                }
            }
        }
    }

    // ── 3. DATABASE_URL ──────────────────────────────────

    if (!env.DATABASE_URL) {
        issues.push({
            variable: "DATABASE_URL",
            severity: "warn",
            message: "Not set. Will use default (postgres://localhost:5432/orbis)",
        });
    }

    // ── 4. JWT_SECRET ────────────────────────────────────

    if (!env.JWT_SECRET) {
        issues.push({
            variable: "JWT_SECRET",
            severity: "warn",
            message: "Not set. Auth will use an insecure default. Set this in production!",
        });
    }

    // ── 5. NODE_ENV ──────────────────────────────────────

    if (!env.NODE_ENV) {
        issues.push({
            variable: "NODE_ENV",
            severity: "warn",
            message: "Not set. Defaulting to \"development\"",
        });
    }

    // ── 6. Security ─────────────────────────────────────

    if (env.NODE_ENV === "production" && !env.CORS_ORIGINS) {
        issues.push({
            variable: "CORS_ORIGINS",
            severity: "warn",
            message: "Not set in production. Cross-origin requests will be blocked.",
        });
    }

    if (!env.EMAIL_ENCRYPTION_KEY && !env.JWT_SECRET) {
        issues.push({
            variable: "EMAIL_ENCRYPTION_KEY",
            severity: "warn",
            message: "Neither EMAIL_ENCRYPTION_KEY nor JWT_SECRET set. Email encryption unavailable.",
        });
    }

    // ── 7. Browser CDP ────────────────────────────────────

    if (env.BROWSER_MODE === "cdp" && !env.BROWSER_CDP_URL) {
        issues.push({
            variable: "BROWSER_CDP_URL",
            severity: "error",
            message: "Required when BROWSER_MODE=cdp. Start Chrome with --remote-debugging-port=9222",
        });
    }

    // ── Collect errors vs warnings ───────────────────────

    const errors = issues.filter(i => i.severity === "error");
    const warnings = issues.filter(i => i.severity === "warn");

    // ── Print errors & exit if any ───────────────────────

    if (errors.length > 0) {
        console.error("");
        console.error("[ORBIS] Environment validation FAILED");
        console.error("");
        printTable(
            ["Variable", "Problem"],
            errors.map(e => [e.variable, e.message]),
        );
        console.error("");
        console.error(`[ORBIS] ${errors.length} required variable(s) missing. Server cannot start.`);
        console.error("");
        process.exit(1);
    }

    // ── Print warnings ───────────────────────────────────

    if (warnings.length > 0) {
        console.warn("");
        console.warn("[ORBIS] Environment warnings:");
        for (const w of warnings) {
            console.warn(`  - ${w.variable}: ${w.message}`);
        }
    }

    // ── Print configured features summary ────────────────

    const configured: string[] = [];
    const notConfigured: string[] = [];

    for (const feat of OPTIONAL_FEATURES) {
        if (env[feat.envVar]) {
            configured.push(feat.label);
        } else {
            notConfigured.push(feat.label);
        }
    }

    console.log("");
    console.log("[ORBIS] Environment validation passed");
    console.log("");

    const summaryRows: string[][] = [
        ["LLM_PROVIDER", env.LLM_PROVIDER || "(not set)", errors.length > 0 ? "ERROR" : "OK"],
        ["DATABASE_URL", env.DATABASE_URL ? "(set)" : "default", env.DATABASE_URL ? "OK" : "WARN"],
        ["JWT_SECRET", env.JWT_SECRET ? "(set)" : "not set", env.JWT_SECRET ? "OK" : "WARN"],
        ["NODE_ENV", env.NODE_ENV || "development", env.NODE_ENV ? "OK" : "WARN"],
    ];

    printTable(["Variable", "Value", "Status"], summaryRows);

    if (configured.length > 0) {
        console.log("");
        console.log("[ORBIS] Optional features enabled:");
        for (const label of configured) {
            console.log(`  + ${label}`);
        }
    }

    if (notConfigured.length > 0) {
        console.log("");
        console.log("[ORBIS] Optional features not configured:");
        for (const label of notConfigured) {
            console.log(`  - ${label}`);
        }
    }

    console.log("");
}
