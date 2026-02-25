/**
 * Admin API — Terminal execution, migration runner, and setup wizard.
 *
 * Security follows the same pattern as plugin-code:
 * - Command allowlist (only permitted binaries)
 * - Dangerous pattern blocklist
 * - Sanitized environment (no host secrets)
 * - Output limits and timeouts
 * - Audit logging for every command
 *
 * All endpoints require authentication via requireAuth middleware.
 */

import { Router } from "express";
import type { Request, Response } from "express";
import type { AuthenticatedRequest } from "../auth/auth.js";
import type { DatabaseClient } from "../db/client.js";
import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve, basename } from "node:path";
import { logger } from "../logger.js";

const log = logger.child({ module: "admin" });

// ─── Configuration ─────────────────────────────────────

const COMMAND_TIMEOUT = 120_000; // 2 minutes
const MAX_STDOUT = 100_000;     // 100KB
const MAX_STDERR = 10_000;      // 10KB

// Project root — where Orbis is installed
const PROJECT_ROOT = resolve(process.cwd());

// Path to SQL migrations
const SQL_DIR = resolve(PROJECT_ROOT, "packages/core/sql");

// ─── Security ──────────────────────────────────────────

const ALLOWED_COMMANDS = new Set([
    // Dev tools (same as plugin-code)
    "npm", "npx", "node", "git", "pnpm", "yarn", "bun",
    "tsc", "eslint", "prettier", "vitest", "jest", "tsx",
    "cat", "ls", "mkdir", "cp", "mv", "echo", "touch",
    "chmod", "pwd", "which", "env", "wc", "sort", "head",
    "tail", "grep", "find", "tree", "curl", "wget",
    "python3", "python", "pip", "pip3",
    "cargo", "rustc", "go", "deno",
    // Admin tools
    "brew", "docker", "docker-compose",
    "psql", "pg_dump",
    "cliclick",
    "open",
    "uname", "sw_vers", "whoami", "hostname", "uptime",
    "df", "free", "top",
]);

