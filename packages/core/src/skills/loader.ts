/**
 * Skill Loader — OpenClaw-inspired lazy skill loading.
 *
 * Skills are markdown files in the skills/ directory.
 * They are loaded on-demand by the agent when it needs
 * detailed instructions for a specific task.
 *
 * Format:
 * ---
 * name: "skill_name"
 * description: "What this skill does"
 * tools: ["tool1", "tool2"]
 * ---
 * # Instructions
 * Step-by-step instructions for the agent...
 */

import { readFileSync, readdirSync, existsSync } from "fs";
import { join, resolve } from "path";
import type { SkillDefinition } from "@orbis/shared";

interface SkillCache {
    definition: SkillDefinition;
    loadedAt: number;
}

const cache = new Map<string, SkillCache>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Default skills directory — can be overridden
let skillsDir = resolve(join(import.meta.url.replace("file://", ""), "../../skills"));

export function setSkillsDirectory(dir: string) {
    skillsDir = dir;
    cache.clear();
}

export function loadSkill(slug: string): SkillDefinition | null {
    // Check cache
    const cached = cache.get(slug);
    if (cached && Date.now() - cached.loadedAt < CACHE_TTL) {
        return cached.definition;
    }

    // Try to load from file
    const filePath = join(skillsDir, `${slug}.md`);
    if (!existsSync(filePath)) return null;

    try {
        const raw = readFileSync(filePath, "utf-8");
        const skill = parseSkillFile(raw, slug);
        cache.set(slug, { definition: skill, loadedAt: Date.now() });
        return skill;
    } catch (err) {
        console.error(`[SKILLS] Failed to load "${slug}":`, (err as Error).message);
        return null;
    }
}

export function listSkills(): { slug: string; name: string; description: string }[] {
    if (!existsSync(skillsDir)) return [];

    try {
        const files = readdirSync(skillsDir).filter(f => f.endsWith(".md"));
        return files.map(f => {
            const slug = f.replace(".md", "");
            const skill = loadSkill(slug);
            return {
                slug,
                name: skill?.name || slug,
                description: skill?.description || "",
            };
        });
    } catch {
        return [];
    }
}

function parseSkillFile(content: string, slug: string): SkillDefinition {
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);

    let name = slug;
    let description = "";
    let toolsRequired: string[] = [];

    if (frontmatterMatch) {
        const fm = frontmatterMatch[1];
        const nameMatch = fm.match(/name:\s*"?([^"\n]+)"?/);
        const descMatch = fm.match(/description:\s*"?([^"\n]+)"?/);
        const toolsMatch = fm.match(/tools:\s*\[([^\]]+)\]/);

        if (nameMatch) name = nameMatch[1].trim();
        if (descMatch) description = descMatch[1].trim();
        if (toolsMatch) {
            toolsRequired = toolsMatch[1].split(",").map(t => t.trim().replace(/"/g, ""));
        }
    }

    // Everything after frontmatter is instructions
    const instructions = content.replace(/^---[\s\S]*?---\n*/, "").trim();

    return {
        name,
        slug,
        description,
        instructions,
        toolsRequired,
    };
}
