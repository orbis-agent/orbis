/**
 * SkillForge — Self-generating tools.
 *
 * When no existing tool matches a user's request, the agent can
 * auto-generate a tool implementation as a sandboxed script.
 * Generated scripts are validated, stored, and available for future use.
 *
 * - 1 LLM call for tool generation (max 1024 tokens, temp 0.2)
 * - Static analysis validates scripts before execution
 * - Scripts run through existing SkillScriptRunner sandbox
 * - Generated tools persist in forged_skills table
 */

import type { CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { DatabaseClient } from "../db/client.js";
import { truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";

/** Patterns that are forbidden in generated scripts */
const FORBIDDEN_PATTERNS = [
    /\brequire\s*\(/,           // CommonJS require
    /\bimport\s+.*from\s+/,    // ES imports (must use provided APIs only)
    /\bprocess\.env\b/,         // Environment access
    /\bprocess\.exit\b/,        // Process termination
    /\bchild_process\b/,        // Shell execution
    /\bfs\b\.\w+/,             // Filesystem access
    /\beval\s*\(/,             // Dynamic code execution
    /\bFunction\s*\(/,         // Dynamic function creation
    /\bfetch\s*\(\s*(['"`])/,  // Network calls (allowed only via provided context)
    /\bglobalThis\b/,          // Global scope access
    /\b__dirname\b/,           // Path traversal
    /\b__filename\b/,          // Path traversal
];

interface ForgedSkill {
    name: string;
    description: string;
    scriptContent: string;
    parameters: Array<{ name: string; type: string; description: string; required: boolean }>;
}

export class SkillForge {
    constructor(
        private provider: LLMProvider,
        private db: DatabaseClient,
        private config: CognitionConfig,
    ) {}

    /**
     * Determine whether to forge a new tool for this request.
     * Returns true if the request implies an action and no tool matches.
     */
    shouldForge(userRequest: string, availableTools: string[]): boolean {
        if (!this.config.enablePlanning) return false; // Shares planning flag

        const lower = userRequest.toLowerCase();

        // Check if user explicitly asks for a new capability
        const explicitPatterns = [
            /\bcan you (?:create|make|build|generate)\b.*\btool\b/i,
            /\bi need a (?:tool|script|function)\b/i,
            /\bis there a way to\b/i,
        ];
        for (const pattern of explicitPatterns) {
            if (pattern.test(lower)) return true;
        }

        return false;
    }

    /**
     * Forge a tool from a detected need (called by ToolNeedDetector).
     * Bypasses the explicit-request check in shouldForge().
     */
    async forgeFromNeed(userId: string, description: string): Promise<ForgedSkill | null> {
        if (!this.config.enablePlanning) return null;
        return this.forge(userId, description);
    }

    /**
     * Generate a tool implementation for a given description.
     * Returns null if generation fails or the script is unsafe.
     */
    async forge(
        userId: string,
        description: string,
    ): Promise<ForgedSkill | null> {
        try {
            // Check if we already have this forged skill
            const existing = await this.findExisting(userId, description);
            if (existing) return existing;

            const result = await this.generateScript(description);
            if (!result) return null;

            // Validate the generated script
            const issues = this.validate(result.scriptContent);
            if (issues.length > 0) {
                console.warn("[SKILLFORGE] Generated script failed validation:", issues);
                return null;
            }

            // Store the forged skill
            await this.store(userId, result);

            return result;
        } catch (err) {
            console.error("[SKILLFORGE] Forge failed:", (err as Error).message);
            return null;
        }
    }

    /**
     * Validate a generated script for security issues.
     * Returns an array of issues found (empty = safe).
     */
    validate(scriptContent: string): string[] {
        const issues: string[] = [];

        for (const pattern of FORBIDDEN_PATTERNS) {
            if (pattern.test(scriptContent)) {
                issues.push(`Forbidden pattern: ${pattern.source}`);
            }
        }

        // Check for excessive length (likely confused output)
        if (scriptContent.length > 5000) {
            issues.push("Script too long (max 5000 chars)");
        }

        // Must contain the expected output format
        if (!scriptContent.includes("JSON.stringify")) {
            issues.push("Script must output JSON via JSON.stringify");
        }

        return issues;
    }

    /**
     * List all forged skills for a user.
     */
    async listForged(userId: string): Promise<ForgedSkill[]> {
        const result = await this.db.query(
            `SELECT name, description, script_content, parameters
             FROM forged_skills WHERE user_id = $1 ORDER BY use_count DESC`,
            [userId],
        );

        return result.rows.map((r: any) => ({
            name: r.name,
            description: r.description,
            scriptContent: r.script_content,
            parameters: r.parameters || [],
        }));
    }

    /** Generate a script via LLM */
    private async generateScript(description: string): Promise<ForgedSkill | null> {
        const prompt = loadPromptTemplate("tool-generation", {
            description: truncate(description, 500),
        });

        const options: ChatOptions = {
            maxTokens: 1024,
            temperature: 0.2,
            system: "You are a tool generator. Output only valid JSON. Generate safe, sandboxed JavaScript scripts.",
        };

        const response = await this.provider.chat(
            [{ role: "user", content: prompt }],
            options,
        );

        const text = response.content
            .filter(b => b.type === "text")
            .map(b => b.text || "")
            .join("");

        try {
            return JSON.parse(text) as ForgedSkill;
        } catch {
            console.warn("[SKILLFORGE] Failed to parse LLM response as JSON");
            return null;
        }
    }

    /** Find an existing forged skill that matches */
    private async findExisting(userId: string, description: string): Promise<ForgedSkill | null> {
        const result = await this.db.query(
            `SELECT name, description, script_content, parameters
             FROM forged_skills
             WHERE user_id = $1 AND description ILIKE $2
             LIMIT 1`,
            [userId, `%${description.substring(0, 50)}%`],
        );

        if (result.rows.length === 0) return null;

        const row = result.rows[0];
        // Bump use count
        await this.db.query(
            `UPDATE forged_skills SET use_count = use_count + 1, updated_at = NOW()
             WHERE user_id = $1 AND name = $2`,
            [userId, row.name],
        );

        return {
            name: row.name,
            description: row.description,
            scriptContent: row.script_content,
            parameters: row.parameters || [],
        };
    }

    /** Store a forged skill */
    private async store(userId: string, skill: ForgedSkill): Promise<void> {
        await this.db.query(
            `INSERT INTO forged_skills (user_id, name, description, script_content, parameters, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
             ON CONFLICT (user_id, name) DO UPDATE SET
                 description = $3, script_content = $4, parameters = $5, updated_at = NOW()`,
            [userId, skill.name, skill.description, skill.scriptContent, JSON.stringify(skill.parameters)],
        );
    }
}