const DANGEROUS_PATTERNS = [
    /rm\s+(-[rf]+\s+)?\/(?!\w)/,           // rm -rf / or rm /
    /sudo\b/,                                // sudo anything
    /shutdown|reboot|poweroff|halt/,         // system control
    /mkfs|fdisk|dd\s/,                       // disk operations
    /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;/,       // fork bomb
    />\s*\/dev\/sd[a-z]/,                    // write to disk devices
    /curl.*\|\s*(ba)?sh/,                    // pipe curl to shell
    /wget.*\|\s*(ba)?sh/,                    // pipe wget to shell
    /eval\s*\(/,                             // eval()
    /\bkill\s+-9\s+(-1|1)\b/,               // kill all processes
    /\/etc\/passwd|\/etc\/shadow/,           // sensitive system files
    /DROP\s+DATABASE/i,                      // drop database
    /DROP\s+TABLE\s+users/i,                 // drop users table
    /TRUNCATE/i,                             // truncate tables
];

function validateCommand(command: string): string | null {
    if (!command || !command.trim()) {
        return "Empty command";
    }

    for (const pattern of DANGEROUS_PATTERNS) {
        if (pattern.test(command)) {
            return "Command blocked: matches dangerous pattern";
        }
    }

    // Extract base command
    const parts = command.trim().split(/\s+/);
    const baseCmd = basename(parts[0]);

    if (!ALLOWED_COMMANDS.has(baseCmd)) {
        return `Command "${baseCmd}" is not allowed. Type 'help' to see allowed commands.`;
    }

    return null;
}

function getSafeEnv(): Record<string, string> {
    const env: Record<string, string> = {
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin",
        HOME: process.env.HOME || "/tmp",
        NODE_ENV: "development",
        LANG: process.env.LANG || "en_US.UTF-8",
        TERM: "xterm-256color",
        npm_config_yes: "true",
        npm_config_fund: "false",
        npm_config_audit: "false",
    };

    // Allow DATABASE_URL for psql commands
    if (process.env.DATABASE_URL) {
        env.DATABASE_URL = process.env.DATABASE_URL;
    }

    return env;
}

// ─── Shell Execution ────────────────────────────────────

function execCommand(command: string, cwd: string): Promise<{ output: string; exitCode: number; duration: number }> {
    return new Promise((resolve) => {
        const start = Date.now();
        let stdout = "";
        let stderr = "";
        let killed = false;

        const child = spawn("sh", ["-c", command], {
            cwd,
            env: getSafeEnv(),
            timeout: COMMAND_TIMEOUT,
            stdio: ["ignore", "pipe", "pipe"],
        });

        child.stdout.on("data", (chunk: Buffer) => {
            if (stdout.length < MAX_STDOUT) {
                stdout += chunk.toString();
            }
        });

        child.stderr.on("data", (chunk: Buffer) => {
            if (stderr.length < MAX_STDERR) {
                stderr += chunk.toString();
            }
        });

        child.on("error", (err) => {
            resolve({
                output: `Error: ${err.message}`,
                exitCode: 1,
                duration: Date.now() - start,
            });
        });

        child.on("close", (code) => {
            const combined = stdout + (stderr ? `\n${stderr}` : "");
            resolve({
                output: killed ? combined + "\n[Timeout: command killed]" : combined,
                exitCode: code ?? 1,
                duration: Date.now() - start,
            });
        });

        // Timeout handler
        setTimeout(() => {
            if (!child.killed) {
                killed = true;
                child.kill("SIGKILL");
            }
        }, COMMAND_TIMEOUT);
    });
}

// ─── Migration Helpers ─────────────────────────────────

async function ensureMigrationsTable(db: DatabaseClient): Promise<void> {
    await db.query(`
        CREATE TABLE IF NOT EXISTS _migrations (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL UNIQUE,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
}

async function getAppliedMigrations(db: DatabaseClient): Promise<Set<string>> {
    const result = await db.query("SELECT name FROM _migrations ORDER BY id");
    return new Set(result.rows.map((r: any) => r.name));
}

async function getMigrationFiles(): Promise<string[]> {
    try {
        const files = await readdir(SQL_DIR);
        return files
            .filter(f => f.endsWith(".sql"))
            .sort((a, b) => {
                // init.sql first, then numeric order
                if (a === "init.sql") return -1;
                if (b === "init.sql") return 1;
                const numA = parseInt(a.match(/^(\d+)/)?.[1] || "999", 10);
                const numB = parseInt(b.match(/^(\d+)/)?.[1] || "999", 10);
                return numA - numB;
            });
    } catch {
        return [];
    }
}

// ─── Audit Helper ──────────────────────────────────────

async function auditLog(
    db: DatabaseClient,
    userId: string,
    toolName: string,
    input: Record<string, unknown>,
    result: { success: boolean; output?: string; error?: string; duration?: number },
): Promise<void> {
    try {
        await db.query(
            `INSERT INTO audit_log (user_id, tool_name, tool_input, result_summary, error, duration_ms)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                userId,
                toolName,
                JSON.stringify(input),
                result.success ? (result.output?.substring(0, 500) || "ok") : null,
                result.error || null,
                result.duration || null,
            ],
        );
    } catch {
        // Non-fatal: don't block on audit failure
    }
}

// ─── Setup Steps ───────────────────────────────────────

interface SetupStep {
    id: string;
    name: string;
    description: string;
    category: string;
    check: () => Promise<boolean>;
    action: () => Promise<{ output: string; success: boolean }>;
}

