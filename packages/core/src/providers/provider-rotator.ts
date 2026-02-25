/**
 * ProviderRotator — Transparent LLM provider with fallback chain and circuit breaker.
 *
 * Implements LLMProvider so agent.ts sees a single provider.
 * Internally manages: retry with exponential backoff, circuit breaker per provider,
 * and fallback chain across multiple providers.
 *
 * Better than OpenClaw's simple retry:
 * - Per-provider circuit breaker with half-open testing
 * - Error classification (fatal vs retryable)
 * - Streaming fallback (chat() when chatStream unavailable)
 * - EventBus integration for live observability
 */

import type { ProviderName, LLMMessage, LLMResponse } from "@orbis/shared";
import { ProviderError } from "@orbis/shared";
import type { LLMProvider, ChatOptions } from "./factory.js";
import { createProvider } from "./factory.js";
import { eventBus } from "../events/event-bus.js";
import { logger } from "../logger.js";

// ─── Error Classification ────────────────────────────────

interface ClassifiedError {
    retryable: boolean;
    statusCode: number | null;
    message: string;
}

function classifyError(err: unknown): ClassifiedError {
    const message = (err as Error)?.message || String(err);

    // Extract HTTP status from error message patterns
    const statusMatch = message.match(/\((\d{3})\)/);
    const statusCode = statusMatch ? parseInt(statusMatch[1], 10) : null;

    // Fatal errors — skip immediately, move to next provider
    const fatalStatuses = [401, 403];
    const fatalPatterns = [
        /invalid.*key/i,
        /unauthorized/i,
        /forbidden/i,
        /api.*key.*not.*set/i,
        /not.*registered/i,
    ];

    if (statusCode && fatalStatuses.includes(statusCode)) {
        return { retryable: false, statusCode, message };
    }
    if (fatalPatterns.some(p => p.test(message))) {
        return { retryable: false, statusCode, message };
    }

    // Retryable errors
    const retryableStatuses = [429, 500, 502, 503, 504];
    const retryablePatterns = [
        /timeout/i,
        /econnreset/i,
        /econnrefused/i,
        /socket hang up/i,
        /network/i,
        /rate.?limit/i,
        /overloaded/i,
    ];

    if (statusCode && retryableStatuses.includes(statusCode)) {
        return { retryable: true, statusCode, message };
    }
    if (retryablePatterns.some(p => p.test(message))) {
        return { retryable: true, statusCode, message };
    }

    // Default: retryable (conservative — try again rather than giving up)
    return { retryable: true, statusCode, message };
}

// ─── Circuit Breaker (per provider) ─────────────────────

interface CircuitState {
    failures: number;
    state: "closed" | "open" | "half-open";
    openUntil: number;
    lastSuccess: number;
    lastFailure: number;
    totalRequests: number;
    totalFailures: number;
}

// ─── Config ─────────────────────────────────────────────

export interface ProviderRotatorConfig {
    maxRetries: number;
    initialBackoffMs: number;
    maxBackoffMs: number;
    circuitThreshold: number;
    circuitCooldownMs: number;
}

// ─── ProviderRotator Class ──────────────────────────────

export class ProviderRotator implements LLMProvider {
    readonly name: ProviderName;
    readonly model: string;

    private chain: LLMProvider[];
    private circuits: Map<string, CircuitState> = new Map();
    private config: ProviderRotatorConfig;
    private log = logger.child({ module: "provider-rotator" });
    private lastUsedProvider: ProviderName;

