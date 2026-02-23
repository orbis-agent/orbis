/**
 * SkillScriptRunner — Secure executor for skill CLI scripts.
 *
 * OpenClaw-inspired: Skills can include executable scripts in a scripts/
 * subdirectory. The agent calls run_script, which delegates to this runner.
 *
 * Security model:
 * - execFile (not exec) — no shell injection
 * - Path validation via realpathSync — prevents ../ escapes
 * - Scripts must be within skillsDir — no arbitrary execution
 * - Env sanitization — only allowlisted vars passed
 * - 30s timeout — prevents runaway scripts
 * - 512KB output limit — prevents memory exhaustion
 */

import { execFile } from "child_process";
import { realpathSync, existsSync } from "fs";
import { join, resolve } from "path";
import { SecurityError } from "@orbis/shared";

export interface ScriptResult {
    success: boolean;
    data?: unknown;
    error?: string;
    exitCode: number;
    durationMs: number;
}

/** Env vars that are safe to pass to scripts */
const ENV_ALLOWLIST = [
    "NODE_ENV",
    "PATH",
    "HOME",
    "LANG",
    "TZ",
    // Email-related
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASS",
    "SMTP_FROM_NAME",
    "IMAP_HOST",
    "IMAP_PORT",
    "IMAP_USER",
    "IMAP_PASS",
    // Database (for scripts that need it)
    "DATABASE_URL",
];

export class SkillScriptRunner {
    private skillsDir: string;
    private timeout: number;
    private maxOutput: number;

    constructor(skillsDir: string, options?: { timeout?: number; maxOutput?: number }) {
        this.skillsDir = resolve(skillsDir);
        this.timeout = options?.timeout ?? 30_000;
        this.maxOutput = options?.maxOutput ?? 512 * 1024;
    }

    /**
     * Run a skill script securely.
     *
     * @param scriptPath — Relative path from skillsDir (e.g., "email/scripts/smtp-send.ts")
     * @param args — JSON-serializable arguments passed via process.argv[2]
     * @param env — Additional env vars to inject (e.g., per-user SMTP credentials)
     */
    async run(
        scriptPath: string,
        args: Record<string, unknown> = {},
        env?: Record<string, string>,
    ): Promise<ScriptResult> {
        const startTime = Date.now();

        // 1. Validate and resolve path
        const resolvedPath = this.validatePath(scriptPath);

        // 2. Determine executor (tsx for .ts, node for .js)
        const isTsFile = resolvedPath.endsWith(".ts");
        const executable = isTsFile ? "tsx" : "node";

        // 3. Build sanitized environment
        const sanitizedEnv = this.sanitizeEnv(env);

        // 4. Execute
        return new Promise<ScriptResult>((resolvePromise) => {
            const child = execFile(
                executable,
                [resolvedPath, JSON.stringify(args)],
                {
                    env: sanitizedEnv,
                    timeout: this.timeout,
                    maxBuffer: this.maxOutput,
                    cwd: this.skillsDir,
                },
                (error, stdout, stderr) => {
                    const durationMs = Date.now() - startTime;

                    if (error) {
                        // Timeout
                        if ((error as any).killed) {
                            resolvePromise({
                                success: false,
                                error: `Script timed out after ${this.timeout}ms`,
                                exitCode: -1,
                                durationMs,
                            });
                            return;
                        }

                        // Max buffer exceeded
                        if ((error as any).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
                            resolvePromise({
                                success: false,
                                error: `Script output exceeded ${this.maxOutput} bytes`,
                                exitCode: -1,
                                durationMs,
                            });
                            return;
                        }

                        // Non-zero exit
                        const stderrMsg = stderr?.trim() || (error as Error).message;
                        resolvePromise({
                            success: false,
                            error: `Script failed: ${stderrMsg}`,
                            exitCode: (error as any).code ?? 1,
                            durationMs,
                        });
                        return;
                    }

                    // 5. Parse stdout as JSON
                    const output = stdout.trim();
                    try {
                        const parsed = JSON.parse(output);
                        resolvePromise({
                            success: parsed.success ?? true,
                            data: parsed.data,
                            error: parsed.error,
                            exitCode: 0,
                            durationMs,
                        });
                    } catch {
                        // Script didn't output valid JSON — return raw output
                        resolvePromise({
                            success: true,
                            data: { output },
                            exitCode: 0,
                            durationMs,
                        });
                    }
                },
            );

            // Safety: kill if child somehow hangs past timeout
            setTimeout(() => {
                try { child.kill("SIGKILL"); } catch { /* already dead */ }
            }, this.timeout + 5000);
        });
    }

    /**
     * Validate that a script path is within the skills directory.
     * Prevents path traversal attacks.
     */
    private validatePath(scriptPath: string): string {
        // Reject obviously malicious paths
        if (scriptPath.includes("\0")) {
            throw new SecurityError("Invalid script path: null bytes");
        }

        const fullPath = resolve(join(this.skillsDir, scriptPath));

        // Check file exists before realpathSync
        if (!existsSync(fullPath)) {
            throw new SecurityError(`Script not found: ${scriptPath}`);
        }

        // Resolve symlinks and verify it's within skillsDir
        const realPath = realpathSync(fullPath);
        const realSkillsDir = realpathSync(this.skillsDir);

        if (!realPath.startsWith(realSkillsDir)) {
            throw new SecurityError(`Script path escapes skills directory: ${scriptPath}`);
        }

        // Must be a .ts or .js file
        if (!realPath.endsWith(".ts") && !realPath.endsWith(".js")) {
            throw new SecurityError(`Invalid script type (must be .ts or .js): ${scriptPath}`);
        }

        return realPath;
    }

    /**
     * Build a sanitized environment for the script.
     * Only allowlisted vars from process.env + explicit overrides.
     */
    private sanitizeEnv(extra?: Record<string, string>): Record<string, string> {
        const env: Record<string, string> = {};

        // Copy allowlisted vars from process.env
        for (const key of ENV_ALLOWLIST) {
            if (process.env[key]) {
                env[key] = process.env[key]!;
            }
        }

        // Merge explicit overrides (e.g., per-user SMTP config)
        if (extra) {
            for (const [key, value] of Object.entries(extra)) {
                // Only allow keys from the allowlist pattern
                if (ENV_ALLOWLIST.includes(key) || key.startsWith("SMTP_") || key.startsWith("IMAP_")) {
                    env[key] = value;
                }
            }
        }

        return env;
    }
}
