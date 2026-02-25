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
    /** Optional streaming variant — calls onText with each text chunk as it arrives */
    chatStream?(
        messages: LLMMessage[],
        options: ChatOptions | undefined,
        onText: (text: string) => void,
    ): Promise<LLMResponse>;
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

// Re-export rotator for convenience
export { ProviderRotator, createProviderRotator } from "./provider-rotator.js";
export type { ProviderRotatorConfig } from "./provider-rotator.js";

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
        async chatStream(messages, options, onText) {
            const { default: Anthropic } = await import("@anthropic-ai/sdk");
            const client = new Anthropic({ apiKey });

            const stream = client.messages.stream({
                model: this.model,
                max_tokens: options?.maxTokens || 4096,
                system: options?.system as any,
                tools: options?.tools as any,
                messages: messages as any,
            });

            stream.on("text", (text) => {
                onText(text);
            });

            const response = await stream.finalMessage();

            return {
                content: response.content as any,
                model: response.model,
                stop_reason: response.stop_reason || "end_turn",
                usage: response.usage,
            };
        },
    };
});

// OpenAI (GPT-4o) — full tool calling + streaming
registerProvider("openai", () => {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new ProviderError("OPENAI_API_KEY not set", "openai");

    /** Convert Anthropic-format tools → OpenAI-format tools */
    function convertTools(anthropicTools: unknown[]): unknown[] {
        return anthropicTools.map((tool: any) => ({
            type: "function",
            function: {
                name: tool.name,
                description: tool.description || "",
                parameters: tool.input_schema || { type: "object", properties: {} },
            },
        }));
    }

    /** Convert Anthropic-format messages → OpenAI-format messages */
    function convertMessages(messages: LLMMessage[], systemPrompt?: string | unknown[]): any[] {
        const result: any[] = [];

        if (systemPrompt) {
            const systemText = typeof systemPrompt === "string"
                ? systemPrompt
                : (systemPrompt as any[]).map((b: any) => b.text || JSON.stringify(b)).join("\n");
            result.push({ role: "system", content: systemText });
        }

        for (const msg of messages) {
            if (typeof msg.content === "string") {
                result.push({ role: msg.role === "tool" ? "tool" : msg.role, content: msg.content });
                continue;
            }

            const blocks = msg.content as any[];

            if (msg.role === "assistant") {
                const toolUseBlocks = blocks.filter(b => b.type === "tool_use");
                const textBlocks = blocks.filter(b => b.type === "text");
                const textContent = textBlocks.map(b => b.text || "").join("\n").trim();

                if (toolUseBlocks.length > 0) {
                    result.push({
                        role: "assistant",
                        content: textContent || null,
                        tool_calls: toolUseBlocks.map((b: any) => ({
                            id: b.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                            type: "function",
                            function: {
                                name: b.name,
                                arguments: typeof b.input === "string" ? b.input : JSON.stringify(b.input || {}),
                            },
                        })),
                    });
                } else {
                    result.push({ role: "assistant", content: textContent });
                }
            } else if (msg.role === "user") {
                const toolResults = blocks.filter(b => b.type === "tool_result");
                const textBlocks = blocks.filter(b => b.type === "text");

                for (const tr of toolResults) {
                    const content = typeof tr.content === "string"
                        ? tr.content
                        : JSON.stringify(tr.content);
                    result.push({
                        role: "tool",
                        tool_call_id: tr.tool_use_id || "unknown",
                        content: content || "(no output)",
                    });
                }

                const textContent = textBlocks.map(b => b.text || "").join("\n").trim();
                if (textContent) {
                    result.push({ role: "user", content: textContent });
                }
            } else {
                const text = blocks.map(b => b.text || JSON.stringify(b)).join("\n");
                result.push({ role: msg.role, content: text });
            }
        }

        return result;
    }

    /** Parse OpenAI response → Anthropic-format LLMResponse */
    function parseResponse(data: any): LLMResponse {
        const choice = data.choices[0];
        const msg = choice.message;

        // Handle tool calls → Anthropic tool_use content blocks
        if (msg.tool_calls && msg.tool_calls.length > 0) {
            const content: any[] = [];

            if (msg.content) {
                content.push({ type: "text", text: msg.content });
            }

            for (const tc of msg.tool_calls) {
                const fn = tc.function || {};
                content.push({
                    type: "tool_use",
                    id: tc.id || `toolu_openai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                    name: fn.name,
                    input: typeof fn.arguments === "string"
                        ? JSON.parse(fn.arguments)
                        : (fn.arguments || {}),
                });
            }

            return {
                content,
                model: data.model,
                stop_reason: "tool_use",
                usage: {
                    input_tokens: data.usage?.prompt_tokens || 0,
                    output_tokens: data.usage?.completion_tokens || 0,
                },
            };
        }

        // Regular text response
        return {
            content: [{ type: "text" as const, text: msg.content || "" }],
            model: data.model,
            stop_reason: choice.finish_reason === "stop" ? "end_turn" : (choice.finish_reason || "end_turn"),
            usage: {
                input_tokens: data.usage?.prompt_tokens || 0,
                output_tokens: data.usage?.completion_tokens || 0,
            },
        };
    }

    return {
        name: "openai",
        model: process.env.OPENAI_MODEL || "gpt-4o",
        async chat(messages, options) {
            const { default: OpenAI } = await import("openai");
            const client = new OpenAI({ apiKey });

            const openaiMessages = convertMessages(messages, options?.system);
            const openaiTools = options?.tools ? convertTools(options.tools) : undefined;

            const body: any = {
                model: this.model,
                max_tokens: options?.maxTokens || 4096,
                messages: openaiMessages,
            };
            if (openaiTools && openaiTools.length > 0) {
                body.tools = openaiTools;
                body.tool_choice = "auto";
            }

            const response = await client.chat.completions.create(body);
            return parseResponse(response);
        },

        async chatStream(messages, options, onText) {
            const { default: OpenAI } = await import("openai");
            const client = new OpenAI({ apiKey });

            const openaiMessages = convertMessages(messages, options?.system);
            const openaiTools = options?.tools ? convertTools(options.tools) : undefined;

            const body: any = {
                model: this.model,
                max_tokens: options?.maxTokens || 4096,
                messages: openaiMessages,
                stream: true,
            };
            if (openaiTools && openaiTools.length > 0) {
                body.tools = openaiTools;
                body.tool_choice = "auto";
            }

            const stream = await client.chat.completions.create(body);

            // Accumulate the full response from stream chunks
            let content = "";
            const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();

            for await (const chunk of stream as any) {
                const delta = chunk.choices?.[0]?.delta;
                if (!delta) continue;

                // Text content
                if (delta.content) {
                    content += delta.content;
                    onText(delta.content);
                }

                // Tool call chunks (streamed incrementally)
                if (delta.tool_calls) {
                    for (const tc of delta.tool_calls) {
                        const existing = toolCalls.get(tc.index) || { id: "", name: "", arguments: "" };
                        if (tc.id) existing.id = tc.id;
                        if (tc.function?.name) existing.name = tc.function.name;
                        if (tc.function?.arguments) existing.arguments += tc.function.arguments;
                        toolCalls.set(tc.index, existing);
                    }
                }
            }

            // Build Anthropic-format response
            if (toolCalls.size > 0) {
                const blocks: any[] = [];
                if (content) blocks.push({ type: "text", text: content });

                for (const [, tc] of toolCalls) {
                    blocks.push({
                        type: "tool_use",
                        id: tc.id || `toolu_openai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                        name: tc.name,
                        input: tc.arguments ? JSON.parse(tc.arguments) : {},
                    });
                }

                return {
                    content: blocks,
                    model: this.model,
                    stop_reason: "tool_use",
                    usage: { input_tokens: 0, output_tokens: 0 },
                };
            }

            return {
                content: [{ type: "text" as const, text: content }],
                model: this.model,
                stop_reason: "end_turn",
                usage: { input_tokens: 0, output_tokens: 0 },
            };
        },
    };
});

