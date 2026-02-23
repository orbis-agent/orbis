#!/usr/bin/env tsx
/**
 * Orbis Doctor — Diagnostic and repair tool.
 *
 * Inspired by OpenClaw's `openclaw doctor` command.
 * Checks configuration, database, services, and dependencies.
 *
 * Usage:
 *   npx tsx scripts/doctor.ts          # Run diagnostics
 *   npx tsx scripts/doctor.ts --fix    # Auto-fix issues
 */

import { existsSync, readFileSync } from "fs";
import { resolve, join } from "path";
import { execSync } from "child_process";

// ─── Colors ──────────────────────────────────────────────
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const BLUE = "\x1b[34m";
const CYAN = "\x1b[36m";
const BOLD = "\x1b[1m";
const NC = "\x1b[0m";

const pass = (msg: string) => console.log(`  ${GREEN}✓${NC} ${msg}`);
const fail = (msg: string) => console.log(`  ${RED}✗${NC} ${msg}`);
const warn = (msg: string) => console.log(`  ${YELLOW}!${NC} ${msg}`);
const info = (msg: string) => console.log(`  ${BLUE}ℹ${NC} ${msg}`);
const section = (msg: string) => console.log(`\n${CYAN}${BOLD}── ${msg} ──${NC}`);

const ROOT = resolve(import.meta.url.replace("file://", ""), "../..");
let issues = 0;
let warnings = 0;
let fixed = 0;
const autoFix = process.argv.includes("--fix");

// ─── 1. Environment ─────────────────────────────────────
section("Environment");

// Node.js version
try {
    const nodeVersion = process.version.replace("v", "");
    const major = parseInt(nodeVersion.split(".")[0]);
    if (major >= 20) {
        pass(`Node.js ${nodeVersion}`);
    } else {
        fail(`Node.js ${nodeVersion} (requires >= 20)`);
        issues++;
    }
} catch {
    fail("Node.js not detected");
    issues++;
}

// npm
try {
    const npmVersion = execSync("npm -v", { encoding: "utf-8" }).trim();
    pass(`npm ${npmVersion}`);
} catch {
    fail("npm not found");
    issues++;
}

// Docker
try {
    const dockerVersion = execSync("docker --version", { encoding: "utf-8" })
        .match(/[\d.]+/)?.[0] || "unknown";
    pass(`Docker ${dockerVersion}`);
} catch {
    warn("Docker not installed (needed for database)");
    warnings++;
}

// ─── 2. Configuration ───────────────────────────────────
section("Configuration");

const envPath = join(ROOT, ".env");
if (existsSync(envPath)) {
    pass(".env file exists");

    const envContent = readFileSync(envPath, "utf-8");
    const envVars = new Map<string, string>();
    for (const line of envContent.split("\n")) {
        const match = line.match(/^([A-Z_]+)=(.*)$/);
        if (match) envVars.set(match[1], match[2]);
    }

    // LLM Provider
    const provider = envVars.get("LLM_PROVIDER");
    if (provider) {
        pass(`LLM_PROVIDER: ${provider}`);

        // Check API key for selected provider
        const keyMap: Record<string, string> = {
            anthropic: "ANTHROPIC_API_KEY",
            openai: "OPENAI_API_KEY",
            groq: "GROQ_API_KEY",
        };
        const requiredKey = keyMap[provider];
        if (requiredKey) {
            const key = envVars.get(requiredKey);
            if (key && key.length > 5 && !key.includes("...")) {
                pass(`${requiredKey} configured`);
            } else {
                fail(`${requiredKey} missing or placeholder`);
                issues++;
            }
        } else if (provider === "ollama") {
            const url = envVars.get("OLLAMA_BASE_URL") || "http://localhost:11434";
            pass(`Ollama URL: ${url}`);
        }
    } else {
        fail("LLM_PROVIDER not set");
        issues++;
    }

    // JWT Secret
    const jwt = envVars.get("JWT_SECRET");
    if (jwt && jwt.length >= 16 && !jwt.includes("change")) {
        pass("JWT_SECRET configured");
    } else if (jwt) {
        warn("JWT_SECRET looks like a placeholder — change for production");
        warnings++;
    } else {
        warn("JWT_SECRET not set (random secret used — tokens won't survive restarts)");
        warnings++;
    }

    // Email encryption key
    const emailKey = envVars.get("EMAIL_ENCRYPTION_KEY");
    if (emailKey && emailKey.length >= 16) {
        pass("EMAIL_ENCRYPTION_KEY configured");
    } else {
        warn("EMAIL_ENCRYPTION_KEY not set (per-user email config won't be encrypted)");
        warnings++;
    }

    // Database URL
    const dbUrl = envVars.get("DATABASE_URL");
    if (dbUrl && dbUrl.startsWith("postgresql://")) {
        pass(`DATABASE_URL configured`);
    } else {
        fail("DATABASE_URL not set or invalid");
        issues++;
    }
} else {
    fail(".env file not found");
    info("Run: bash setup.sh  OR  cp .env.example .env");
    issues++;
}

