/**
 * Multi-Agent Orchestrator — Agent-to-Agent collaboration.
 *
 * Features:
 * - Orchestrator agent that delegates tasks to specialist agents
 * - Agent roles: researcher, writer, coder, analyst, reviewer
 * - Message passing between agents with correlation tracking
 * - Concurrent agent execution for independent subtasks
 * - Result aggregation and synthesis
 *
 * Architecture:
 * - Orchestrator analyzes the goal and creates a delegation plan
 * - Each specialist agent runs in its own context (isolated session)
 * - Agents communicate via the orchestrator (star topology, not mesh)
 * - Orchestrator synthesizes final response from all agent outputs
 *
 * Usage:
 *   const multi = new MultiAgentOrchestrator(provider, pluginManager, db);
 *   const result = await multi.execute(userId, "Write a research report on...");
 */

import type { ProviderName, AgentIdentity, AgentMessage, MultiAgentSession, OrbisEvent } from "@orbis/shared";
import { generateId } from "@orbis/shared";

export type MultiAgentEventHandler = (event: OrbisEvent) => void;

export interface AgentConfig {
    id: string;
    name: string;
    role: string;
    systemPrompt: string;
    capabilities: string[];
}

export interface DelegationPlan {
    goal: string;
    tasks: {
        agentRole: string;
        instruction: string;
        dependsOn: string[];
    }[];
}

/** Built-in specialist agent definitions */
const SPECIALIST_AGENTS: AgentConfig[] = [
    {
        id: "researcher",
        name: "Research Agent",
        role: "researcher",
        systemPrompt: "You are a research specialist. Your job is to gather, analyze, and synthesize information. Be thorough, cite sources when possible, and provide structured findings.",
        capabilities: ["google_search", "web_scrape", "browser_navigate"],
    },
    {
        id: "writer",
        name: "Writing Agent",
        role: "writer",
        systemPrompt: "You are a professional writer. Your job is to create well-structured, clear, and engaging content based on provided information and instructions.",
        capabilities: ["file_generate"],
    },
    {
        id: "analyst",
        name: "Analysis Agent",
        role: "analyst",
        systemPrompt: "You are a data analyst. Your job is to analyze data, identify patterns, create summaries, and provide actionable insights.",
        capabilities: ["csv_parse", "file_read"],
    },
    {
        id: "coder",
        name: "Code Agent",
        role: "coder",
        systemPrompt: "You are a software engineer. Your job is to write, review, and debug code. Provide clean, well-documented solutions.",
        capabilities: ["file_generate", "file_read"],
    },
    {
        id: "reviewer",
        name: "Review Agent",
        role: "reviewer",
        systemPrompt: "You are a quality reviewer. Your job is to review work from other agents, check for errors, suggest improvements, and ensure quality standards.",
        capabilities: [],
    },
];

export class MultiAgentOrchestrator {
    private provider: any;
    private agents: Map<string, AgentConfig> = new Map();
    private sessions: Map<string, MultiAgentSession> = new Map();
    private eventHandler?: MultiAgentEventHandler;

    constructor(
        private providerFactory: (name: ProviderName) => any,
        private providerName: ProviderName = "anthropic",
    ) {
        // Register built-in agents
        for (const agent of SPECIALIST_AGENTS) {
            this.agents.set(agent.id, agent);
        }
    }

    /** Set event handler for progress notifications */
    onEvent(handler: MultiAgentEventHandler): void {
        this.eventHandler = handler;
    }

    private emit(event: OrbisEvent): void {
        this.eventHandler?.(event);
    }

    /** Register a custom specialist agent */
    registerAgent(config: AgentConfig): void {
        this.agents.set(config.id, config);
    }

