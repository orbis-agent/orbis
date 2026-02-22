/**
 * Provider Factory — Creates LLM provider instances.
 *
 * Multi-provider support inspired by OpenClaw.
 * Failover chain inspired by Jarvis.
 */

import type { ProviderName, LLMMessage, LLMResponse } from "@orbis/shared";
import { ProviderError } from "@orbis/shared";

export interface LLMProvider {
    name: ProviderName;
    model: string;
    chat(messages: LLMMessage[], options?: ChatOptions): Promise<LLMResponse>;
}

export interface ChatOptions {
    maxTokens?: number;
    temperature?: number;
    tools?: unknown[];
    system?: string | unknown[];
}

// Provider implementations will be loaded dynamically
const providers = new Map<ProviderName, (config?: Record<string, unknown>) => LLMProvider>();

export function registerProvider(name: ProviderName, factory: (config?: Record<string, unknown>) => LLMProvider) {
    providers.set(name, factory);
}

export function createProvider(name: ProviderName, config?: Record<string, unknown>): LLMProvider {
    const factory = providers.get(name);
    if (!factory) {
        throw new ProviderError(`Provider "${name}" not registered. Available: ${[...providers.keys()].join(", ")}`, name);
    }
    return factory(config);
}

// ─── Built-in Providers ─────────────────────────────────

// Anthropic (Claude)
registerProvider("anthropic", () => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new ProviderError("ANTHROPIC_API_KEY not set", "anthropic");

    return {
        name: "anthropic",
        model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514",
        async chat(messages, options) {
            const { default: Anthropic } = await import("@anthropic-ai/sdk");
            const client = new Anthropic({ apiKey });

            const response = await client.messages.create({
                model: this.model,
                max_tokens: options?.maxTokens || 4096,
                system: options?.system as any,
                tools: options?.tools as any,
                messages: messages as any,
            });

            return {
                content: response.content as any,
                model: response.model,
                stop_reason: response.stop_reason || "end_turn",
                usage: response.usage,
            };
        },
    };
});

// OpenAI (GPT-4o)
registerProvider("openai", () => {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new ProviderError("OPENAI_API_KEY not set", "openai");

    return {
        name: "openai",
        model: process.env.OPENAI_MODEL || "gpt-4o",
        async chat(messages, options) {
            const { default: OpenAI } = await import("openai");
            const client = new OpenAI({ apiKey });

            const response = await client.chat.completions.create({
                model: this.model,
                max_tokens: options?.maxTokens || 4096,
                messages: messages.map(m => ({
                    role: m.role as any,
                    content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
                })),
            });

            const choice = response.choices[0];
            return {
                content: [{ type: "text" as const, text: choice.message.content || "" }],
                model: response.model,
                stop_reason: choice.finish_reason || "end_turn",
                usage: {
                    input_tokens: response.usage?.prompt_tokens || 0,
                    output_tokens: response.usage?.completion_tokens || 0,
                },
            };
        },
    };
});

// Ollama (local, free)
registerProvider("ollama", () => {
    const baseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434";

    return {
        name: "ollama",
        model: process.env.OLLAMA_MODEL || "llama3.1",
        async chat(messages, options) {
            const response = await fetch(`${baseUrl}/api/chat`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: this.model,
                    messages: messages.map(m => ({
                        role: m.role,
                        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
                    })),
                    stream: false,
                }),
            });

            if (!response.ok) throw new ProviderError(`Ollama error: ${response.statusText}`, "ollama");
            const data: any = await response.json();

            return {
                content: [{ type: "text" as const, text: data.message?.content || "" }],
                model: data.model || this.model,
                stop_reason: "end_turn",
                usage: {
                    input_tokens: data.prompt_eval_count || 0,
                    output_tokens: data.eval_count || 0,
                },
            };
        },
    };
});

// Groq (ultra-fast, good for voice)
registerProvider("groq", () => {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new ProviderError("GROQ_API_KEY not set", "groq");

    return {
        name: "groq",
        model: process.env.GROQ_MODEL || "llama-3.1-70b-versatile",
        async chat(messages, options) {
            const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`,
                },
                body: JSON.stringify({
                    model: this.model,
                    max_tokens: options?.maxTokens || 4096,
                    messages: messages.map(m => ({
                        role: m.role,
                        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
                    })),
                }),
            });

            if (!response.ok) throw new ProviderError(`Groq error: ${response.statusText}`, "groq");
            const data: any = await response.json();

            const choice = data.choices[0];
            return {
                content: [{ type: "text" as const, text: choice.message.content || "" }],
                model: data.model,
                stop_reason: choice.finish_reason || "end_turn",
                usage: {
                    input_tokens: data.usage?.prompt_tokens || 0,
                    output_tokens: data.usage?.completion_tokens || 0,
                },
            };
        },
    };
});
