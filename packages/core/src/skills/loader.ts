/**
 * Skill Loader — OpenClaw-inspired lazy skill loading.
 *
 * Supports two skill formats:
 *
 * 1. Flat files:  skills/lead-research.md
 *    Simple markdown with frontmatter. No scripts.
 *
 * 2. Directory skills:  skills/email/SKILL.md + skills/email/scripts/*.ts
 *    Markdown definition + executable CLI scripts the agent can run.
 *
 * Skills are loaded on-demand by the agent when it needs
 * detailed instructions for a specific task.
 *
 * Frontmatter format:
 * ---
 * name: "skill_name"
 * description: "What this skill does"
 * tools: ["tool1", "tool2"]
 * ---
 */

import { readFileSync, readdirSync, existsSync, statSync } from "fs";
import { join, resolve, basename } from "path";
import type { SkillDefinition, SkillScript, ToolParameter } from "@orbis/shared";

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

export function getSkillsDirectory(): string {
    return skillsDir;
}

export function loadSkill(slug: string): SkillDefinition | null {
    // Check cache
    const cached = cache.get(slug);
    if (cached && Date.now() - cached.loadedAt < CACHE_TTL) {
        return cached.definition;
    }

    // Try flat file first: skills/{slug}.md
    const flatPath = join(skillsDir, `${slug}.md`);
    if (existsSync(flatPath)) {
        try {
            const raw = readFileSync(flatPath, "utf-8");
            const skill = parseSkillFile(raw, slug);
            cache.set(slug, { definition: skill, loadedAt: Date.now() });
            return skill;
        } catch (err) {
            console.error(`[SKILLS] Failed to load "${slug}":`, (err as Error).message);
            return null;
        }
    }

    // Try directory skill: skills/{slug}/SKILL.md
    const dirPath = join(skillsDir, slug);
    const skillMdPath = join(dirPath, "SKILL.md");
    if (existsSync(skillMdPath)) {
        try {
            const raw = readFileSync(skillMdPath, "utf-8");
            const skill = parseSkillFile(raw, slug);
            skill.skillDir = dirPath;

            // Scan for scripts
            const scriptsDir = join(dirPath, "scripts");
            if (existsSync(scriptsDir)) {
                skill.scripts = scanScripts(scriptsDir);
            }

            cache.set(slug, { definition: skill, loadedAt: Date.now() });
            return skill;
        } catch (err) {
            console.error(`[SKILLS] Failed to load directory skill "${slug}":`, (err as Error).message);
            return null;
        }
    }

    return null;
}

export function listSkills(): { slug: string; name: string; description: string; hasScripts: boolean }[] {
    if (!existsSync(skillsDir)) return [];

    try {
        const entries = readdirSync(skillsDir);
        const skills: { slug: string; name: string; description: string; hasScripts: boolean }[] = [];

        for (const entry of entries) {
            const fullPath = join(skillsDir, entry);
            const stat = statSync(fullPath);

            if (stat.isFile() && entry.endsWith(".md")) {
                // Flat skill
                const slug = entry.replace(".md", "");
                const skill = loadSkill(slug);
                skills.push({
                    slug,
                    name: skill?.name || slug,
                    description: skill?.description || "",
                    hasScripts: false,
                });
            } else if (stat.isDirectory() && existsSync(join(fullPath, "SKILL.md"))) {
                // Directory skill
                const slug = entry;
                const skill = loadSkill(slug);
                skills.push({
                    slug,
                    name: skill?.name || slug,
                    description: skill?.description || "",
                    hasScripts: (skill?.scripts?.length ?? 0) > 0,
                });
            }
        }

        return skills;
    } catch {
        return [];
    }
}

// ─── Parsers ──────────────────────────────────────────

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

/**
 * Scan a scripts/ directory for .ts and .js files.
 * Parse metadata from @script JSDoc comments.
 */
function scanScripts(scriptsDir: string): SkillScript[] {
    const scripts: SkillScript[] = [];

    try {
        const files = readdirSync(scriptsDir).filter(
            f => f.endsWith(".ts") || f.endsWith(".js"),
        );

        for (const file of files) {
            const filePath = join(scriptsDir, file);
            const content = readFileSync(filePath, "utf-8");
            const metadata = parseScriptMetadata(content, file);
            scripts.push({
                ...metadata,
                file: `scripts/${file}`,
            });
        }
    } catch (err) {
        console.error(`[SKILLS] Failed to scan scripts:`, (err as Error).message);
    }

    return scripts;
}

/**
 * Parse script metadata from JSDoc @script block.
 *
 * Expected format at top of file:
 * /**
 *  * @script smtp-send
 *  * @description Send an email via SMTP
 *  * @param {string} to - Recipient email address (required)
 *  * @param {string} subject - Email subject line (required)
 *  * @param {string} body - Email body content (required)
 *  * @param {string} cc - CC recipients (optional)
 *  * /
 */
function parseScriptMetadata(content: string, filename: string): Omit<SkillScript, "file"> {
    const scriptName = basename(filename).replace(/\.(ts|js)$/, "");
    let description = "";
    const parameters: ToolParameter[] = [];

    // Try to parse @script JSDoc block
    const jsdocMatch = content.match(/\/\*\*[\s\S]*?\*\//);
    if (jsdocMatch) {
        const block = jsdocMatch[0];

        // Extract @description
        const descMatch = block.match(/@description\s+(.+)/);
        if (descMatch) description = descMatch[1].trim();

        // Extract @param entries
        const paramRegex = /@param\s+\{(\w+)\}\s+(\w+)\s*-?\s*(.*)/g;
        let match: RegExpExecArray | null;
        while ((match = paramRegex.exec(block)) !== null) {
            const type = match[1].toLowerCase() as ToolParameter["type"];
            const name = match[2];
            const desc = match[3].trim();
            const isRequired = !desc.toLowerCase().includes("(optional)");

            parameters.push({
                name,
                type: ["string", "number", "boolean", "object", "array"].includes(type)
                    ? type
                    : "string",
                description: desc.replace(/\(optional\)/i, "").trim(),
                required: isRequired,
            });
        }
    }

    return {
        name: scriptName,
        description,
        parameters,
    };
}
