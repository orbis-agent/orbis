/**
 * Code Plugin — Project creation, file management, and shell execution.
 *
 * Gives the agent the power to create full applications:
 * - Scaffold projects (React, Next.js, Express, Vite, Astro, Node)
 * - Write/read files in project directories
 * - Execute shell commands (npm, git, tsc, etc.)
 * - List project structures
 *
 * Security:
 * - All operations confined to a workspace directory
 * - Path traversal prevention (resolve + boundary check)
 * - Command allowlist (only dev tools permitted)
 * - Dangerous pattern blocklist (no rm -rf /, sudo, etc.)
 * - Timeouts and output limits
 * - Sanitized environment (no host secrets leak)
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile, readFile, readdir, stat } from "node:fs/promises";
import { join, resolve, relative, basename, sep } from "node:path";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

const execAsync = promisify(execFile);

// ─── Configuration ───────────────────────────────────────

let WORKSPACE_DIR = join(homedir(), "orbis-projects");
const COMMAND_TIMEOUT = 120_000;  // 2 minutes for most commands
const INIT_TIMEOUT = 300_000;     // 5 minutes for project scaffolding (npm install)
const MAX_STDOUT = 100_000;       // 100KB
const MAX_STDERR = 10_000;        // 10KB

// Directories to skip when listing files
const SKIP_DIRS = new Set([
    "node_modules", ".git", "dist", "build", ".next", ".nuxt",
    ".output", ".cache", ".turbo", ".vercel", "__pycache__",
    ".venv", "venv", "target", "coverage",
]);

// ─── Security ────────────────────────────────────────────

// Commands allowed to execute
const ALLOWED_COMMANDS = new Set([
    "npm", "npx", "node", "git", "pnpm", "yarn", "bun",
    "tsc", "eslint", "prettier", "vitest", "jest", "tsx",
    "cat", "ls", "mkdir", "cp", "mv", "echo", "touch",
    "chmod", "pwd", "which", "env", "wc", "sort", "head",
    "tail", "grep", "find", "tree", "curl", "wget",
    "python3", "python", "pip", "pip3",
    "cargo", "rustc",
    "go", "deno",
]);

// Patterns that are NEVER allowed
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
    /ANTHROPIC_API_KEY|OPENAI_API_KEY|JWT_SECRET/, // secret env vars
];

function validateProjectName(name: string): string | null {
    if (!name || name.length < 1 || name.length > 100) {
        return "Project name must be 1-100 characters";
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) {
        return "Project name must start with a letter/number and contain only letters, numbers, dots, hyphens, underscores";
    }
    if (name === "." || name === ".." || name.includes("..")) {
        return "Invalid project name";
    }
    return null;
}

function resolveSafePath(projectName: string, filePath?: string): { safe: true; resolved: string } | { safe: false; error: string } {
    const projectDir = resolve(WORKSPACE_DIR, projectName);

    // Ensure project dir is within workspace
    if (!projectDir.startsWith(resolve(WORKSPACE_DIR) + sep) && projectDir !== resolve(WORKSPACE_DIR)) {
        return { safe: false, error: "Path escapes workspace" };
    }

    if (!filePath) {
        return { safe: true, resolved: projectDir };
    }

    const fullPath = resolve(projectDir, filePath);
    if (!fullPath.startsWith(projectDir + sep) && fullPath !== projectDir) {
        return { safe: false, error: "Path escapes project directory" };
    }

    return { safe: true, resolved: fullPath };
}

function validateCommand(command: string): string | null {
    // Check dangerous patterns
    for (const pattern of DANGEROUS_PATTERNS) {
        if (pattern.test(command)) {
            return `Command blocked: matches dangerous pattern`;
        }
    }

    // Extract base command (first word, handle paths like /usr/bin/npm)
    const parts = command.trim().split(/\s+/);
    const baseCmd = basename(parts[0]);

    if (!ALLOWED_COMMANDS.has(baseCmd)) {
        return `Command "${baseCmd}" is not in the allowlist. Allowed: ${[...ALLOWED_COMMANDS].sort().join(", ")}`;
    }

    return null;
}

function getSafeEnv(): Record<string, string> {
    return {
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
        HOME: homedir(),
        NODE_ENV: "development",
        LANG: process.env.LANG || "en_US.UTF-8",
        TERM: "xterm-256color",
        // npm needs these
        npm_config_yes: "true",      // Auto-confirm npm prompts
        npm_config_fund: "false",    // No funding messages
        npm_config_audit: "false",   // No audit on install
    };
}

// ─── File Tree Builder ───────────────────────────────────

interface FileEntry {
    name: string;
    type: "file" | "directory";
    size?: number;
    children?: FileEntry[];
}

async function buildFileTree(dirPath: string, depth: number = 0, maxDepth: number = 4): Promise<FileEntry[]> {
    if (depth >= maxDepth) return [];

    const entries: FileEntry[] = [];
    try {
        const items = await readdir(dirPath, { withFileTypes: true });

        for (const item of items) {
            if (SKIP_DIRS.has(item.name)) continue;
            if (item.name.startsWith(".") && depth > 0) continue; // Skip hidden files except root

            const fullPath = join(dirPath, item.name);

            if (item.isDirectory()) {
                const children = await buildFileTree(fullPath, depth + 1, maxDepth);
                entries.push({ name: item.name, type: "directory", children });
            } else {
                const s = await stat(fullPath).catch(() => null);
                entries.push({ name: item.name, type: "file", size: s?.size });
            }
        }
    } catch { /* directory doesn't exist or not readable */ }

    return entries.sort((a, b) => {
        if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
        return a.name.localeCompare(b.name);
    });
}