// Ollama (local, free — with full tool calling support)
registerProvider("ollama", () => {
    const baseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434";

    /**
     * Convert Anthropic-format tools to Ollama/OpenAI-format tools.
     * Anthropic: { name, description, input_schema: { type, properties, required } }
     * Ollama:    { type: "function", function: { name, description, parameters: { type, properties, required } } }
     */
    function convertTools(anthropicTools: unknown[]): unknown[] {
        return anthropicTools.map((tool: any) => ({
            type: "function",
            function: {
                name: tool.name,
                description: tool.description || "",
                parameters: tool.input_schema || { type: "object", properties: {} },
            },
        }));
    }

    /**
     * Convert Anthropic-format messages to Ollama/OpenAI-format messages.
     *
     * Handles these Anthropic-specific patterns:
     * - Assistant messages with tool_use content blocks → OpenAI tool_calls
     * - User messages with tool_result content blocks → OpenAI tool role messages
     * - System prompt → system message
     * - Mixed content blocks (text + tool_use) in a single message
     */
    function convertMessages(messages: LLMMessage[], systemPrompt?: string | unknown[]): any[] {
        const result: any[] = [];

        // Prepend system prompt
        if (systemPrompt) {
            const systemText = typeof systemPrompt === "string"
                ? systemPrompt
                : (systemPrompt as any[]).map((b: any) => b.text || JSON.stringify(b)).join("\n");
            result.push({ role: "system", content: systemText });
        }

        for (const msg of messages) {
            // Simple text message
            if (typeof msg.content === "string") {
                result.push({ role: msg.role === "tool" ? "tool" : msg.role, content: msg.content });
                continue;
            }

            // Array of content blocks — need to decompose
            const blocks = msg.content as any[];

            if (msg.role === "assistant") {
                // Check for tool_use blocks
                const toolUseBlocks = blocks.filter(b => b.type === "tool_use");
                const textBlocks = blocks.filter(b => b.type === "text");
                const textContent = textBlocks.map(b => b.text || "").join("\n").trim();

                if (toolUseBlocks.length > 0) {
                    // Convert to OpenAI assistant message with tool_calls
                    result.push({
                        role: "assistant",
                        content: textContent || null,
                        tool_calls: toolUseBlocks.map((b: any) => ({
                            id: b.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                            type: "function",
                            function: {
                                name: b.name,
                                arguments: typeof b.input === "string" ? b.input : JSON.stringify(b.input || {}),
                            },
                        })),
                    });
                } else {
                    result.push({ role: "assistant", content: textContent });
                }
            } else if (msg.role === "user") {
                // Check for tool_result blocks
                const toolResults = blocks.filter(b => b.type === "tool_result");
                const textBlocks = blocks.filter(b => b.type === "text");

                // Tool results become individual "tool" role messages
                for (const tr of toolResults) {
                    const content = typeof tr.content === "string"
                        ? tr.content
                        : JSON.stringify(tr.content);
                    result.push({
                        role: "tool",
                        tool_call_id: tr.tool_use_id || "unknown",
                        content: content || "(no output)",
                    });
                }

                // Regular text content
                const textContent = textBlocks.map(b => b.text || "").join("\n").trim();
                if (textContent) {
                    result.push({ role: "user", content: textContent });
                }
            } else {
                // Other roles — flatten to text
                const text = blocks.map(b => b.text || JSON.stringify(b)).join("\n");
                result.push({ role: msg.role, content: text });
            }
        }

        return result;
    }

    return {
        name: "ollama",
        model: process.env.OLLAMA_MODEL || "llama3.1",
        async chat(messages, options) {
            const ollamaMessages = convertMessages(messages, options?.system);
            const ollamaTools = options?.tools ? convertTools(options.tools) : undefined;

            const body: any = {
                model: this.model,
                messages: ollamaMessages,
                stream: false,
                options: {
                    num_predict: options?.maxTokens || 4096,
                },
            };
            if (ollamaTools && ollamaTools.length > 0) {
                body.tools = ollamaTools;
            }

            const response = await fetch(`${baseUrl}/api/chat`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(300_000), // 5 min timeout for local models
            });

            if (!response.ok) {
                const errText = await response.text().catch(() => response.statusText);
                throw new ProviderError(`Ollama error (${response.status}): ${errText.substring(0, 200)}`, "ollama");
            }
            const data: any = await response.json();
            const msg = data.message || {};

            // Convert Ollama tool_calls response → Anthropic tool_use content blocks
            if (msg.tool_calls && msg.tool_calls.length > 0) {
                const content: any[] = [];

                // Include any text content
                if (msg.content) {
                    content.push({ type: "text", text: msg.content });
                }

                // Convert each tool call to Anthropic format
                for (const tc of msg.tool_calls) {
                    const fn = tc.function || {};
                    content.push({
                        type: "tool_use",
                        id: tc.id || `toolu_ollama_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                        name: fn.name,
                        input: typeof fn.arguments === "string"
                            ? JSON.parse(fn.arguments)
                            : (fn.arguments || {}),
                    });
                }

                return {
                    content,
                    model: data.model || this.model,
                    stop_reason: "tool_use",
                    usage: {
                        input_tokens: data.prompt_eval_count || 0,
                        output_tokens: data.eval_count || 0,
                    },
                };
            }

            // Regular text response
            return {
                content: [{ type: "text" as const, text: msg.content || "" }],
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

// Groq (ultra-fast cloud inference, free tier — with full tool calling)
registerProvider("groq", () => {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new ProviderError("GROQ_API_KEY not set", "groq");

    /** Convert Anthropic-format tools → OpenAI-format tools */
    function convertTools(anthropicTools: unknown[]): unknown[] {
        return anthropicTools.map((tool: any) => ({
            type: "function",
            function: {
                name: tool.name,
                description: tool.description || "",
                parameters: tool.input_schema || { type: "object", properties: {} },
            },
        }));
    }

    /** Convert Anthropic-format messages → OpenAI-format messages */
    function convertMessages(messages: LLMMessage[], systemPrompt?: string | unknown[]): any[] {
        const result: any[] = [];

        if (systemPrompt) {
            const systemText = typeof systemPrompt === "string"
                ? systemPrompt
                : (systemPrompt as any[]).map((b: any) => b.text || JSON.stringify(b)).join("\n");
            result.push({ role: "system", content: systemText });
        }

        for (const msg of messages) {
            if (typeof msg.content === "string") {
                result.push({ role: msg.role === "tool" ? "tool" : msg.role, content: msg.content });
                continue;
            }

            const blocks = msg.content as any[];

            if (msg.role === "assistant") {
                const toolUseBlocks = blocks.filter(b => b.type === "tool_use");
                const textBlocks = blocks.filter(b => b.type === "text");
                const textContent = textBlocks.map(b => b.text || "").join("\n").trim();

                if (toolUseBlocks.length > 0) {
                    result.push({
                        role: "assistant",
                        content: textContent || null,
                        tool_calls: toolUseBlocks.map((b: any) => ({
                            id: b.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                            type: "function",
                            function: {
                                name: b.name,
                                arguments: typeof b.input === "string" ? b.input : JSON.stringify(b.input || {}),
                            },
                        })),
                    });
                } else {
                    result.push({ role: "assistant", content: textContent });
                }
            } else if (msg.role === "user") {
                const toolResults = blocks.filter(b => b.type === "tool_result");
                const textBlocks = blocks.filter(b => b.type === "text");

                for (const tr of toolResults) {
                    const content = typeof tr.content === "string"
                        ? tr.content
                        : JSON.stringify(tr.content);
                    result.push({
                        role: "tool",
                        tool_call_id: tr.tool_use_id || "unknown",
                        content: content || "(no output)",
                    });
                }

                const textContent = textBlocks.map(b => b.text || "").join("\n").trim();
                if (textContent) {
                    result.push({ role: "user", content: textContent });
                }
            } else {
                const text = blocks.map(b => b.text || JSON.stringify(b)).join("\n");
                result.push({ role: msg.role, content: text });
            }
        }

        return result;
    }

    return {
        name: "groq",
        model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        async chat(messages, options) {
            const groqMessages = convertMessages(messages, options?.system);
            const groqTools = options?.tools ? convertTools(options.tools) : undefined;

            const body: any = {
                model: this.model,
                max_tokens: options?.maxTokens || 4096,
                messages: groqMessages,
            };
            if (groqTools && groqTools.length > 0) {
                body.tools = groqTools;
                body.tool_choice = "auto";
            }

            const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`,
                },
                body: JSON.stringify(body),
            });

            if (!response.ok) {
                const errText = await response.text().catch(() => response.statusText);
                throw new ProviderError(`Groq error (${response.status}): ${errText.substring(0, 300)}`, "groq");
            }
            const data: any = await response.json();
            const choice = data.choices[0];
            const msg = choice.message;

            // Handle tool calls response → Anthropic tool_use content blocks
            if (msg.tool_calls && msg.tool_calls.length > 0) {
                const content: any[] = [];

                if (msg.content) {
                    content.push({ type: "text", text: msg.content });
                }

                for (const tc of msg.tool_calls) {
                    const fn = tc.function || {};
                    content.push({
                        type: "tool_use",
                        id: tc.id || `toolu_groq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                        name: fn.name,
                        input: typeof fn.arguments === "string"
                            ? JSON.parse(fn.arguments)
                            : (fn.arguments || {}),
                    });
                }

                return {
                    content,
                    model: data.model,
                    stop_reason: "tool_use",
                    usage: {
                        input_tokens: data.usage?.prompt_tokens || 0,
                        output_tokens: data.usage?.completion_tokens || 0,
                    },
                };
            }

            // Regular text response
            return {
                content: [{ type: "text" as const, text: msg.content || "" }],
                model: data.model,
                stop_reason: choice.finish_reason === "stop" ? "end_turn" : (choice.finish_reason || "end_turn"),
                usage: {
                    input_tokens: data.usage?.prompt_tokens || 0,
                    output_tokens: data.usage?.completion_tokens || 0,
                },
            };
        },
    };
});
