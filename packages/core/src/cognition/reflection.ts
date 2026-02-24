/**
 * ReflectionEngine — Post-conversation analysis.
 *
 * After meaningful conversations (tool use or 8+ messages), the agent
 * analyzes what happened and extracts lessons. Reflections become
 * searchable memories that inform future interactions via semantic recall.
 *
 * - 1 lightweight LLM call (max 512 tokens, temp 0.3)
 * - Runs async (fire-and-forget) — zero latency impact
 * - Stores insights via MemoryManager.set() with category "reflection"
 */

import type { SessionMessage, Reflection, CognitionConfig } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "../providers/factory.js";
import type { MemoryManager } from "../memory/memory-manager.js";
import { generateId, truncate } from "@orbis/shared";
import { loadPromptTemplate } from "../prompts/template.js";

export class ReflectionEngine {
    constructor(
        private provider: LLMProvider,
        private memory: MemoryManager,
        private config: CognitionConfig,
    ) {}

    /**
     * Determine whether this conversation warrants reflection.
     * Only trigger for conversations with tool use or sufficient depth.
     */
    shouldReflect(messages: SessionMessage[]): boolean {
        if (!this.config.enableReflection) return false;

        // Check for tool use
        const hasToolUse = messages.some(m => m.role === "tool");
        if (hasToolUse) return true;

        // Check for sufficient depth
        const userMessages = messages.filter(m => m.role === "user");
        return userMessages.length >= this.config.reflectionMinMessages;
    }

    /**
     * Reflect on a conversation and store insights as memories.
     * Designed to be called with fire-and-forget (no await needed).
     */
    async reflect(
        sessionId: string,
        userId: string,
        messages: SessionMessage[],
    ): Promise<Reflection | null> {
        if (!this.shouldReflect(messages)) return null;

        try {
            const reflection = await this.analyzeConversation(messages);
            if (!reflection) return null;

            // Store each insight as a searchable memory
            await this.storeReflections(userId, reflection);

            return reflection;
        } catch (err) {
            console.error("[REFLECTION] Analysis failed:", (err as Error).message);
            return null;
        }
    }

    /** Use the LLM to analyze the conversation and extract structured insights */
    private async analyzeConversation(messages: SessionMessage[]): Promise<Reflection | null> {
        const conversationText = messages
            .filter(m => m.role === "user" || m.role === "assistant")
            .map(m => {
                const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
                return `${m.role}: ${truncate(content, 300)}`;
            })
            .join("\n");

        const prompt = loadPromptTemplate("conversation-analysis", {
            conversation_text: truncate(conversationText, 3000),
        });

        const options: ChatOptions = {
            maxTokens: 512,
            temperature: 0.3,
            system: "You are a conversation analyst. Output only valid JSON, nothing else.",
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
            return JSON.parse(text) as Reflection;
        } catch {
            console.warn("[REFLECTION] Failed to parse LLM response as JSON");
            return null;
        }
    }

    /** Store reflection insights as memories for future recall */
    private async storeReflections(userId: string, reflection: Reflection): Promise<void> {
        const promises: Promise<void>[] = [];

        // Store user insights
        for (const insight of reflection.userInsights) {
            if (insight.trim()) {
                const key = `reflection_insight_${generateId("ri")}`;
                promises.push(
                    this.memory.set(key, insight, "reflection", userId),
                );
            }
        }

        // Store improvement notes
        for (const improvement of reflection.improvements) {
            if (improvement.trim()) {
                const key = `reflection_improve_${generateId("ri")}`;
                promises.push(
                    this.memory.set(key, improvement, "reflection", userId),
                );
            }
        }

        await Promise.all(promises);
    }
}
