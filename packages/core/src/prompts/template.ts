/**
 * Prompt Template Loader — Loads and interpolates modular prompt files.
 *
 * All cognitive LLM prompts are stored as .md files in prompts/modules/cognition/.
 * Variables are interpolated using {{variable_name}} syntax.
 *
 * This keeps prompts editable, hot-reloadable, and testable independently
 * of the TypeScript classes that use them.
 */

import { readFileSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const COGNITION_DIR = join(__dirname, "modules", "cognition");

const cache = new Map<string, string>();

/**
 * Load a cognition prompt template and interpolate variables.
 *
 * @param name - Template name (without .md extension)
 * @param vars - Key-value pairs to interpolate ({{key}} → value)
 * @returns The interpolated prompt string
 */
export function loadPromptTemplate(name: string, vars: Record<string, string> = {}): string {
    let template = cache.get(name);

    if (template === undefined) {
        const filePath = join(COGNITION_DIR, `${name}.md`);
        if (!existsSync(filePath)) {
            console.warn(`[PROMPT] Cognition template "${name}" not found at ${filePath}`);
            return "";
        }
        template = readFileSync(filePath, "utf-8").trim();
        cache.set(name, template);
    }

    // Interpolate {{variable_name}} placeholders
    let result = template;
    for (const [key, value] of Object.entries(vars)) {
        result = result.replaceAll(`{{${key}}}`, value);
    }

    return result;
}

/** Clear the template cache (for hot-reload) */
export function clearPromptCache(): void {
    cache.clear();
}