function buildSetupSteps(db: DatabaseClient): SetupStep[] {
    return [
        {
            id: "check_node",
            name: "Node.js",
            description: "Verificar que Node.js está instalado",
            category: "prerequisites",
            check: async () => {
                const r = await execCommand("node --version", PROJECT_ROOT);
                return r.exitCode === 0;
            },
            action: async () => {
                const r = await execCommand("node --version", PROJECT_ROOT);
                return { output: r.output, success: r.exitCode === 0 };
            },
        },
        {
            id: "check_brew",
            name: "Homebrew",
            description: "Verificar que Homebrew está instalado (macOS)",
            category: "prerequisites",
            check: async () => {
                const r = await execCommand("brew --version", PROJECT_ROOT);
                return r.exitCode === 0;
            },
            action: async () => {
                const r = await execCommand("brew --version", PROJECT_ROOT);
                return { output: r.output, success: r.exitCode === 0 };
            },
        },
        {
            id: "install_cliclick",
            name: "Instalar cliclick",
            description: "Control de mouse/teclado para automatización de desktop",
            category: "desktop",
            check: async () => {
                const r = await execCommand("which cliclick", PROJECT_ROOT);
                return r.exitCode === 0;
            },
            action: async () => {
                const r = await execCommand("brew install cliclick", PROJECT_ROOT);
                return { output: r.output, success: r.exitCode === 0 };
            },
        },
        {
            id: "run_migrations",
            name: "Aplicar migraciones de DB",
            description: "Crear/actualizar todas las tablas en PostgreSQL",
            category: "database",
            check: async () => {
                try {
                    await ensureMigrationsTable(db);
                    const applied = await getAppliedMigrations(db);
                    const files = await getMigrationFiles();
                    const pending = files.filter(f => !applied.has(f.replace(".sql", "")));
                    return pending.length === 0;
                } catch {
                    return false;
                }
            },
            action: async () => {
                try {
                    await ensureMigrationsTable(db);
                    const applied = await getAppliedMigrations(db);
                    const files = await getMigrationFiles();
                    const pending = files.filter(f => !applied.has(f.replace(".sql", "")));

                    if (pending.length === 0) {
                        return { output: "Todas las migraciones ya están aplicadas.", success: true };
                    }

                    const results: string[] = [];
                    for (const file of pending) {
                        const sql = await readFile(join(SQL_DIR, file), "utf-8");
                        const name = file.replace(".sql", "");
                        try {
                            await db.query(sql);
                            await db.query("INSERT INTO _migrations (name) VALUES ($1) ON CONFLICT DO NOTHING", [name]);
                            results.push(`+ ${file} applied`);
                        } catch (err) {
                            results.push(`x ${file} FAILED: ${(err as Error).message}`);
                        }
                    }
                    return {
                        output: results.join("\n"),
                        success: !results.some(r => r.startsWith("x ")),
                    };
                } catch (err) {
                    return { output: (err as Error).message, success: false };
                }
            },
        },
        {
            id: "check_docker",
            name: "Docker",
            description: "Verificar que Docker está instalado y corriendo",
            category: "prerequisites",
            check: async () => {
                const r = await execCommand("docker info --format '{{.ServerVersion}}'", PROJECT_ROOT);
                return r.exitCode === 0;
            },
            action: async () => {
                const r = await execCommand("docker --version && docker info --format 'Server: {{.ServerVersion}}'", PROJECT_ROOT);
                return { output: r.output, success: r.exitCode === 0 };
            },
        },
    ];
}

// ─── Router ────────────────────────────────────────────