    constructor(
        primaryProvider: ProviderName,
        fallbackProviders: ProviderName[],
        config?: Partial<ProviderRotatorConfig>,
    ) {
        this.config = {
            maxRetries: parseInt(process.env.LLM_RETRY_MAX || "2", 10),
            initialBackoffMs: parseInt(process.env.LLM_RETRY_BACKOFF_MS || "500", 10),
            maxBackoffMs: 30_000,
            circuitThreshold: parseInt(process.env.LLM_CIRCUIT_BREAKER_THRESHOLD || "5", 10),
            circuitCooldownMs: parseInt(process.env.LLM_CIRCUIT_BREAKER_COOLDOWN_MS || "60000", 10),
            ...config,
        };

        // Build provider chain — primary first, then fallbacks.
        // Wrap each in try/catch so a missing API key doesn't prevent chain init.
        this.chain = [];
        const allProviders = [primaryProvider, ...fallbackProviders];

        for (const providerName of allProviders) {
            try {
                const provider = createProvider(providerName);
                this.chain.push(provider);
                this.circuits.set(providerName, {
                    failures: 0,
                    state: "closed",
                    openUntil: 0,
                    lastSuccess: 0,
                    lastFailure: 0,
                    totalRequests: 0,
                    totalFailures: 0,
                });
            } catch (err) {
                this.log.warn({ provider: providerName, err },
                    "Failed to initialize provider — skipping in chain");
            }
        }

        if (this.chain.length === 0) {
            throw new ProviderError(
                "No providers could be initialized. Check your API keys.",
                primaryProvider,
            );
        }

        // Expose the primary provider's identity
        this.name = this.chain[0].name;
        this.model = this.chain[0].model;
        this.lastUsedProvider = this.chain[0].name;

        this.log.info({
            primary: this.chain[0].name,
            chain: this.chain.map(p => p.name),
            maxRetries: this.config.maxRetries,
            circuitThreshold: this.config.circuitThreshold,
        }, "Provider rotator initialized");
    }

    /** Which provider handled the last request */
    getLastUsedProvider(): ProviderName {
        return this.lastUsedProvider;
    }

    /** Get health status for all providers in the chain */
    getHealthStatus(): Array<{
        name: ProviderName;
        model: string;
        state: string;
        consecutiveFailures: number;
        lastSuccess: Date | null;
        lastFailure: Date | null;
        circuitOpenUntil: Date | null;
        totalRequests: number;
        totalFailures: number;
    }> {
        return this.chain.map(p => {
            const circuit = this.circuits.get(p.name)!;
            return {
                name: p.name,
                model: p.model,
                state: this.getProviderState(p.name),
                consecutiveFailures: circuit.failures,
                lastSuccess: circuit.lastSuccess ? new Date(circuit.lastSuccess) : null,
                lastFailure: circuit.lastFailure ? new Date(circuit.lastFailure) : null,
                circuitOpenUntil: circuit.state === "open"
                    ? new Date(circuit.openUntil) : null,
                totalRequests: circuit.totalRequests,
                totalFailures: circuit.totalFailures,
            };
        });
    }

    // ─── LLMProvider interface ───────────────────────────

    async chat(messages: LLMMessage[], options?: ChatOptions): Promise<LLMResponse> {
        return this.executeWithRotation(
            (provider) => provider.chat(messages, options),
        );
    }

    async chatStream(
        messages: LLMMessage[],
        options: ChatOptions | undefined,
        onText: (text: string) => void,
    ): Promise<LLMResponse> {
        return this.executeWithRotation(
            (provider) => {
                if (provider.chatStream) {
                    return provider.chatStream(messages, options, onText);
                }
                // Fallback: non-streaming chat, emit full text at end
                return provider.chat(messages, options).then(response => {
                    const text = response.content
                        .filter(b => b.type === "text")
                        .map(b => b.text || "")
                        .join("");
                    if (text) onText(text);
                    return response;
                });
            },
        );
    }

    // ─── Core rotation logic ─────────────────────────────

    private async executeWithRotation(
        fn: (provider: LLMProvider) => Promise<LLMResponse>,
    ): Promise<LLMResponse> {
        let lastError: Error | null = null;
        const primaryName = this.chain[0].name;

        for (const provider of this.chain) {
            const circuit = this.circuits.get(provider.name)!;

            // Skip if circuit is open (unless cooldown expired → half-open)
            if (circuit.state === "open") {
                if (Date.now() < circuit.openUntil) {
                    continue;
                }
                circuit.state = "half-open";
                this.log.info({ provider: provider.name }, "Circuit half-open, testing");
            }

            const result = await this.tryProvider(provider, fn);
            if (result.success) {
                // Log provider switch if we fell back
                if (provider.name !== primaryName && lastError) {
                    eventBus.emit({
                        type: "provider.switch",
                        fromProvider: primaryName,
                        toProvider: provider.name,
                        reason: lastError.message.substring(0, 200),
                    });
                }
                this.lastUsedProvider = provider.name;
                return result.response!;
            }

            lastError = result.error!;
        }

        // All providers exhausted
        eventBus.emit({
            type: "provider.exhausted",
            providers: this.chain.map(p => p.name),
            lastError: lastError?.message || "Unknown error",
        });

        throw new ProviderError(
            `All providers exhausted. Last error: ${lastError?.message}`,
            this.name,
        );
    }