    /** Execute a multi-agent task */
    async execute(
        userId: string,
        goal: string,
        maxRounds: number = 5,
    ): Promise<{ response: string; session: MultiAgentSession }> {
        const session: MultiAgentSession = {
            id: generateId(),
            orchestratorId: "orchestrator",
            agents: [],
            goal,
            status: "active",
            messages: [],
            createdAt: new Date(),
        };
        this.sessions.set(session.id, session);

        try {
            // 1. Plan: Orchestrator decides which agents to involve
            this.emit({
                type: "multi_agent.planning",
                sessionId: session.id,
                goal,
            });
            const plan = await this.createPlan(goal);

            // 2. Track participating agents
            session.agents = plan.tasks.map(t => {
                const agent = this.agents.get(t.agentRole);
                return {
                    id: agent?.id || t.agentRole,
                    name: agent?.name || t.agentRole,
                    role: t.agentRole,
                    capabilities: agent?.capabilities || [],
                };
            });

            // 3. Execute tasks (respecting dependencies)
            const results = new Map<string, string>();
            const completed = new Set<string>();

            for (let round = 0; round < maxRounds; round++) {
                // Find tasks whose dependencies are met
                const ready = plan.tasks.filter((t, i) =>
                    !completed.has(String(i)) &&
                    t.dependsOn.every(dep => completed.has(dep)),
                );

                if (ready.length === 0) break;

                // Execute ready tasks concurrently
                const taskPromises = ready.map(async (task) => {
                    const taskIndex = String(plan.tasks.indexOf(task));
                    const agent = this.agents.get(task.agentRole) || SPECIALIST_AGENTS[0];

                    // Build context from dependency results
                    const context = task.dependsOn
                        .map(dep => results.get(dep))
                        .filter(Boolean)
                        .join("\n\n---\n\n");

                    const fullInstruction = context
                        ? `${task.instruction}\n\nContext from previous steps:\n${context}`
                        : task.instruction;

                    // Emit delegation event
                    this.emit({
                        type: "multi_agent.delegating",
                        sessionId: session.id,
                        agentId: agent.id,
                        agentRole: task.agentRole,
                        instruction: task.instruction,
                    });

                    // Record delegation message
                    session.messages.push({
                        fromAgent: "orchestrator",
                        toAgent: agent.id,
                        content: fullInstruction,
                        type: "delegate",
                        correlationId: taskIndex,
                        timestamp: new Date(),
                    });

                    // Execute agent task
                    const result = await this.runAgent(agent, fullInstruction);

                    // Record response
                    session.messages.push({
                        fromAgent: agent.id,
                        toAgent: "orchestrator",
                        content: result,
                        type: "report",
                        correlationId: taskIndex,
                        timestamp: new Date(),
                    });

                    results.set(taskIndex, result);
                    completed.add(taskIndex);
                });

                await Promise.all(taskPromises);
            }

            // 4. Synthesize final response
            this.emit({
                type: "multi_agent.synthesizing",
                sessionId: session.id,
                agentCount: completed.size,
            });
            const allResults = Array.from(results.entries())
                .map(([idx, result]) => {
                    const task = plan.tasks[parseInt(idx, 10)];
                    return `## ${task.agentRole}: ${task.instruction}\n\n${result}`;
                })
                .join("\n\n---\n\n");

            const finalResponse = await this.synthesize(goal, allResults);

            session.status = "completed";
            this.emit({
                type: "multi_agent.completed",
                sessionId: session.id,
                status: "completed",
                messageCount: session.messages.length,
            });
            return { response: finalResponse, session };

        } catch (err) {
            session.status = "failed";
            return {
                response: `Multi-agent task failed: ${(err as Error).message}`,
                session,
            };
        }
    }

    /** Get session details */
    getSession(id: string): MultiAgentSession | undefined {
        return this.sessions.get(id);
    }

    // ─── Private ────────────────────────────────────────

    private async createPlan(goal: string): Promise<DelegationPlan> {
        const provider = this.providerFactory(this.providerName);

        const response = await provider.chat([
            {
                role: "system",
                content: `You are a task orchestrator. Given a goal, create a delegation plan.
Available agents: ${Array.from(this.agents.values()).map(a => `${a.id} (${a.role})`).join(", ")}

Respond with a JSON object:
{
  "goal": "the goal",
  "tasks": [
    { "agentRole": "researcher", "instruction": "specific task", "dependsOn": [] },
    { "agentRole": "writer", "instruction": "specific task", "dependsOn": ["0"] }
  ]
}

dependsOn contains the string indices of tasks that must complete first.
Keep plans concise: 2-4 tasks max. Not every goal needs all agents.`,
            },
            { role: "user", content: goal },
        ]);

        const text = response.content.find((c: any) => c.type === "text")?.text || "{}";
        try {
            // Extract JSON from potential markdown code blocks
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            return JSON.parse(jsonMatch?.[0] || "{}") as DelegationPlan;
        } catch {
            // Fallback: single-agent plan
            return {
                goal,
                tasks: [{ agentRole: "researcher", instruction: goal, dependsOn: [] }],
            };
        }
    }

    private async runAgent(agent: AgentConfig, instruction: string): Promise<string> {
        const provider = this.providerFactory(this.providerName);

        const response = await provider.chat([
            { role: "system", content: agent.systemPrompt },
            { role: "user", content: instruction },
        ]);

        return response.content.find((c: any) => c.type === "text")?.text || "No output";
    }

    private async synthesize(goal: string, agentOutputs: string): Promise<string> {
        const provider = this.providerFactory(this.providerName);

        const response = await provider.chat([
            {
                role: "system",
                content: "You are a synthesis agent. Combine the outputs from multiple specialist agents into a single, coherent, well-structured response. Remove redundancy, resolve conflicts, and present the best answer.",
            },
            {
                role: "user",
                content: `Goal: ${goal}\n\nAgent outputs:\n\n${agentOutputs}`,
            },
        ]);

        return response.content.find((c: any) => c.type === "text")?.text || agentOutputs;
    }
}