// ─── 3. Database ─────────────────────────────────────────
section("Database");

try {
    const dbUrl = process.env.DATABASE_URL ||
        (existsSync(envPath) ? readFileSync(envPath, "utf-8").match(/DATABASE_URL=(.*)/)?.[1] : null);

    if (dbUrl) {
        // Try to connect via psql
        try {
            execSync(`docker compose exec -T db pg_isready -U orbis 2>/dev/null`, {
                cwd: ROOT,
                encoding: "utf-8",
                timeout: 5000,
            });
            pass("PostgreSQL is running");

            // Check tables
            const tables = execSync(
                `docker compose exec -T db psql -U orbis -d orbis -t -c "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name" 2>/dev/null`,
                { cwd: ROOT, encoding: "utf-8", timeout: 5000 },
            ).trim().split("\n").map(t => t.trim()).filter(Boolean);

            const requiredTables = [
                "users", "sessions", "messages", "memories",
                "audit_log", "scheduled_tasks", "reminders",
            ];

            const missingTables = requiredTables.filter(t => !tables.includes(t));
            if (missingTables.length === 0) {
                pass(`Schema OK (${tables.length} tables)`);
            } else {
                fail(`Missing tables: ${missingTables.join(", ")}`);
                if (autoFix) {
                    info("Applying migrations...");
                    try {
                        execSync(
                            `docker compose exec -T db psql -U orbis -d orbis -f /docker-entrypoint-initdb.d/init.sql`,
                            { cwd: ROOT, encoding: "utf-8", timeout: 10000 },
                        );
                        pass("Migrations applied");
                        fixed++;
                    } catch {
                        fail("Could not apply migrations automatically");
                    }
                } else {
                    info("Run with --fix to apply migrations");
                }
                issues++;
            }

            // Check email configs table
            if (tables.includes("user_email_configs")) {
                pass("Email configs table exists");
            } else {
                warn("user_email_configs table missing");
                if (autoFix) {
                    try {
                        const migrationPath = join(ROOT, "packages/core/sql/002_user_email_configs.sql");
                        const sql = readFileSync(migrationPath, "utf-8");
                        execSync(
                            `docker compose exec -T db psql -U orbis -d orbis -c "${sql.replace(/"/g, '\\"')}"`,
                            { cwd: ROOT, encoding: "utf-8", timeout: 10000 },
                        );
                        pass("Email configs migration applied");
                        fixed++;
                    } catch {
                        fail("Could not apply email migration");
                    }
                }
                warnings++;
            }

            // Check pgvector extension
            try {
                execSync(
                    `docker compose exec -T db psql -U orbis -d orbis -t -c "SELECT 1 FROM pg_extension WHERE extname='vector'" 2>/dev/null`,
                    { cwd: ROOT, encoding: "utf-8", timeout: 5000 },
                );
                pass("pgvector extension installed");
            } catch {
                warn("pgvector extension not detected");
                warnings++;
            }

        } catch {
            fail("PostgreSQL not reachable");
            info("Start it: docker compose up db -d");
            issues++;
        }
    }
} catch {
    fail("Could not check database");
    issues++;
}

// ─── 4. Packages ─────────────────────────────────────────
section("Packages");

const packages = [
    { name: "@orbis/shared", dir: "packages/shared" },
    { name: "@orbis/core", dir: "packages/core" },
    { name: "@orbis/voice", dir: "packages/voice" },
    { name: "@orbis/web", dir: "packages/web" },
    { name: "@orbis/telegram", dir: "packages/telegram" },
];

for (const pkg of packages) {
    const pkgDir = join(ROOT, pkg.dir);
    const distDir = join(pkgDir, "dist");
    const nodeModules = join(ROOT, "node_modules");

    if (!existsSync(pkgDir)) {
        fail(`${pkg.name} — directory missing`);
        issues++;
        continue;
    }

    if (existsSync(distDir)) {
        pass(`${pkg.name} — built`);
    } else {
        warn(`${pkg.name} — not built yet`);
        if (autoFix) {
            info(`Building ${pkg.name}...`);
            try {
                execSync(`npx turbo run build --filter=${pkg.name}`, {
                    cwd: ROOT, encoding: "utf-8", timeout: 30000,
                });
                pass(`${pkg.name} — built`);
                fixed++;
            } catch {
                fail(`Could not build ${pkg.name}`);
            }
        }
        warnings++;
    }
}

