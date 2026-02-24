/**
 * PromptComposer — Modular system prompt composition (OpenClaw-inspired).
 *
 * Replaces the monolithic buildSystemPrompt() with composable markdown modules
 * and dynamic sections (tools, skills, memory, user preferences).
 */

import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { listSkills } from "../skills/loader.js";

// ─── Types ─────────────────────────────────────────────

export interface PromptContext {
    memoryContext: string;
    skillInstructions: string;
    pluginTools: Record<string, unknown>[];
    userPreferences?: UserPromptPreferences;
    enableThinking?: boolean;
    graphContext?: string;
    knowledgeBaseContext?: string;
    planContext?: string;
    workspaceContext?: string;
    visionEnabled?: boolean;
}

export interface UserPromptPreferences {
    agentName?: string;
    tone?: "formal" | "casual" | "technical";
    language?: string;
    customInstructions?: string;
}

// ─── Composer ──────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODULES_DIR = join(__dirname, "modules");

export class PromptComposer {
    private modulesDir: string;
    private moduleCache = new Map<string, string>();

    constructor(modulesDir?: string) {
        this.modulesDir = modulesDir || DEFAULT_MODULES_DIR;
    }

    /** Build the full system prompt from modules + dynamic context */
    build(context: PromptContext): string {
        const sections: string[] = [];

        // 1. Identity (static)
        const identity = this.loadModule("identity");
        if (context.userPreferences?.agentName) {
            sections.push(identity.replace("Orbis", context.userPreferences.agentName));
        } else {
            sections.push(identity);
        }

        // 2. Capabilities (static)
        sections.push(this.loadModule("capabilities"));

        // 3. Rules (static)
        sections.push(this.loadModule("rules"));

        // 3.2. Security rules (static — prompt injection defense)
        sections.push(this.loadModule("security"));

        // 3.5. Reasoning (conditional — chain-of-thought)
        if (context.enableThinking) {
            sections.push(this.loadModule("reasoning"));
        }

        // 3.6. Vision awareness (conditional — camera active)
        if (context.visionEnabled) {
            sections.push(this.loadModule("vision"));
        }

        // 4. Tools (dynamic)
        const toolsSection = this.buildToolsSection(context.pluginTools);
        if (toolsSection) sections.push(toolsSection);

        // 5. Skills (dynamic)
        const skillsSection = this.buildSkillsSection(context.skillInstructions);
        if (skillsSection) sections.push(skillsSection);

        // 6. User preferences (dynamic)
        const userSection = this.buildUserSection(context.userPreferences);
        if (userSection) sections.push(userSection);

        // 7. Memory (dynamic)
        if (context.memoryContext.trim()) {
            sections.push(context.memoryContext);
        }

        // 7.5. Knowledge Graph (dynamic)
        if (context.graphContext?.trim()) {
            sections.push(context.graphContext);
        }

        // 7.6. Knowledge Base (user-uploaded documents)
        if (context.knowledgeBaseContext?.trim()) {
            sections.push(this.loadModule("knowledge-base"));
            sections.push(context.knowledgeBaseContext);
        }

        // 7.7. Task Plan (dynamic — autonomous planning)
        if (context.planContext?.trim()) {
            sections.push(this.loadModule("planning"));
            sections.push(context.planContext);
        }

        // 7.9. Workspace Intelligence (cross-user learning)
        if (context.workspaceContext?.trim()) {
            sections.push(context.workspaceContext);
        }

        // 8. Date and time context
        const now = new Date();
        const hour = now.getHours();
        const timeOfDay = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
        const timeStr = now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
        sections.push(`Current date and time: ${now.toISOString().split("T")[0]} ${timeStr} (${timeOfDay}). If this is the first message in the conversation, greet accordingly.`);

        return sections.filter(s => s.trim()).join("\n\n");
    }

    /** Load a markdown module from disk (cached) */
    private loadModule(name: string): string {
        const cached = this.moduleCache.get(name);
        if (cached !== undefined) return cached;

        const filePath = join(this.modulesDir, `${name}.md`);
        if (!existsSync(filePath)) {
            console.warn(`[PROMPT] Module "${name}" not found at ${filePath}`);
            this.moduleCache.set(name, "");
            return "";
        }

        const content = readFileSync(filePath, "utf-8").trim();
        this.moduleCache.set(name, content);
        return content;
    }

    /** Clear module cache (for hot-reload) */
    clearCache(): void {
        this.moduleCache.clear();
    }

    /** Build tools summary — LLM already sees full schemas via the tools API parameter */
    private buildToolsSection(pluginTools: Record<string, unknown>[]): string {
        if (pluginTools.length === 0) return "";
        const toolNames = pluginTools.map((t) => t.name as string);
        return `## Available Tools\nYou have ${toolNames.length} tools available: ${toolNames.join(", ")}.\nUse tools proactively to help the user. Execute tasks rather than just explaining how.`;
    }

    /** Build skills list + loaded skill instructions */
    private buildSkillsSection(skillInstructions: string): string {
        const skills = listSkills();
        const parts: string[] = [];

        if (skills.length > 0) {
            parts.push(
                `## Available Skills\nYou can load detailed instructions for these skills using the load_skill tool:\n` +
                skills.map(s => `- **${s.slug}**: ${s.description}`).join("\n"),
            );
        }

        if (skillInstructions) {
            parts.push(
                `## Active Skill Instructions\nFollow these instructions carefully:\n${skillInstructions}`,
            );
        }

        return parts.join("\n\n");
    }

    /** Build user preferences section */
    private buildUserSection(prefs?: UserPromptPreferences): string {
        if (!prefs) return "";

        const lines: string[] = ["## User Preferences"];
        if (prefs.tone) lines.push(`- Communication tone: ${prefs.tone}`);
        if (prefs.language) lines.push(`- Respond in: ${prefs.language}`);
        if (prefs.customInstructions) lines.push(`- Custom instructions: ${prefs.customInstructions}`);

        return lines.length > 1 ? lines.join("\n") : "";
    }
}
