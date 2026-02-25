/**
 * AgentClient — Outbound A2A client for calling external agents.
 *
 * Registers external agent configurations and invokes them via HTTP.
 * Supports capability discovery and correlation tracking.
 */

import { randomUUID } from "crypto";

export interface ExternalAgentConfig {
    id: string;
    name: string;
    url: string;
    apiKey: string;
    capabilities?: string[];
    timeout?: number;
}

export interface AgentCallResult {
    success: boolean;
    response: string;
    correlationId: string;
    proof?: {
        proofHash: string;
        timestamp: string;
    };
    durationMs: number;
    error?: string;
}

export class AgentClient {
    private agents = new Map<string, ExternalAgentConfig>();

    /** Register an external agent */
    registerAgent(config: ExternalAgentConfig): void {
        this.agents.set(config.id, config);
        console.log(`[AGENT-CLIENT] Registered external agent: ${config.name} (${config.id})`);
    }

    /** Remove an external agent */
    unregisterAgent(agentId: string): void {
        this.agents.delete(agentId);
    }

    /** List registered external agents */
    listAgents(): ExternalAgentConfig[] {
        return Array.from(this.agents.values()).map(a => ({
            ...a,
            apiKey: "***", // Redact API key
        }));
    }

    /** Call an external agent with a task */
    async invoke(
        agentId: string,
        task: string,
        context?: Record<string, unknown>,
    ): Promise<AgentCallResult> {
        const agent = this.agents.get(agentId);
        if (!agent) {
            return {
                success: false,
                response: "",
                correlationId: "",
                durationMs: 0,
                error: `Agent "${agentId}" not registered`,
            };
        }

        const correlationId = `cor_${randomUUID().replace(/-/g, "").substring(0, 16)}`;
        const start = Date.now();
        const timeout = agent.timeout || 120_000;

        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeout);

            const res = await fetch(`${agent.url}/api/agent/invoke`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Agent-Key": agent.apiKey,
                },
                body: JSON.stringify({
                    task,
                    context,
                    correlationId,
                    agentId: "orbis",
                }),
                signal: controller.signal,
            });

            clearTimeout(timer);
            const data = await res.json().catch(() => ({ error: "Failed to parse response" })) as Record<string, any>;
            const durationMs = Date.now() - start;

            if (!res.ok) {
                return {
                    success: false,
                    response: "",
                    correlationId,
                    durationMs,
                    error: data.error || `HTTP ${res.status}`,
                };
            }

            return {
                success: true,
                response: data.response || "",
                correlationId: data.correlationId || correlationId,
                proof: data.executionProof,
                durationMs,
            };
        } catch (err) {
            return {
                success: false,
                response: "",
                correlationId,
                durationMs: Date.now() - start,
                error: (err as Error).message,
            };
        }
    }

    /** Discover capabilities of an external agent */
    async discoverCapabilities(agentId: string): Promise<string[]> {
        const agent = this.agents.get(agentId);
        if (!agent) return [];

        try {
            const res = await fetch(`${agent.url}/api/agent/capabilities`, {
                headers: { "X-Agent-Key": agent.apiKey },
                signal: AbortSignal.timeout(10_000),
            });

            if (!res.ok) return [];
            const data = await res.json() as Record<string, any>;
            return data.capabilities || data.tools || [];
        } catch {
            return [];
        }
    }
}