export function createAdminRouter(db: DatabaseClient): Router {
    const router = Router();
    const steps = buildSetupSteps(db);

    /** POST /exec — Execute a shell command */
    router.post("/exec", async (req: Request, res: Response) => {
        const userId = (req as AuthenticatedRequest).userId || "unknown";
        const { command } = req.body;

        // Validate
        const error = validateCommand(command);
        if (error) {
            await auditLog(db, userId, "admin_exec", { command }, { success: false, error });
            res.status(400).json({ error });
            return;
        }

        log.info({ userId, command: command.substring(0, 100) }, "Admin exec");

        // Execute
        const result = await execCommand(command, PROJECT_ROOT);

        // Audit
        await auditLog(db, userId, "admin_exec", { command }, {
            success: result.exitCode === 0,
            output: result.output.substring(0, 500),
            duration: result.duration,
        });

        res.json(result);
    });

    /** GET /exec/help — List allowed commands */
    router.get("/exec/help", (_req: Request, res: Response) => {
        res.json({
            allowedCommands: [...ALLOWED_COMMANDS].sort(),
            maxTimeout: COMMAND_TIMEOUT,
            cwd: PROJECT_ROOT,
        });
    });

    /** GET /migrate/status — Check migration status */
    router.get("/migrate/status", async (_req: Request, res: Response) => {
        try {
            await ensureMigrationsTable(db);
            const applied = await getAppliedMigrations(db);
            const files = await getMigrationFiles();

            const appliedRows = await db.query("SELECT name, applied_at FROM _migrations ORDER BY id");
            const appliedMap = new Map(appliedRows.rows.map((r: any) => [r.name, r.applied_at]));

            const migrations = files.map(f => {
                const name = f.replace(".sql", "");
                return {
                    name,
                    file: f,
                    applied: applied.has(name),
                    appliedAt: appliedMap.get(name) || null,
                };
            });

            res.json({
                total: files.length,
                applied: applied.size,
                pending: files.length - applied.size,
                migrations,
            });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    /** POST /migrate — Run a specific migration */
    router.post("/migrate", async (req: Request, res: Response) => {
        const userId = (req as AuthenticatedRequest).userId || "unknown";
        const { migration } = req.body;

        if (!migration || typeof migration !== "string") {
            res.status(400).json({ error: "Missing 'migration' in request body" });
            return;
        }

        try {
            await ensureMigrationsTable(db);

            // Find the file
            const files = await getMigrationFiles();
            const file = files.find(f => f.replace(".sql", "") === migration);
            if (!file) {
                res.status(404).json({ error: `Migration "${migration}" not found` });
                return;
            }

            // Check if already applied
            const applied = await getAppliedMigrations(db);
            if (applied.has(migration)) {
                res.json({ success: true, output: `Migration "${migration}" already applied.`, alreadyApplied: true });
                return;
            }

            // Execute
            const sql = await readFile(join(SQL_DIR, file), "utf-8");
            await db.query(sql);
            await db.query("INSERT INTO _migrations (name) VALUES ($1) ON CONFLICT DO NOTHING", [migration]);

            await auditLog(db, userId, "admin_migrate", { migration }, { success: true, output: `Applied ${file}` });

            res.json({ success: true, output: `Migration "${file}" applied successfully.` });
        } catch (err) {
            await auditLog(db, userId, "admin_migrate", { migration }, { success: false, error: (err as Error).message });
            res.status(500).json({ success: false, error: (err as Error).message });
        }
    });

    /** POST /migrate/all — Run all pending migrations */
    router.post("/migrate/all", async (req: Request, res: Response) => {
        const userId = (req as AuthenticatedRequest).userId || "unknown";

        try {
            await ensureMigrationsTable(db);
            const applied = await getAppliedMigrations(db);
            const files = await getMigrationFiles();
            const pending = files.filter(f => !applied.has(f.replace(".sql", "")));

            if (pending.length === 0) {
                res.json({ success: true, output: "All migrations already applied.", applied: 0 });
                return;
            }

            const results: Array<{ file: string; success: boolean; error?: string }> = [];
            for (const file of pending) {
                const name = file.replace(".sql", "");
                try {
                    const sql = await readFile(join(SQL_DIR, file), "utf-8");
                    await db.query(sql);
                    await db.query("INSERT INTO _migrations (name) VALUES ($1) ON CONFLICT DO NOTHING", [name]);
                    results.push({ file, success: true });
                } catch (err) {
                    results.push({ file, success: false, error: (err as Error).message });
                }
            }

            const output = results.map(r => r.success ? `+ ${r.file}` : `x ${r.file}: ${r.error}`).join("\n");
            const allSuccess = results.every(r => r.success);

            await auditLog(db, userId, "admin_migrate_all", { count: pending.length }, {
                success: allSuccess,
                output: output.substring(0, 500),
            });

            res.json({ success: allSuccess, output, applied: results.filter(r => r.success).length });
        } catch (err) {
            res.status(500).json({ success: false, error: (err as Error).message });
        }
    });

    /** GET /setup/steps — List setup steps with status */
    router.get("/setup/steps", async (_req: Request, res: Response) => {
        try {
            const results = await Promise.all(
                steps.map(async (step) => {
                    let done = false;
                    try { done = await step.check(); } catch { /* false */ }
                    return {
                        id: step.id,
                        name: step.name,
                        description: step.description,
                        category: step.category,
                        done,
                    };
                }),
            );
            res.json({ steps: results });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    /** POST /setup/step — Run a specific setup step */
    router.post("/setup/step", async (req: Request, res: Response) => {
        const userId = (req as AuthenticatedRequest).userId || "unknown";
        const { stepId } = req.body;

        const step = steps.find(s => s.id === stepId);
        if (!step) {
            res.status(404).json({ error: `Step "${stepId}" not found` });
            return;
        }

        log.info({ userId, stepId }, "Running setup step");

        try {
            const result = await step.action();

            await auditLog(db, userId, "admin_setup_step", { stepId }, {
                success: result.success,
                output: result.output.substring(0, 500),
            });

            res.json(result);
        } catch (err) {
            await auditLog(db, userId, "admin_setup_step", { stepId }, {
                success: false,
                error: (err as Error).message,
            });
            res.status(500).json({ success: false, output: (err as Error).message });
        }
    });

    return router;
}
