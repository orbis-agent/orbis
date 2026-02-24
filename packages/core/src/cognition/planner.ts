/**
 * TaskPlanner — Autonomous multi-step task decomposition.
 *
 * Detects complex multi-step requests and decomposes them into
 * an ordered plan of sub-steps. Each step can reference tools,
 * depend on prior steps, and be re-planned on failure.
 *
 * - 1 LLM call for plan creation (max 512 tokens, temp 0.2)
 * - Plan is injected into the system prompt so the agent follows it
 * - Re-planning on failure costs 1 additional LLM call
 * - Zero overhead for simple single-step requests
 */

import type { PlanStep, TaskPlan, CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import { truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";

/** Heuristics to detect multi-step requests */
const MULTI_STEP_PATTERNS = [
    /\b(?:first|then|after that|next|finally|also|additionally)\b/i,
    /\band\s+(?:then|also|additionally)\b/i,
    /\b(?:step\s*\d|phase\s*\d)\b/i,
    /\b\d+\)\s/,  // numbered list: "1) do X"
    /\b(?:create|build|setup|configure|implement|design)\b.*\b(?:and|then)\b.*\b(?:create|build|setup|configure|implement|test|deploy)\b/i,
];

/** Action verbs that suggest tool-requiring tasks */
const ACTION_VERBS = [
    "search", "find", "send", "email", "create", "build", "scrape",
    "analyze", "navigate", "browse", "schedule", "remind", "calculate",
    "generate", "deploy", "configure", "setup", "install", "update",
    "delete", "modify", "extract", "summarize", "translate", "compare",
];

export class TaskPlanner {
    constructor(
        private provider: LLMProvider,
        private config: CognitionConfig,
    ) {}

    /**
     * Determine whether a user message warrants task planning.
     * Uses heuristics: multi-step patterns, word count, action verb density.
     */
    shouldPlan(userMessage: string): boolean {
        if (!this.config.enablePlanning) return false;

        const lower = userMessage.toLowerCase();

        // Check for explicit multi-step patterns
        for (const pattern of MULTI_STEP_PATTERNS) {
            if (pattern.test(lower)) return true;
        }

        // Check for multiple action verbs (suggests multi-step task)
        const verbCount = ACTION_VERBS.filter(v => lower.includes(v)).length;
        if (verbCount >= 3) return true;

        // Long messages with action verbs likely need planning
        const wordCount = userMessage.split(/\s+/).length;
        if (wordCount > 50 && verbCount >= 2) return true;

        return false;
    }

    /**
     * Create a plan by decomposing the user's request into steps.
     * Returns null if planning fails or the task is too simple.
     */
    async createPlan(
        userMessage: string,
        availableTools: string[],
    ): Promise<TaskPlan | null> {
        try {
            const prompt = loadPromptTemplate("task-decomposition", {
                user_message: truncate(userMessage, 1000),
                available_tools: availableTools.join(", ") || "none",
            });

            const options: ChatOptions = {
                maxTokens: 512,
                temperature: 0.2,
                system: "You are a task planner. Output only valid JSON, nothing else. Create concise, actionable plans.",
            };

            const response = await this.provider.chat(
                [{ role: "user", content: prompt }],
                options,
            );

            const text = response.content
                .filter(b => b.type === "text")
                .map(b => b.text || "")
                .join("");

            const parsed = JSON.parse(text) as { goal: string; steps: Array<{ id: string; description: string; tool?: string; dependsOn?: string[] }> };

            // Validate and normalize the plan
            const steps: PlanStep[] = parsed.steps.slice(0, 8).map((s, i) => ({
                id: s.id || `step_${i + 1}`,
                description: s.description,
                tool: s.tool || undefined,
                dependsOn: s.dependsOn || [],
                status: "pending" as const,
            }));

            if (steps.length === 0) return null;

            return {
                goal: parsed.goal,
                steps,
                created: new Date(),
            };
        } catch (err) {
            console.warn("[PLANNER] Plan creation failed:", (err as Error).message);
            return null;
        }
    }

    /**
     * Re-plan after a step failure. Adjusts remaining steps based on what happened.
     * Returns an updated plan with the failed step marked and potentially new steps.
     */
    async replan(
        originalPlan: TaskPlan,
        failedStepId: string,
        failureReason: string,
        availableTools: string[],
    ): Promise<TaskPlan | null> {
        try {
            const completedSteps = originalPlan.steps
                .filter(s => s.status === "completed")
                .map(s => `- ${s.id}: ${s.description} (DONE)`)
                .join("\n");

            const failedStep = originalPlan.steps.find(s => s.id === failedStepId);
            const remainingSteps = originalPlan.steps
                .filter(s => s.status === "pending")
                .map(s => `- ${s.id}: ${s.description}`)
                .join("\n");

            const prompt = loadPromptTemplate("task-replan", {
                goal: originalPlan.goal,
                completed_steps: completedSteps || "None",
                failed_step: failedStep?.description || failedStepId,
                failure_reason: truncate(failureReason, 300),
                remaining_steps: remainingSteps || "None",
                available_tools: availableTools.join(", ") || "none",
            });

            const options: ChatOptions = {
                maxTokens: 512,
                temperature: 0.2,
                system: "You are a task planner. Output only valid JSON. Adapt plans after failures.",
            };

            const response = await this.provider.chat(
                [{ role: "user", content: prompt }],
                options,
            );

            const text = response.content
                .filter(b => b.type === "text")
                .map(b => b.text || "")
                .join("");

            const parsed = JSON.parse(text) as { goal: string; steps: Array<{ id: string; description: string; tool?: string; dependsOn?: string[] }> };

            // Merge: keep completed steps, add new steps
            const completedPlanSteps = originalPlan.steps.filter(s => s.status === "completed");
            const newSteps: PlanStep[] = parsed.steps.slice(0, 6).map((s, i) => ({
                id: s.id || `replan_${i + 1}`,
                description: s.description,
                tool: s.tool || undefined,
                dependsOn: s.dependsOn || [],
                status: "pending" as const,
            }));

            return {
                goal: originalPlan.goal,
                steps: [...completedPlanSteps, ...newSteps],
                created: originalPlan.created,
            };
        } catch (err) {
            console.warn("[PLANNER] Re-planning failed:", (err as Error).message);
            return null;
        }
    }

    /**
     * Format a plan as a string for injection into the system prompt.
     */
    formatPlanForPrompt(plan: TaskPlan): string {
        const lines: string[] = [
            "## Task Plan",
            `Goal: ${plan.goal}`,
            "",
        ];

        for (const step of plan.steps) {
            const status = step.status === "completed" ? "[DONE]"
                : step.status === "running" ? "[IN PROGRESS]"
                : step.status === "failed" ? "[FAILED]"
                : "[ ]";

            const toolNote = step.tool ? ` (use: ${step.tool})` : "";
            const deps = step.dependsOn.length > 0 ? ` [after: ${step.dependsOn.join(", ")}]` : "";
            lines.push(`${status} ${step.id}: ${step.description}${toolNote}${deps}`);
        }

        lines.push("");
        lines.push("Follow this plan step by step. Mark each step as done before proceeding to the next. If a step fails, explain why and attempt an alternative approach.");

        return lines.join("\n");
    }
}
