/**
 * ToolNeedDetector — Detects missing tool capabilities and auto-forges new tools.
 *
 * Analyzes failed tool calls and "I can't do that" responses to detect
 * capability gaps. When a gap is found with high confidence, triggers
 * SkillForge to auto-generate the missing tool.
 *
 * - Fires after every turn (fire-and-forget, async)
 * - Two detection paths: failed tools + response analysis
 * - Guards: confidence > 0.7, max 1 forge/session, deduplication
 * - Cost: 0 for regex detection, 1 LLM call only when pattern is ambiguous
 */

import type { CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { DatabaseClient } from "../db/client.js";
import type { ToolCallRecord } from "./evaluator.js";
import type { SkillForge } from "./skillforge.js";
import { truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";

export interface DetectedNeed {
    description: string;
    suggestedName: string;
    confidence: number;
    triggerReason: "tool_failure" | "no_matching_tool" | "capability_gap";
    failedToolName?: string;
    userRequest: string;
}

/** Track which sessions already forged a tool this turn */
const sessionForgeLimit = new Set<string>();

/** Regex patterns for detecting "I can't" responses */
const CAPABILITY_GAP_PATTERNS = [
    /(?:i (?:don't|do not|cannot|can't) have (?:a |the )?tool)/i,
    /(?:no (?:tool|capability|function) (?:available|exists|found))/i,
    /(?:i (?:can't|cannot|am unable to) (?:currently |directly )?(?:do|perform|execute|access))/i,
    /(?:no tengo (?:una? )?herramienta)/i,
    /(?:no (?:puedo|cuento con|dispongo de) (?:esa|una)? ?(?:capacidad|herramienta|función))/i,
    /(?:that (?:tool|function|capability) (?:isn't|is not) available)/i,
    /(?:there (?:is|isn't) no (?:tool|way) (?:to|for))/i,
];

export class ToolNeedDetector {
    constructor(
        private provider: LLMProvider,
        private db: DatabaseClient,
        private config: CognitionConfig,
        private skillForge: SkillForge,
    ) {}

    /**
     * Analyze a turn's results for tool capability gaps.
     * Fire-and-forget — zero latency impact.
     */
    async analyze(
        userId: string,
        sessionId: string,
        userMessage: string,
        assistantResponse: string,
        toolCalls: ToolCallRecord[],
        availableTools: string[],
    ): Promise<void> {
        if (!this.config.enablePlanning) return;

        // Max 1 forge per session
        if (sessionForgeLimit.has(sessionId)) return;

        try {
            // Path 1: Detect from failed tool calls
            const failedNeeds = this.detectFromFailures(toolCalls, userMessage);

            // Path 2: Detect from response indicating missing capability
            const responseNeed = this.detectFromResponse(
                assistantResponse, userMessage,
            );

            // Combine detected needs (highest confidence first)
            const allNeeds = [...failedNeeds];
            if (responseNeed) allNeeds.push(responseNeed);

            if (allNeeds.length === 0) return;

            // Sort by confidence, take the best one
            allNeeds.sort((a, b) => b.confidence - a.confidence);
            const best = allNeeds[0];

            if (best.confidence < 0.7) return;

            // Check if already forged
            if (await this.isDuplicate(best.description, userId)) return;

            // If confidence is ambiguous (0.7-0.85), use LLM to confirm
            if (best.confidence < 0.85 && toolCalls.length > 0) {
                const confirmed = await this.confirmWithLLM(
                    userMessage, assistantResponse, toolCalls, availableTools,
                );
                if (!confirmed) return;
            }

            // Trigger SkillForge
            await this.triggerForge(userId, best);
            sessionForgeLimit.add(sessionId);

            console.log(
                `[TOOL-NEED-DETECTOR] Detected need: "${best.description}" ` +
                `(confidence: ${best.confidence.toFixed(2)}, reason: ${best.triggerReason})`,
            );
        } catch (err) {
            console.warn("[TOOL-NEED-DETECTOR] Analysis failed:", (err as Error).message);
        }
    }

    /** Detect capability gaps from the assistant's response */
    private detectFromResponse(
        response: string,
        userMessage: string,
    ): DetectedNeed | null {
        for (const pattern of CAPABILITY_GAP_PATTERNS) {
            if (pattern.test(response)) {
                return {
                    description: `Tool needed for: ${truncate(userMessage, 200)}`,
                    suggestedName: "auto_tool",
                    confidence: 0.8,
                    triggerReason: "capability_gap",
                    userRequest: userMessage,
                };
            }
        }
        return null;
    }

    /** Detect from failed tool calls */
    private detectFromFailures(
        toolCalls: ToolCallRecord[],
        userMessage: string,
    ): DetectedNeed[] {
        const needs: DetectedNeed[] = [];

        const failed = toolCalls.filter(tc => !tc.success);
        if (failed.length === 0) return needs;

        // If ALL tool calls failed, high confidence something is missing
        if (failed.length === toolCalls.length && toolCalls.length >= 2) {
            needs.push({
                description: `Multiple tools failed for: ${truncate(userMessage, 200)}`,
                suggestedName: "auto_tool",
                confidence: 0.85,
                triggerReason: "tool_failure",
                failedToolName: failed.map(f => f.name).join(", "),
                userRequest: userMessage,
            });
        }

        // Check for "unknown tool" errors
        for (const tc of failed) {
            const err = tc.error?.toLowerCase() || "";
            if (err.includes("unknown tool") || err.includes("not found") || err.includes("no such tool")) {
                needs.push({
                    description: `Tool "${tc.name}" does not exist — user requested: ${truncate(userMessage, 150)}`,
                    suggestedName: tc.name,
                    confidence: 0.9,
                    triggerReason: "no_matching_tool",
                    failedToolName: tc.name,
                    userRequest: userMessage,
                });
            }
        }

        return needs;
    }

    /** Use LLM to confirm a detected need (for ambiguous cases) */
    private async confirmWithLLM(
        userMessage: string,
        assistantResponse: string,
        toolCalls: ToolCallRecord[],
        availableTools: string[],
    ): Promise<boolean> {
        const failedTools = toolCalls
            .filter(tc => !tc.success)
            .map(tc => `${tc.name}: ${tc.error || "failed"}`)
            .join("; ");

        const prompt = loadPromptTemplate("tool-need-analysis", {
            user_message: truncate(userMessage, 300),
            assistant_response: truncate(assistantResponse, 300),
            failed_tools: failedTools || "none",
            available_tools: availableTools.slice(0, 30).join(", "),
        });

        if (!prompt) return false;

        const options: ChatOptions = {
            maxTokens: 256,
            temperature: 0.1,
            system: "You are a tool capability analyst. Output only valid JSON.",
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
            const parsed = JSON.parse(text);
            return parsed.needs_tool === true && (parsed.confidence || 0) > 0.7;
        } catch {
            return false;
        }
    }

    /** Check if a similar tool was already forged */
    private async isDuplicate(description: string, userId: string): Promise<boolean> {
        const result = await this.db.query(
            `SELECT COUNT(*) as cnt FROM forged_skills
             WHERE user_id = $1
               AND created_at > NOW() - INTERVAL '7 days'`,
            [userId],
        );

        // If more than 5 tools forged in 7 days, stop to prevent spam
        const count = parseInt(result.rows[0]?.cnt || "0");
        return count >= 5;
    }

    /** Trigger SkillForge to create the missing tool */
    private async triggerForge(userId: string, need: DetectedNeed): Promise<void> {
        const description = `Create a tool for: ${need.description}. ` +
            `The user requested: "${truncate(need.userRequest, 200)}"`;

        // SkillForge.forgeFromNeed() bypasses the explicit-request check
        await this.skillForge.forgeFromNeed(userId, description);
    }
}