    private async tryProvider(
        provider: LLMProvider,
        fn: (provider: LLMProvider) => Promise<LLMResponse>,
    ): Promise<{ success: boolean; response?: LLMResponse; error?: Error }> {
        const circuit = this.circuits.get(provider.name)!;

        for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
            circuit.totalRequests++;

            try {
                const response = await fn(provider);
                this.onSuccess(provider.name);
                return { success: true, response };
            } catch (err) {
                const classified = classifyError(err);

                if (!classified.retryable) {
                    // Fatal — don't retry, don't count toward circuit breaker
                    this.log.warn({
                        provider: provider.name, attempt,
                        statusCode: classified.statusCode,
                    }, `Fatal error, skipping: ${classified.message.substring(0, 100)}`);
                    return { success: false, error: err as Error };
                }

                this.onFailure(provider.name);

                if (attempt < this.config.maxRetries) {
                    eventBus.emit({
                        type: "provider.retry",
                        provider: provider.name,
                        attempt: attempt + 1,
                        error: classified.message.substring(0, 200),
                    });

                    const delay = Math.min(
                        this.config.initialBackoffMs * Math.pow(2, attempt),
                        this.config.maxBackoffMs,
                    );
                    this.log.warn({
                        provider: provider.name,
                        attempt: attempt + 1,
                        nextRetryMs: delay,
                    }, `Retryable error: ${classified.message.substring(0, 100)}`);
                    await this.sleep(delay);
                }
            }
        }

        return {
            success: false,
            error: new Error(`Provider ${provider.name} failed after ${this.config.maxRetries + 1} attempts`),
        };
    }

    // ─── Circuit breaker state transitions ───────────────

    private onSuccess(providerName: string): void {
        const circuit = this.circuits.get(providerName)!;
        const wasOpen = circuit.state === "half-open";
        circuit.failures = 0;
        circuit.state = "closed";
        circuit.lastSuccess = Date.now();

        if (wasOpen) {
            this.log.info({ provider: providerName }, "Circuit closed (recovered)");
            eventBus.emit({ type: "provider.circuit_close", provider: providerName });
        }
    }

    private onFailure(providerName: string): void {
        const circuit = this.circuits.get(providerName)!;
        circuit.failures++;
        circuit.totalFailures++;
        circuit.lastFailure = Date.now();

        if (circuit.state === "half-open") {
            circuit.state = "open";
            circuit.openUntil = Date.now() + this.config.circuitCooldownMs;
            this.log.warn({ provider: providerName }, "Circuit reopened (half-open test failed)");
            return;
        }

        if (circuit.failures >= this.config.circuitThreshold) {
            circuit.state = "open";
            circuit.openUntil = Date.now() + this.config.circuitCooldownMs;
            this.log.error({
                provider: providerName,
                failures: circuit.failures,
                cooldownMs: this.config.circuitCooldownMs,
            }, "Circuit OPEN — provider disabled temporarily");
            eventBus.emit({
                type: "provider.circuit_open",
                provider: providerName,
                failures: circuit.failures,
                cooldownMs: this.config.circuitCooldownMs,
            });
        }
    }

    private getProviderState(providerName: string): string {
        const circuit = this.circuits.get(providerName);
        if (!circuit) return "unknown";
        if (circuit.state === "open" && Date.now() < circuit.openUntil) return "open";
        if (circuit.state === "half-open") return "degraded";
        if (circuit.failures > 0) return "degraded";
        return "healthy";
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

// ─── Factory Function ───────────────────────────────────

export function createProviderRotator(
    config?: Partial<ProviderRotatorConfig>,
): ProviderRotator {
    const primary = (process.env.LLM_PROVIDER || "anthropic") as ProviderName;
    const fallbacksRaw = process.env.LLM_FALLBACK_PROVIDERS || "";
    const fallbacks = fallbacksRaw
        .split(",")
        .map(s => s.trim())
        .filter(Boolean) as ProviderName[];

    return new ProviderRotator(primary, fallbacks, config);
}
