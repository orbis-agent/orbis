/**
 * Cognition configuration — reads COGNITION_* env vars.
 *
 * All features disabled by default. Zero cost if not opted in.
 */

import type { CognitionConfig } from "@orbis/shared";

const envBool = (key: string): boolean =>
    process.env[key] === "true" || process.env[key] === "1";

const envInt = (key: string, fallback: number): number => {
    const raw = process.env[key];
    if (!raw) return fallback;
    const n = parseInt(raw, 10);
    return Number.isNaN(n) ? fallback : n;
};

export function loadCognitionConfig(): CognitionConfig {
    return {
        enableThinking: envBool("COGNITION_THINKING"),
        enableReflection: envBool("COGNITION_REFLECTION"),
        enableEvaluation: envBool("COGNITION_EVALUATION"),
        enableKnowledgeGraph: envBool("COGNITION_KNOWLEDGE_GRAPH"),
        enablePlanning: envBool("COGNITION_PLANNING"),
        enableMetaCognition: envBool("COGNITION_METACOGNITION"),
        enableProactive: envBool("COGNITION_PROACTIVE"),
        enableAutoSkills: envBool("COGNITION_AUTO_SKILLS"),
        reflectionMinMessages: envInt("COGNITION_REFLECTION_MIN_MESSAGES", 8),
        evaluationThreshold: envInt("COGNITION_EVALUATION_THRESHOLD", 1),
    };
}
