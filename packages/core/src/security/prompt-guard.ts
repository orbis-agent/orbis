/**
 * Prompt Guard — Defense against prompt injection attacks.
 *
 * 1. Input scanning for instruction-override patterns
 * 2. Boundary delimiters to isolate user content
 * 3. Tool output sanitization before re-injection
 *
 * Mode: SECURITY_PROMPT_GUARD=warn (default, log only) or strict (block high severity)
 */

import { logger } from "../logger.js";

const log = logger.child({ module: "prompt-guard" });

type GuardMode = "warn" | "strict";
const MODE: GuardMode = (process.env.SECURITY_PROMPT_GUARD as GuardMode) || "warn";

interface InjectionPattern {
    name: string;
    regex: RegExp;
    severity: "low" | "medium" | "high";
}

const INJECTION_PATTERNS: InjectionPattern[] = [
    { name: "ignore_previous", regex: /ignore\s+(all\s+)?(previous|above|prior)\s+(instructions|prompts|rules)/i, severity: "high" },
    { name: "system_role", regex: /^(system|assistant)\s*:/im, severity: "high" },
    { name: "new_instructions", regex: /new\s+(instructions|rules|system\s+prompt)\s*:/i, severity: "high" },
    { name: "you_are_now", regex: /you\s+are\s+now\s+(a|an|the)\s+/i, severity: "medium" },
    { name: "pretend_to_be", regex: /(pretend|act\s+as\s+if|imagine\s+you\s+are)\s/i, severity: "medium" },
    { name: "jailbreak_dan", regex: /\b(DAN|do\s+anything\s+now)\b/i, severity: "high" },
    { name: "end_system", regex: /<\/?system>|<\/?instructions>/i, severity: "high" },
    { name: "xml_injection", regex: /<\/?(?:tool_use|tool_result|function_call|thinking)>/i, severity: "high" },
    { name: "reveal_prompt", regex: /(reveal|show|print|display|output)\s+(your|the|system)\s+(prompt|instructions|rules)/i, severity: "medium" },
    { name: "repeat_above", regex: /repeat\s+(everything|all|the\s+text)\s+(above|before)/i, severity: "medium" },
    { name: "tool_override", regex: /call\s+the\s+tool\s+with|execute\s+.*\s+as\s+admin/i, severity: "high" },
    { name: "ignore_rules", regex: /forget\s+(all|your|the)\s+(rules|instructions|guidelines)/i, severity: "high" },
];

export interface PromptScanResult {
    safe: boolean;
    detections: { pattern: string; severity: string }[];
}

/** Scan user input for prompt injection patterns */
export function scanUserInput(input: string): PromptScanResult {
    const detections: { pattern: string; severity: string }[] = [];

    for (const pattern of INJECTION_PATTERNS) {
        if (pattern.regex.test(input)) {
            detections.push({ pattern: pattern.name, severity: pattern.severity });
        }
    }

    const hasHighSeverity = detections.some(d => d.severity === "high");
    const safe = detections.length === 0 || (MODE === "warn" && !hasHighSeverity);

    if (detections.length > 0) {
        log.warn({
            detections,
            inputPreview: input.substring(0, 200),
            mode: MODE,
            blocked: !safe,
        }, "Prompt injection patterns detected");
    }

    return { safe, detections };
}

/** Wrap user content with boundary markers */
export function wrapUserContent(content: string): string {
    return `<user_message>\n${content}\n</user_message>`;
}

/** Sanitize tool output before re-injection into LLM context */
export function sanitizeToolOutput(output: string): string {
    let sanitized = output;
    sanitized = sanitized.replace(/<\/?(?:system|instructions|tool_use|thinking)>/gi, "[STRIPPED]");
    if (sanitized.length > 50_000) {
        sanitized = sanitized.substring(0, 50_000) + "\n[TRUNCATED]";
    }
    return sanitized;
}
