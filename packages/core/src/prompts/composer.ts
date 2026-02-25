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
import type { PromptGenome, ActiveAlleles, GenomeSelectionContext } from "../genome/prompt-genome.js";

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
    learnedBehaviors?: string;
    visionEnabled?: boolean;
    /** Genome selection context — model + task type for contextual allele selection */
    genomeContext?: GenomeSelectionContext;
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
    private genome?: PromptGenome;

    constructor(modulesDir?: string, genome?: PromptGenome) {
        this.modulesDir = modulesDir || DEFAULT_MODULES_DIR;
        this.genome = genome;
    }

    /** Build the full system prompt from modules + dynamic context.
     *  Returns [prompt, activeAlleles] — activeAlleles tracks which genome variants were used. */
    async build(context: PromptContext): Promise<[string, ActiveAlleles]> {
        const sections: string[] = [];
        const activeAlleles: ActiveAlleles = new Map();

        const genomeCtx = context.genomeContext;

        // 1. Identity (static or genome-evolved)
        const identity = await this.loadModuleWithGenome("identity", activeAlleles, genomeCtx);
        if (context.userPreferences?.agentName) {
            sections.push(identity.replace("Orbis", context.userPreferences.agentName));
        } else {
            sections.push(identity);
        }

        // 2. Capabilities (static or genome-evolved)
        sections.push(await this.loadModuleWithGenome("capabilities", activeAlleles, genomeCtx));

        // 3. Rules (static or genome-evolved)
        sections.push(await this.loadModuleWithGenome("rules", activeAlleles, genomeCtx));

        // 3.2. Security rules (static — prompt injection defense, never genome-mutated)
        sections.push(this.loadModule("security"));

        // 3.5. Reasoning (conditional — chain-of-thought)
        if (context.enableThinking) {
            sections.push(await this.loadModuleWithGenome("reasoning", activeAlleles, genomeCtx));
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

        // 7.10. Learned Behaviors (self-improvement insights)
        if (context.learnedBehaviors?.trim()) {
            sections.push(context.learnedBehaviors);
        }

        // 8. Date and time context
        const now = new Date();
        const hour = now.getHours();
        const timeOfDay = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
        const timeStr = now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
        sections.push(`Current date and time: ${now.toISOString().split("T")[0]} ${timeStr} (${timeOfDay}). If this is the first message in the conversation, greet accordingly.`);

        return [sections.filter(s => s.trim()).join("\n\n"), activeAlleles] as [string, ActiveAlleles];
    }

    /**
     * Load a module with genome support: genome first, file fallback.
     * Tracks which allele was selected in activeAlleles.
     */
    private async loadModuleWithGenome(name: string, activeAlleles: ActiveAlleles, context?: GenomeSelectionContext): Promise<string> {
        if (this.genome?.isEnabled()) {
            try {
                const allele = await this.genome.selectAllele(name, context);
                if (allele) {
                    activeAlleles.set(name, allele.variant);
                    return allele.content;
                }
            } catch { /* fall through to file */ }

            // Register the default allele from file (seeds the genome)
            const fileContent = this.loadModule(name);
            if (fileContent) {
                this.genome.registerDefault(name, fileContent).catch(() => {});
            }
            activeAlleles.set(name, "default");
            return fileContent;
        }

        activeAlleles.set(name, "default");
        return this.loadModule(name);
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

    /** Build skills list + loaded skill instructions.
     *  Skills are the agent's core power — emphasize them heavily. */
    private buildSkillsSection(skillInstructions: string): string {
        const skills = listSkills();
        const parts: string[] = [];

        if (skills.length > 0) {
            parts.push(
                `## Skill Library (Your Core Power)\n` +
                `Skills are your superpowers — detailed playbooks for complex tasks. ALWAYS check if a skill exists before attempting a complex task manually.\n` +
                `Use \`load_skill\` to activate them. You can load MULTIPLE skills simultaneously for compound tasks.\n` +
                `If no skill exists for a workflow you'll repeat, use \`create_skill\` to build one.\n\n` +
                `Available skills:\n` +
                skills.map(s => `- **${s.slug}**: ${s.description}`).join("\n"),
            );
        }

        if (skillInstructions) {
            parts.push(
                `## Active Skill Instructions\nYou have skill(s) loaded. Follow ALL active skill instructions carefully — they are your detailed playbook for the current task.\n\n${skillInstructions}`,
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
