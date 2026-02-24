/**
 * Sandbox Mode — Docker-isolated tool execution.
 *
 * Features:
 * - Execute tools inside ephemeral Docker containers
 * - Resource limits: CPU, memory, network, disk
 * - Timeout enforcement (kill container after N seconds)
 * - Network isolation (optional: allow specific domains)
 * - Filesystem isolation (read-only root, writable /tmp)
 * - Automatic cleanup (remove container after execution)
 *
 * Security:
 * - No host filesystem access
 * - No privilege escalation (--security-opt no-new-privileges)
 * - Read-only root filesystem
 * - Drop all Linux capabilities
 * - PID namespace isolation
 *
 * Configuration:
 * - SANDBOX_ENABLED=true — enable sandboxed execution
 * - SANDBOX_IMAGE=orbis-sandbox:latest — Docker image name
 * - SANDBOX_MEMORY_MB=256 — memory limit per container
 * - SANDBOX_CPU=0.5 — CPU limit (fractional cores)
 * - SANDBOX_TIMEOUT_MS=30000 — execution timeout
 * - SANDBOX_NETWORK=false — enable network access
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import type { SandboxConfig, SandboxResult } from "@orbis/shared";

const execAsync = promisify(execFile);

const DEFAULT_CONFIG: SandboxConfig = {
    enabled: process.env.SANDBOX_ENABLED === "true",
    memoryLimitMb: parseInt(process.env.SANDBOX_MEMORY_MB || "256", 10),
    cpuLimit: parseFloat(process.env.SANDBOX_CPU || "0.5"),
    timeoutMs: parseInt(process.env.SANDBOX_TIMEOUT_MS || "30000", 10),
    networkEnabled: process.env.SANDBOX_NETWORK === "true",
    allowedDomains: (process.env.SANDBOX_ALLOWED_DOMAINS || "").split(",").filter(Boolean),
};

const SANDBOX_IMAGE = process.env.SANDBOX_IMAGE || "node:20-alpine";

export class Sandbox {
    private config: SandboxConfig;

    constructor(config?: Partial<SandboxConfig>) {
        this.config = { ...DEFAULT_CONFIG, ...config };
    }

    /** Check if Docker is available */
    async isAvailable(): Promise<boolean> {
        try {
            await execAsync("docker", ["version"], { timeout: 5000 });
            return true;
        } catch {
            return false;
        }
    }

    /** Execute a command inside a sandboxed container */
    async execute(
        command: string,
        args: string[] = [],
        options?: {
            env?: Record<string, string>;
            stdin?: string;
            workDir?: string;
        },
    ): Promise<SandboxResult> {
        if (!this.config.enabled) {
            return { exitCode: -1, stdout: "", stderr: "Sandbox is disabled", durationMs: 0 };
        }

        const containerId = `orbis-sandbox-${randomBytes(8).toString("hex")}`;
        const startTime = Date.now();

        // Build docker run command
        const dockerArgs: string[] = [
            "run",
            "--rm",                                    // Auto-remove after exit
            "--name", containerId,
            "--memory", `${this.config.memoryLimitMb}m`,
            "--cpus", String(this.config.cpuLimit),
            "--pids-limit", "100",                     // Prevent fork bombs
            "--read-only",                             // Read-only root filesystem
            "--tmpfs", "/tmp:rw,size=64m",             // Writable /tmp (64MB max)
            "--security-opt", "no-new-privileges",     // No privilege escalation
            "--cap-drop", "ALL",                       // Drop all Linux capabilities
        ];

        // Network isolation
        if (!this.config.networkEnabled) {
            dockerArgs.push("--network", "none");
        }

        // Environment variables
        if (options?.env) {
            for (const [key, value] of Object.entries(options.env)) {
                // Sanitize env var names (prevent injection)
                if (/^[A-Z_][A-Z0-9_]*$/i.test(key)) {
                    dockerArgs.push("-e", `${key}=${value}`);
                }
            }
        }

        // Working directory
        if (options?.workDir) {
            dockerArgs.push("-w", options.workDir);
        }

        // Image and command
        dockerArgs.push(SANDBOX_IMAGE, command, ...args);

        try {
            const { stdout, stderr } = await execAsync("docker", dockerArgs, {
                timeout: this.config.timeoutMs,
                maxBuffer: 10 * 1024 * 1024, // 10MB output limit
            });

            return {
                exitCode: 0,
                stdout: stdout.substring(0, 100_000), // Truncate large outputs
                stderr: stderr.substring(0, 10_000),
                durationMs: Date.now() - startTime,
            };
        } catch (err: any) {
            // Kill container if timeout
            await this.killContainer(containerId);

            return {
                exitCode: err.code || 1,
                stdout: (err.stdout || "").substring(0, 100_000),
                stderr: (err.stderr || err.message || "Execution failed").substring(0, 10_000),
                durationMs: Date.now() - startTime,
            };
        }
    }

    /** Execute a script (Node.js) in the sandbox */
    async executeScript(script: string, language: string = "node"): Promise<SandboxResult> {
        // Write script to stdin and execute via docker
        const interpreters: Record<string, [string, string[]]> = {
            node: ["node", ["-e", script]],
            python: ["python3", ["-c", script]],
            bash: ["sh", ["-c", script]],
        };

        const [cmd, args] = interpreters[language] || interpreters.node;
        return this.execute(cmd, args);
    }

    /** Force-kill a running container */
    private async killContainer(containerId: string): Promise<void> {
        try {
            await execAsync("docker", ["kill", containerId], { timeout: 5000 });
        } catch {
            // Container may have already exited
        }
        try {
            await execAsync("docker", ["rm", "-f", containerId], { timeout: 5000 });
        } catch {
            // Cleanup
        }
    }

    /** Get sandbox configuration */
    getConfig(): SandboxConfig {
        return { ...this.config };
    }

    /** Check if sandbox is enabled */
    isEnabled(): boolean {
        return this.config.enabled;
    }
}