// ─── Shell Execution ─────────────────────────────────────

interface ExecResult {
    stdout: string;
    stderr: string;
    exitCode: number;
    durationMs: number;
}

async function execInProject(projectDir: string, command: string, timeout: number): Promise<ExecResult> {
    const startTime = Date.now();

    return new Promise<ExecResult>((resolvePromise) => {
        const child = spawn("sh", ["-c", command], {
            cwd: projectDir,
            env: getSafeEnv(),
            timeout,
            stdio: ["ignore", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";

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

        child.on("close", (code) => {
            resolvePromise({
                stdout: stdout.substring(0, MAX_STDOUT),
                stderr: stderr.substring(0, MAX_STDERR),
                exitCode: code ?? 1,
                durationMs: Date.now() - startTime,
            });
        });

        child.on("error", (err) => {
            resolvePromise({
                stdout: "",
                stderr: err.message,
                exitCode: 1,
                durationMs: Date.now() - startTime,
            });
        });
    });
}

// ─── Framework Scaffolding Commands ──────────────────────

function getScaffoldCommand(framework: string, name: string, typescript: boolean): string | null {
    const ts = typescript;
    switch (framework) {
        case "react":
            return `npm create vite@latest ${name} -- --template ${ts ? "react-ts" : "react"}`;
        case "vue":
            return `npm create vite@latest ${name} -- --template ${ts ? "vue-ts" : "vue"}`;
        case "svelte":
            return `npm create vite@latest ${name} -- --template ${ts ? "svelte-ts" : "svelte"}`;
        case "vite":
            return `npm create vite@latest ${name} -- --template ${ts ? "vanilla-ts" : "vanilla"}`;
        case "nextjs":
            return `npx create-next-app@latest ${name} ${ts ? "--typescript" : "--js"} --eslint --app --src-dir --no-tailwind --import-alias "@/*"`;
        case "astro":
            return `npm create astro@latest ${name} -- --template basics ${ts ? "--typescript strict" : ""}`;
        case "express":
            // No official scaffolding — we'll create it manually
            return null;
        case "node":
            // Plain Node.js project — manual
            return null;
        default:
            return null;
    }
}

async function scaffoldManualProject(
    projectDir: string,
    framework: string,
    name: string,
    typescript: boolean,
): Promise<ExecResult> {
    await mkdir(projectDir, { recursive: true });

    if (framework === "express") {
        // Create Express project manually
        const ext = typescript ? "ts" : "js";
        const packageJson = {
            name,
            version: "1.0.0",
            type: "module",
            scripts: {
                dev: typescript ? "tsx watch src/index.ts" : "node --watch src/index.js",
                build: typescript ? "tsc" : "echo 'No build step'",
                start: typescript ? "node dist/index.js" : "node src/index.js",
            },
            dependencies: { express: "^4.21.0" },
            devDependencies: typescript
                ? { typescript: "^5.6.0", tsx: "^4.19.0", "@types/express": "^5.0.0", "@types/node": "^22.0.0" }
                : {},
        };

        await writeFile(join(projectDir, "package.json"), JSON.stringify(packageJson, null, 2));

        await mkdir(join(projectDir, "src"), { recursive: true });
        const serverCode = typescript
            ? `import express from "express";\n\nconst app = express();\nconst PORT = parseInt(process.env.PORT || "3000", 10);\n\napp.use(express.json());\n\napp.get("/", (_req, res) => {\n    res.json({ message: "Hello from ${name}!" });\n});\n\napp.listen(PORT, () => {\n    console.log(\`Server running on http://localhost:\${PORT}\`);\n});\n`
            : `import express from "express";\n\nconst app = express();\nconst PORT = parseInt(process.env.PORT || "3000", 10);\n\napp.use(express.json());\n\napp.get("/", (req, res) => {\n    res.json({ message: "Hello from ${name}!" });\n});\n\napp.listen(PORT, () => {\n    console.log(\`Server running on http://localhost:\${PORT}\`);\n});\n`;
        await writeFile(join(projectDir, `src/index.${ext}`), serverCode);

        if (typescript) {
            const tsconfig = {
                compilerOptions: {
                    target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext",
                    outDir: "./dist", rootDir: "./src",
                    strict: true, esModuleInterop: true, skipLibCheck: true,
                    forceConsistentCasingInFileNames: true, declaration: true, sourceMap: true,
                },
                include: ["src/**/*"],
            };
            await writeFile(join(projectDir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));
        }

        // Install dependencies
        return execInProject(projectDir, "npm install", INIT_TIMEOUT);
    }

    if (framework === "node") {
        const ext = typescript ? "ts" : "js";
        const packageJson = {
            name,
            version: "1.0.0",
            type: "module",
            scripts: {
                dev: typescript ? "tsx watch src/index.ts" : "node --watch src/index.js",
                build: typescript ? "tsc" : "echo 'No build step'",
                start: typescript ? "node dist/index.js" : "node src/index.js",
            },
            devDependencies: typescript
                ? { typescript: "^5.6.0", tsx: "^4.19.0", "@types/node": "^22.0.0" }
                : {},
        };

        await writeFile(join(projectDir, "package.json"), JSON.stringify(packageJson, null, 2));

        await mkdir(join(projectDir, "src"), { recursive: true });
        await writeFile(
            join(projectDir, `src/index.${ext}`),
            `console.log("Hello from ${name}!");\n`,
        );

        if (typescript) {
            const tsconfig = {
                compilerOptions: {
                    target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext",
                    outDir: "./dist", rootDir: "./src",
                    strict: true, esModuleInterop: true, skipLibCheck: true,
                },
                include: ["src/**/*"],
            };
            await writeFile(join(projectDir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));
        }

        return execInProject(projectDir, "npm install", INIT_TIMEOUT);
    }

    return { stdout: "", stderr: `Unknown framework: ${framework}`, exitCode: 1, durationMs: 0 };
}

// ─── Tool Definitions ────────────────────────────────────

const tools: ToolDefinition[] = [
    {
        name: "code_project_init",
        description: "Create a new project using a framework template. Scaffolds the full project structure, installs dependencies, and returns the file tree. Available frameworks: react, vue, svelte, vite, nextjs, astro, express, node.",
        category: "automation",
        riskLevel: "high",
        cost: 10,
        parameters: [
            { name: "name", type: "string", description: "Project name (kebab-case, e.g., 'my-todo-app')", required: true },
            { name: "framework", type: "string", description: "Framework to use", required: true, enum: ["react", "vue", "svelte", "vite", "nextjs", "astro", "express", "node"] },
            { name: "typescript", type: "boolean", description: "Use TypeScript (default: true)", required: false },
        ],
    },
    {
        name: "code_write_file",
        description: "Write or overwrite a file in a project. Creates intermediate directories automatically. Use this to create components, pages, styles, configs, or any project file.",
        category: "automation",
        riskLevel: "medium",
        cost: 2,
        parameters: [
            { name: "project", type: "string", description: "Project name", required: true },
            { name: "file_path", type: "string", description: "Relative file path within the project (e.g., 'src/components/Header.tsx')", required: true },
            { name: "content", type: "string", description: "File content to write", required: true },
        ],
    },
    {
        name: "code_read_file",
        description: "Read the contents of a file from a project in the workspace.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "project", type: "string", description: "Project name", required: true },
            { name: "file_path", type: "string", description: "Relative file path within the project", required: true },
        ],
    },
    {
        name: "code_list_files",
        description: "List the file structure of a project. Shows directories and files as a tree, excluding node_modules, .git, dist, etc.",
        category: "automation",
        riskLevel: "low",
        cost: 0,
        parameters: [
            { name: "project", type: "string", description: "Project name", required: true },
            { name: "path", type: "string", description: "Subdirectory to list (optional, defaults to project root)", required: false },
        ],
    },
    {
        name: "code_shell_exec",
        description: "Execute a shell command inside a project directory. Only development tools are allowed (npm, npx, node, git, tsc, etc.). Use for installing packages, running builds, executing tests, or any dev workflow. Returns stdout, stderr, and exit code.",
        category: "automation",
        riskLevel: "high",
        cost: 5,
        parameters: [
            { name: "project", type: "string", description: "Project name (command runs inside this project directory)", required: true },
            { name: "command", type: "string", description: "Shell command to execute (e.g., 'npm install axios', 'npm run build', 'git init')", required: true },
        ],
    },
    {
        name: "code_project_list",
        description: "List all projects in the workspace directory.",
        category: "automation",
        riskLevel: "low",
        cost: 0,
        parameters: [],
    },
];

// ─── Plugin ──────────────────────────────────────────────

const plugin: OrbisPlugin = {
    name: "code",
    version: "0.1.0",
    description: "Project creation, code generation, and shell execution for building full applications",
    tools,

    async initialize(config: Record<string, unknown>) {
        const dir = (config.workspaceDir as string) || process.env.CODE_WORKSPACE_DIR;
        if (dir) {
            WORKSPACE_DIR = resolve(dir.replace(/^~/, homedir()));
        }
        await mkdir(WORKSPACE_DIR, { recursive: true });
        console.log(`[code] Workspace: ${WORKSPACE_DIR}`);
    },

    async execute(toolName: string, params: Record<string, unknown>, _context: ToolContext): Promise<ToolResult> {
        try {
            switch (toolName) {
                case "code_project_init": {
                    const name = params.name as string;
                    const framework = params.framework as string;
                    const typescript = params.typescript !== false; // default true

                    const nameErr = validateProjectName(name);
                    if (nameErr) return { success: false, error: nameErr };

                    const pathResult = resolveSafePath(name);
                    if (!pathResult.safe) return { success: false, error: pathResult.error };
                    const projectDir = pathResult.resolved;

                    if (existsSync(projectDir)) {
                        return { success: false, error: `Project "${name}" already exists at ${projectDir}` };
                    }

                    const scaffoldCmd = getScaffoldCommand(framework, name, typescript);
                    let execResult: ExecResult;

                    if (scaffoldCmd) {
                        // Framework has an official CLI scaffolder
                        await mkdir(WORKSPACE_DIR, { recursive: true });
                        execResult = await execInProject(WORKSPACE_DIR, scaffoldCmd, INIT_TIMEOUT);

                        if (execResult.exitCode !== 0) {
                            return {
                                success: false,
                                error: `Scaffolding failed: ${execResult.stderr || execResult.stdout}`,
                            };
                        }

                        // Install dependencies if not already done by the scaffolder
                        if (existsSync(join(projectDir, "package.json")) && !existsSync(join(projectDir, "node_modules"))) {
                            const installResult = await execInProject(projectDir, "npm install", INIT_TIMEOUT);
                            if (installResult.exitCode !== 0) {
                                // Non-fatal: project was created but deps failed
                                execResult.stderr += `\n[Warning] npm install failed: ${installResult.stderr}`;
                            }
                        }
                    } else {
                        // Manual scaffolding (express, node)
                        execResult = await scaffoldManualProject(projectDir, framework, name, typescript);
                    }

                    // Build file tree
                    const files = await buildFileTree(projectDir);

                    return {
                        success: true,
                        data: {
                            name,
                            framework,
                            typescript,
                            path: projectDir,
                            files,
                            message: `Project "${name}" created with ${framework}${typescript ? " + TypeScript" : ""}. Path: ${projectDir}`,
                            hint: `Use code_write_file to add/modify files, code_shell_exec to run commands.`,
                        },
                    };
                }

                case "code_write_file": {
                    const project = params.project as string;
                    const filePath = params.file_path as string;
                    const content = params.content as string;

                    const pathResult = resolveSafePath(project, filePath);
                    if (!pathResult.safe) return { success: false, error: pathResult.error };

                    // Create parent directories
                    const dir = resolve(pathResult.resolved, "..");
                    await mkdir(dir, { recursive: true });

                    await writeFile(pathResult.resolved, content, "utf-8");

                    return {
                        success: true,
                        data: {
                            path: pathResult.resolved,
                            relativePath: filePath,
                            size: Buffer.byteLength(content, "utf-8"),
                            message: `Written: ${filePath} (${Buffer.byteLength(content, "utf-8")} bytes)`,
                        },
                    };
                }

                case "code_read_file": {
                    const project = params.project as string;
                    const filePath = params.file_path as string;

                    const pathResult = resolveSafePath(project, filePath);
                    if (!pathResult.safe) return { success: false, error: pathResult.error };

                    try {
                        const content = await readFile(pathResult.resolved, "utf-8");
                        return {
                            success: true,
                            data: {
                                path: filePath,
                                content,
                                size: Buffer.byteLength(content, "utf-8"),
                            },
                        };
                    } catch {
                        return { success: false, error: `File not found: ${filePath}` };
                    }
                }

                case "code_list_files": {
                    const project = params.project as string;
                    const subPath = params.path as string | undefined;

                    const pathResult = resolveSafePath(project, subPath);
                    if (!pathResult.safe) return { success: false, error: pathResult.error };

                    if (!existsSync(pathResult.resolved)) {
                        return { success: false, error: `Project or path not found: ${project}${subPath ? "/" + subPath : ""}` };
                    }

                    const files = await buildFileTree(pathResult.resolved);

                    return {
                        success: true,
                        data: {
                            project,
                            path: subPath || "/",
                            files,
                        },
                    };
                }

                case "code_shell_exec": {
                    const project = params.project as string;
                    const command = params.command as string;

                    const pathResult = resolveSafePath(project);
                    if (!pathResult.safe) return { success: false, error: pathResult.error };

                    if (!existsSync(pathResult.resolved)) {
                        return { success: false, error: `Project "${project}" not found. Use code_project_init or code_project_list.` };
                    }

                    const cmdErr = validateCommand(command);
                    if (cmdErr) return { success: false, error: cmdErr };

                    const result = await execInProject(pathResult.resolved, command, COMMAND_TIMEOUT);

                    return {
                        success: result.exitCode === 0,
                        data: {
                            command,
                            exitCode: result.exitCode,
                            stdout: result.stdout,
                            stderr: result.stderr,
                            durationMs: result.durationMs,
                        },
                        error: result.exitCode !== 0
                            ? `Command exited with code ${result.exitCode}: ${result.stderr || result.stdout}`
                            : undefined,
                    };
                }

                case "code_project_list": {
                    if (!existsSync(WORKSPACE_DIR)) {
                        return { success: true, data: { projects: [], count: 0, workspace: WORKSPACE_DIR } };
                    }

                    const entries = await readdir(WORKSPACE_DIR, { withFileTypes: true });
                    const projects: Array<{ name: string; hasPackageJson: boolean; framework?: string }> = [];

                    for (const entry of entries) {
                        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
                        const projPath = join(WORKSPACE_DIR, entry.name);
                        const hasPkg = existsSync(join(projPath, "package.json"));

                        let framework: string | undefined;
                        if (hasPkg) {
                            try {
                                const pkg = JSON.parse(await readFile(join(projPath, "package.json"), "utf-8"));
                                const deps = { ...pkg.dependencies, ...pkg.devDependencies };
                                if (deps.next) framework = "nextjs";
                                else if (deps.react) framework = "react";
                                else if (deps.vue) framework = "vue";
                                else if (deps.svelte) framework = "svelte";
                                else if (deps.astro) framework = "astro";
                                else if (deps.express) framework = "express";
                                else framework = "node";
                            } catch { /* ignore */ }
                        }

                        projects.push({ name: entry.name, hasPackageJson: hasPkg, framework });
                    }

                    return {
                        success: true,
                        data: {
                            projects,
                            count: projects.length,
                            workspace: WORKSPACE_DIR,
                        },
                    };
                }

                default:
                    return { success: false, error: `Unknown tool: ${toolName}` };
            }
        } catch (err) {
            return { success: false, error: `Code plugin error: ${(err as Error).message}` };
        }
    },
};

export default plugin;