// Check node_modules
if (existsSync(join(ROOT, "node_modules"))) {
    pass("Dependencies installed");
} else {
    fail("node_modules missing");
    if (autoFix) {
        info("Installing dependencies...");
        try {
            execSync("npm install", { cwd: ROOT, encoding: "utf-8", timeout: 60000 });
            pass("Dependencies installed");
            fixed++;
        } catch {
            fail("Could not install dependencies");
        }
    } else {
        info("Run: npm install");
    }
    issues++;
}

// ─── 5. Skills ───────────────────────────────────────────
section("Skills");

const skillsDir = join(ROOT, "packages/core/skills");
if (existsSync(skillsDir)) {
    const { readdirSync, statSync } = await import("fs");
    const entries = readdirSync(skillsDir);
    let flatSkills = 0;
    let dirSkills = 0;

    for (const entry of entries) {
        const fullPath = join(skillsDir, entry);
        const stat = statSync(fullPath);
        if (stat.isFile() && entry.endsWith(".md")) {
            flatSkills++;
        } else if (stat.isDirectory() && existsSync(join(fullPath, "SKILL.md"))) {
            dirSkills++;
            // Check for scripts
            const scriptsDir = join(fullPath, "scripts");
            if (existsSync(scriptsDir)) {
                const scripts = readdirSync(scriptsDir).filter(
                    f => f.endsWith(".ts") || f.endsWith(".js"),
                );
                pass(`Skill "${entry}" — ${scripts.length} scripts`);
            } else {
                pass(`Skill "${entry}" — no scripts`);
            }
        }
    }

    if (flatSkills > 0) pass(`${flatSkills} flat skill(s) found`);
    if (dirSkills > 0) pass(`${dirSkills} directory skill(s) found`);
    if (flatSkills === 0 && dirSkills === 0) {
        warn("No skills found");
        warnings++;
    }
} else {
    warn("Skills directory not found");
    warnings++;
}

// ─── 6. Plugins ──────────────────────────────────────────
section("Plugins");

const pluginsDir = join(ROOT, "plugins");
if (existsSync(pluginsDir)) {
    const { readdirSync, statSync } = await import("fs");
    const pluginDirs = readdirSync(pluginsDir).filter(d => {
        const p = join(pluginsDir, d);
        return statSync(p).isDirectory() && existsSync(join(p, "package.json"));
    });

    for (const dir of pluginDirs) {
        const pkgJson = JSON.parse(readFileSync(join(pluginsDir, dir, "package.json"), "utf-8"));
        const hasDist = existsSync(join(pluginsDir, dir, "dist"));
        if (hasDist) {
            pass(`${pkgJson.name} v${pkgJson.version} — built`);
        } else {
            warn(`${pkgJson.name} v${pkgJson.version} — not built`);
            warnings++;
        }
    }
} else {
    warn("Plugins directory not found");
    warnings++;
}

// ─── 7. Docker Services ─────────────────────────────────
section("Docker Services");

try {
    const running = execSync("docker compose ps --format json 2>/dev/null", {
        cwd: ROOT,
        encoding: "utf-8",
        timeout: 5000,
    });

    if (running.trim()) {
        const services = running.trim().split("\n").map(line => {
            try { return JSON.parse(line); } catch { return null; }
        }).filter(Boolean);

        for (const svc of services) {
            const name = svc.Service || svc.Name || "unknown";
            const state = svc.State || svc.Status || "unknown";
            if (state === "running") {
                pass(`${name} — running`);
            } else {
                warn(`${name} — ${state}`);
                warnings++;
            }
        }
    } else {
        info("No Docker services running");
    }
} catch {
    info("Docker services not running (or Docker not available)");
}

// ─── Summary ─────────────────────────────────────────────
section("Summary");

if (issues === 0 && warnings === 0) {
    console.log(`\n  ${GREEN}${BOLD}All checks passed!${NC} Orbis is healthy.\n`);
} else {
    if (issues > 0) {
        console.log(`\n  ${RED}${BOLD}${issues} issue(s)${NC} found`);
    }
    if (warnings > 0) {
        console.log(`  ${YELLOW}${BOLD}${warnings} warning(s)${NC} found`);
    }
    if (autoFix && fixed > 0) {
        console.log(`  ${GREEN}${BOLD}${fixed} issue(s) auto-fixed${NC}`);
    }
    if (!autoFix && issues > 0) {
        console.log(`\n  Run ${BOLD}npm run doctor -- --fix${NC} to auto-fix issues\n`);
    }
    console.log("");
}

process.exit(issues > 0 ? 1 : 0);
