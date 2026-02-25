/**
 * AutoSkillDetector — Detects repeated tool patterns and auto-creates reusable skills.
 *
 * Runs as fire-and-forget after each turn (like SelfEvaluator and ReflectionEngine).
 * When a tool sequence is detected 3+ times in 7 days, generates a markdown skill
 * and saves it to the skills directory for future use.
 *
 * - 1 LLM call for skill generation (max 512 tokens, temp 0.2)
 * - Guards: min 2 tools, min 3 repetitions, max 1 auto-skill per session
 * - Skills saved as .md files (same format as hand-written skills)
 */

import { writeFileSync, existsSync } from "fs";
import type { CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { DatabaseClient } from "../db/client.js";
import type { ToolCallRecord } from "./evaluator.js";
import { truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";
import { listSkills, getSkillsDirectory } from "../skills/loader.js";
import { join } from "path";

/** Track which sessions already created an auto-skill this turn */
const sessionCooldown = new Set<string>();

export class AutoSkillDetector {
    constructor(
        private provider: LLMProvider,
        private db: DatabaseClient,
        private config: CognitionConfig,
    ) {}

    /**
     * Analyze the current turn's tool usage and potentially auto-create a skill.
     * Designed to run fire-and-forget after each response.
     */
    async analyzeAndForge(
        userId: string,
        sessionId: string,
        userMessage: string,
        toolCalls: ToolCallRecord[],
    ): Promise<void> {
        if (!this.config.enableAutoSkills || !this.config.enablePlanning) return;

        // Need at least 2 tool calls to form a pattern
        const toolSequence = toolCalls.map(tc => tc.name);
        if (toolSequence.length < 2) return;

        // Max 1 auto-skill per session to prevent spam
        if (sessionCooldown.has(sessionId)) return;

        try {
            // Check if this tool pattern has been seen before
            const pattern = await this.findRepeatedPattern(userId, toolSequence);
            if (!pattern) return;

            // Check if a skill already covers these tools
            if (this.skillAlreadyExists(toolSequence)) return;

            // Generate and save the skill
            const skill = await this.generateSkill(
                userMessage,
                toolSequence,
                pattern.count,
                pattern.avgScore,
            );
            if (!skill) return;

            await this.saveSkill(skill.slug, skill.content);
            sessionCooldown.add(sessionId);

            // Track in forged_skills for analytics
            await this.db.query(
                `INSERT INTO forged_skills (user_id, name, description, script_content, parameters, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, '[]'::jsonb, NOW(), NOW())
                 ON CONFLICT (user_id, name) DO NOTHING`,
                [userId, `auto_${skill.slug}`, skill.description, `[auto-generated skill from ${pattern.count}x pattern]`],
            ).catch(() => { /* ignore duplicate */ });

            console.log(`[AUTOSKILL] Created skill "${skill.slug}" from ${pattern.count}x pattern: ${toolSequence.join(" → ")}`);
        } catch (err) {
            console.warn("[AUTOSKILL] Analysis failed:", (err as Error).message);
        }
    }

    /**
     * Check if this tool sequence appears 3+ times in the last 7 days.
     */
    private async findRepeatedPattern(
        userId: string,
        toolSequence: string[],
    ): Promise<{ count: number; avgScore: number } | null> {
        // Find performance logs where the tools_used array contains our sequence
        const result = await this.db.query(
            `SELECT COUNT(*) as occurrences, AVG(score) as avg_score
             FROM performance_log
             WHERE user_id = $1
               AND created_at > NOW() - INTERVAL '7 days'
               AND tools_used @> $2`,
            [userId, toolSequence],
        );

        const count = parseInt(result.rows[0]?.occurrences || "0");
        const avgScore = parseFloat(result.rows[0]?.avg_score || "0");

        if (count < 3) return null;

        return { count, avgScore };
    }

    /**
     * Check if an existing skill already covers this tool sequence.
     */
    private skillAlreadyExists(toolSequence: string[]): boolean {
        const existing = listSkills();
        const seqSet = new Set(toolSequence);

        for (const skill of existing) {
            // If skill name contains "auto-" prefix, it was auto-generated
            // Check tool overlap — if >70% of tools match, consider it a duplicate
            if (skill.slug.startsWith("auto-")) {
                // We can't easily check the tools from listSkills() since it
                // only returns slug/name/description. Use name heuristic.
                const nameTokens = skill.slug.split("-");
                const overlap = nameTokens.filter(t =>
                    toolSequence.some(tool => tool.toLowerCase().includes(t)),
                ).length;
                if (overlap >= 2) return true;
            }
        }

        return false;
    }

    /**
     * Generate a skill markdown via LLM.
     */
    private async generateSkill(
        userMessage: string,
        toolSequence: string[],
        count: number,
        avgScore: number,
    ): Promise<{ slug: string; description: string; content: string } | null> {
        const prompt = loadPromptTemplate("auto-skill-analysis", {
            tool_sequence: toolSequence.join(" → "),
            count: String(count),
            avg_score: avgScore.toFixed(2),
            user_message: truncate(userMessage, 200),
        });

        const options: ChatOptions = {
            maxTokens: 512,
            temperature: 0.2,
            system: "You are a skill generator. Output only valid JSON.",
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
            const parsed = JSON.parse(text) as {
                slug: string;
                name: string;
                description: string;
                tools: string[];
                instructions: string;
            };

            // Validate slug format
            if (!/^[a-z0-9-]+$/.test(parsed.slug)) return null;

            // Build skill markdown
            const content = [
                "---",
                `name: "${parsed.name}"`,
                `description: "${parsed.description}"`,
                `tools: ${JSON.stringify(parsed.tools)}`,
                "---",
                "",
                parsed.instructions,
            ].join("\n");

            return {
                slug: `auto-${parsed.slug}`,
                description: parsed.description,
                content,
            };
        } catch {
            console.warn("[AUTOSKILL] Failed to parse LLM response");
            return null;
        }
    }

    /**
     * Save skill to the skills directory.
     */
    private async saveSkill(slug: string, content: string): Promise<void> {
        const skillsDir = getSkillsDirectory();
        const filePath = join(skillsDir, `${slug}.md`);

        if (existsSync(filePath)) {
            console.log(`[AUTOSKILL] Skill "${slug}" already exists on disk, skipping`);
            return;
        }

        writeFileSync(filePath, content, "utf-8");
    }
}
