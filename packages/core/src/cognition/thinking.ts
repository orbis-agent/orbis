/**
 * Chain-of-thought parser — extracts <thinking> blocks from LLM output.
 *
 * The LLM is instructed to reason inside <thinking>...</thinking> tags.
 * We strip those from the user-visible response but preserve them for
 * storage and future context.
 */

import type { ThinkingBlock } from "@orbis/shared";

const THINKING_RE = /<thinking>([\s\S]*?)<\/thinking>/g;

/** Labeled section extractor (e.g., "Plan:", "Risks:") */
function extractSection(text: string, label: string): string | undefined {
    const re = new RegExp(`${label}:\\s*([\\s\\S]*?)(?=\\n[A-Z][a-z]+:|$)`, "i");
    const match = re.exec(text);
    return match?.[1]?.trim() || undefined;
}

export interface ParsedThinking {
    /** The text visible to the user (thinking stripped) */
    visibleText: string;
    /** The extracted thinking block, if any */
    thinking: ThinkingBlock | null;
}

/**
 * Parse thinking blocks from LLM output.
 * Returns the cleaned visible text and the structured thinking data.
 */
export function parseThinking(rawOutput: string): ParsedThinking {
    const blocks: string[] = [];
    let match: RegExpExecArray | null;

    // Reset lastIndex for global regex
    THINKING_RE.lastIndex = 0;
    while ((match = THINKING_RE.exec(rawOutput)) !== null) {
        blocks.push(match[1].trim());
    }

    if (blocks.length === 0) {
        return { visibleText: rawOutput, thinking: null };
    }

    // Strip all thinking blocks from visible output
    const visibleText = rawOutput.replace(THINKING_RE, "").trim();

    // Combine all blocks (usually just one)
    const raw = blocks.join("\n\n");

    const thinking: ThinkingBlock = {
        raw,
        decomposition: extractSection(raw, "Decomposition") || extractSection(raw, "Analysis"),
        plan: extractSection(raw, "Plan") || extractSection(raw, "Approach"),
        risks: extractSection(raw, "Risks") || extractSection(raw, "Concerns"),
    };

    return { visibleText, thinking };
}
