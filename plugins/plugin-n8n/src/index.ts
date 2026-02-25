/**
 * n8n Workflow Automation Plugin — Create, manage, and execute n8n workflows.
 *
 * Connects to a real n8n instance via its REST API (v1).
 * The agent can build complete workflows from natural language,
 * activate/deactivate them, trigger executions, and inspect results.
 *
 * Requires: N8N_BASE_URL and N8N_API_KEY in environment.
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";

// ─── n8n API Client ──────────────────────────────────────

interface N8nConfig {
    baseUrl: string;
    apiKey: string;
}

interface N8nWorkflow {
    id: string;
    name: string;
    active: boolean;
    nodes: N8nNode[];
    connections: Record<string, unknown>;
    settings?: Record<string, unknown>;
    tags?: Array<{ id: string; name: string }>;
    createdAt?: string;
    updatedAt?: string;
}

interface N8nNode {
    id?: string;
    name: string;
    type: string;
    typeVersion: number;
    position: [number, number];
    parameters: Record<string, unknown>;
    credentials?: Record<string, { id: string; name: string }>;
}

interface N8nExecution {
    id: string;
    finished: boolean;
    mode: string;
    startedAt: string;
    stoppedAt?: string;
    workflowId: string;
    status: string;
    data?: {
        resultData?: {
            runData?: Record<string, unknown>;
        };
    };
}

class N8nClient {
    private baseUrl: string;
    private apiKey: string;

    constructor(config: N8nConfig) {
        this.baseUrl = config.baseUrl.replace(/\/$/, "");
        this.apiKey = config.apiKey;
    }

    private async request<T>(
        method: string,
        path: string,
        body?: unknown,
    ): Promise<T> {
        const url = `${this.baseUrl}/api/v1${path}`;
        const headers: Record<string, string> = {
            "X-N8N-API-KEY": this.apiKey,
            "Content-Type": "application/json",
        };

        const res = await fetch(url, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
        });

        if (!res.ok) {
            const text = await res.text().catch(() => "Unknown error");
            throw new Error(`n8n API ${method} ${path} failed (${res.status}): ${text}`);
        }

        if (res.status === 204) return {} as T;
        return res.json() as Promise<T>;
    }

    // ── Workflows ────────────────────────────────────────

    async listWorkflows(limit = 50): Promise<{ data: N8nWorkflow[] }> {
        return this.request("GET", `/workflows?limit=${limit}`);
    }

    async getWorkflow(id: string): Promise<N8nWorkflow> {
        return this.request("GET", `/workflows/${id}`);
    }

    async createWorkflow(workflow: {
        name: string;
        nodes: N8nNode[];
        connections: Record<string, unknown>;
        settings?: Record<string, unknown>;
    }): Promise<N8nWorkflow> {
        return this.request("POST", "/workflows", workflow);
    }

    async updateWorkflow(
        id: string,
        data: Partial<N8nWorkflow>,
    ): Promise<N8nWorkflow> {
        return this.request("PUT", `/workflows/${id}`, data);
    }

    async deleteWorkflow(id: string): Promise<void> {
        await this.request("DELETE", `/workflows/${id}`);
    }

    async activateWorkflow(id: string): Promise<N8nWorkflow> {
        return this.request("POST", `/workflows/${id}/activate`);
    }

    async deactivateWorkflow(id: string): Promise<N8nWorkflow> {
        return this.request("POST", `/workflows/${id}/deactivate`);
    }

    // ── Executions ───────────────────────────────────────

    async executeWorkflow(id: string, data?: Record<string, unknown>): Promise<N8nExecution> {
        return this.request("POST", `/workflows/${id}/run`, data || {});
    }

    async getExecution(id: string): Promise<N8nExecution> {
        return this.request("GET", `/executions/${id}`);
    }

    async listExecutions(workflowId?: string, limit = 20): Promise<{ data: N8nExecution[] }> {
        const params = new URLSearchParams({ limit: String(limit) });
        if (workflowId) params.set("workflowId", workflowId);
        return this.request("GET", `/executions?${params}`);
    }

    // ── Health Check ─────────────────────────────────────

    async healthCheck(): Promise<boolean> {
        try {
            await this.listWorkflows(1);
            return true;
        } catch {
            return false;
        }
    }
}

// ─── Tool Definitions ────────────────────────────────────

const tools: ToolDefinition[] = [
    {
        name: "n8n_list_workflows",
        description: "List all workflows in the connected n8n instance. Returns workflow names, IDs, and active status.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "limit", type: "number", description: "Max workflows to return (default: 50)", required: false },
        ],
    },
    {
        name: "n8n_get_workflow",
        description: "Get full details of an n8n workflow including all nodes, connections, and settings.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "workflow_id", type: "string", description: "The workflow ID to retrieve", required: true },
        ],
    },
    {
        name: "n8n_create_workflow",
        description: "Create a new n8n workflow from a JSON definition. Provide the workflow name, nodes (with types, parameters, positions), and connections between nodes. The workflow is created inactive by default.",
        category: "automation",
        riskLevel: "high",
        cost: 5,
        parameters: [
            { name: "name", type: "string", description: "Workflow name", required: true },
            { name: "nodes", type: "array", description: "Array of node objects. Each node: { name, type, typeVersion, position: [x,y], parameters: {} }. Common types: 'n8n-nodes-base.webhook', 'n8n-nodes-base.httpRequest', 'n8n-nodes-base.set', 'n8n-nodes-base.if', 'n8n-nodes-base.code', 'n8n-nodes-base.emailSend', 'n8n-nodes-base.slack', 'n8n-nodes-base.googleSheets', 'n8n-nodes-base.scheduleTrigger'", required: true },
            { name: "connections", type: "object", description: "Connection map between nodes: { 'SourceNodeName': { main: [[{ node: 'TargetNodeName', type: 'main', index: 0 }]] } }", required: true },
            { name: "settings", type: "object", description: "Optional workflow settings (executionOrder, timezone, etc.)", required: false },
        ],
    },
    {
        name: "n8n_update_workflow",
        description: "Update an existing n8n workflow. Provide the fields to change (name, nodes, connections, settings).",
        category: "automation",
        riskLevel: "high",
        cost: 3,
        parameters: [
            { name: "workflow_id", type: "string", description: "The workflow ID to update", required: true },
            { name: "name", type: "string", description: "New workflow name", required: false },
            { name: "nodes", type: "array", description: "Updated array of nodes", required: false },
            { name: "connections", type: "object", description: "Updated connections", required: false },
            { name: "settings", type: "object", description: "Updated settings", required: false },
        ],
    },
    {
        name: "n8n_activate_workflow",
        description: "Activate an n8n workflow so its triggers start running (webhooks, schedules, etc.).",
        category: "automation",
        riskLevel: "high",
        cost: 2,
        parameters: [
            { name: "workflow_id", type: "string", description: "The workflow ID to activate", required: true },
        ],
    },
    {
        name: "n8n_deactivate_workflow",
        description: "Deactivate an n8n workflow, stopping all its triggers.",
        category: "automation",
        riskLevel: "medium",
        cost: 1,
        parameters: [
            { name: "workflow_id", type: "string", description: "The workflow ID to deactivate", required: true },
        ],
    },
    {
        name: "n8n_execute_workflow",
        description: "Manually trigger/execute an n8n workflow. Optionally pass input data that the first node will receive.",
        category: "automation",
        riskLevel: "high",
        cost: 5,
        parameters: [
            { name: "workflow_id", type: "string", description: "The workflow ID to execute", required: true },
            { name: "data", type: "object", description: "Input data to pass to the workflow (available in the first node)", required: false },
        ],
    },
    {
        name: "n8n_delete_workflow",
        description: "Permanently delete an n8n workflow. This cannot be undone.",
        category: "automation",
        riskLevel: "critical",
        cost: 2,
        parameters: [
            { name: "workflow_id", type: "string", description: "The workflow ID to delete", required: true },
        ],
    },
    {
        name: "n8n_list_executions",
        description: "List recent executions for all workflows or a specific workflow. Shows status, timing, and results.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "workflow_id", type: "string", description: "Filter by workflow ID (optional)", required: false },
            { name: "limit", type: "number", description: "Max executions to return (default: 20)", required: false },
        ],
    },
    {
        name: "n8n_get_execution",
        description: "Get detailed results of a specific workflow execution, including output data from each node.",
        category: "automation",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "execution_id", type: "string", description: "The execution ID to retrieve", required: true },
        ],
    },
    {
        name: "n8n_status",
        description: "Check if the n8n instance is reachable and the API key is valid.",
        category: "automation",
        riskLevel: "low",
        cost: 0,
        parameters: [],
    },
];

// ─── Plugin ──────────────────────────────────────────────

let client: N8nClient | null = null;

const plugin: OrbisPlugin = {
    name: "n8n",
    version: "0.1.0",
    description: "n8n workflow automation — create, manage, and execute workflows via the n8n REST API",
    tools,

    async initialize(config: Record<string, unknown>) {
        const baseUrl = (config.baseUrl as string) || process.env.N8N_BASE_URL;
        const apiKey = (config.apiKey as string) || process.env.N8N_API_KEY;

        if (!baseUrl || !apiKey) {
            console.warn("[n8n] N8N_BASE_URL or N8N_API_KEY not set — plugin tools will return errors until configured");
            return;
        }

        client = new N8nClient({ baseUrl, apiKey });
        const healthy = await client.healthCheck();

        if (healthy) {
            console.log(`[n8n] Connected to ${baseUrl}`);
        } else {
            console.warn(`[n8n] Could not reach ${baseUrl} — check URL and API key`);
        }
    },

    async execute(toolName: string, params: Record<string, unknown>, _context: ToolContext): Promise<ToolResult> {
        if (!client) {
            return {
                success: false,
                error: "n8n is not configured. Set N8N_BASE_URL and N8N_API_KEY in your .env file, then restart.",
            };
        }

        try {
            switch (toolName) {
                case "n8n_list_workflows": {
                    const limit = (params.limit as number) || 50;
                    const result = await client.listWorkflows(limit);
                    const workflows = result.data.map(w => ({
                        id: w.id,
                        name: w.name,
                        active: w.active,
                        nodeCount: w.nodes?.length || 0,
                        createdAt: w.createdAt,
                        updatedAt: w.updatedAt,
                    }));
                    return {
                        success: true,
                        data: { workflows, count: workflows.length },
                    };
                }

                case "n8n_get_workflow": {
                    const workflow = await client.getWorkflow(params.workflow_id as string);
                    return {
                        success: true,
                        data: {
                            id: workflow.id,
                            name: workflow.name,
                            active: workflow.active,
                            nodes: workflow.nodes.map(n => ({
                                name: n.name,
                                type: n.type,
                                typeVersion: n.typeVersion,
                                position: n.position,
                                parameters: n.parameters,
                            })),
                            connections: workflow.connections,
                            settings: workflow.settings,
                            tags: workflow.tags,
                        },
                    };
                }

                case "n8n_create_workflow": {
                    const workflow = await client.createWorkflow({
                        name: params.name as string,
                        nodes: params.nodes as N8nNode[],
                        connections: params.connections as Record<string, unknown>,
                        settings: params.settings as Record<string, unknown> | undefined,
                    });
                    return {
                        success: true,
                        data: {
                            id: workflow.id,
                            name: workflow.name,
                            active: workflow.active,
                            nodeCount: workflow.nodes?.length || 0,
                            message: `Workflow "${workflow.name}" created (ID: ${workflow.id}). It is inactive — use n8n_activate_workflow to start its triggers.`,
                        },
                    };
                }

                case "n8n_update_workflow": {
                    const updateData: Partial<N8nWorkflow> = {};
                    if (params.name) updateData.name = params.name as string;
                    if (params.nodes) updateData.nodes = params.nodes as N8nNode[];
                    if (params.connections) updateData.connections = params.connections as Record<string, unknown>;
                    if (params.settings) updateData.settings = params.settings as Record<string, unknown>;

                    const workflow = await client.updateWorkflow(
                        params.workflow_id as string,
                        updateData,
                    );
                    return {
                        success: true,
                        data: {
                            id: workflow.id,
                            name: workflow.name,
                            active: workflow.active,
                            message: `Workflow "${workflow.name}" updated successfully.`,
                        },
                    };
                }

                case "n8n_activate_workflow": {
                    const workflow = await client.activateWorkflow(params.workflow_id as string);
                    return {
                        success: true,
                        data: {
                            id: workflow.id,
                            name: workflow.name,
                            active: true,
                            message: `Workflow "${workflow.name}" is now active. Its triggers are running.`,
                        },
                    };
                }

                case "n8n_deactivate_workflow": {
                    const workflow = await client.deactivateWorkflow(params.workflow_id as string);
                    return {
                        success: true,
                        data: {
                            id: workflow.id,
                            name: workflow.name,
                            active: false,
                            message: `Workflow "${workflow.name}" deactivated. Its triggers are stopped.`,
                        },
                    };
                }

                case "n8n_execute_workflow": {
                    const execution = await client.executeWorkflow(
                        params.workflow_id as string,
                        params.data as Record<string, unknown> | undefined,
                    );
                    return {
                        success: true,
                        data: {
                            executionId: execution.id,
                            status: execution.status,
                            finished: execution.finished,
                            startedAt: execution.startedAt,
                            message: execution.finished
                                ? `Execution ${execution.id} completed with status: ${execution.status}`
                                : `Execution ${execution.id} started. Use n8n_get_execution to check results.`,
                        },
                    };
                }

                case "n8n_delete_workflow": {
                    await client.deleteWorkflow(params.workflow_id as string);
                    return {
                        success: true,
                        data: {
                            deleted: params.workflow_id,
                            message: "Workflow permanently deleted.",
                        },
                    };
                }

                case "n8n_list_executions": {
                    const result = await client.listExecutions(
                        params.workflow_id as string | undefined,
                        (params.limit as number) || 20,
                    );
                    const executions = result.data.map(e => ({
                        id: e.id,
                        workflowId: e.workflowId,
                        status: e.status,
                        finished: e.finished,
                        startedAt: e.startedAt,
                        stoppedAt: e.stoppedAt,
                        mode: e.mode,
                    }));
                    return {
                        success: true,
                        data: { executions, count: executions.length },
                    };
                }

                case "n8n_get_execution": {
                    const execution = await client.getExecution(params.execution_id as string);
                    // Extract output data from the last node
                    let outputData: unknown = null;
                    if (execution.data?.resultData?.runData) {
                        const runData = execution.data.resultData.runData;
                        const nodeNames = Object.keys(runData);
                        if (nodeNames.length > 0) {
                            const lastNode = nodeNames[nodeNames.length - 1];
                            const nodeRuns = runData[lastNode];
                            if (Array.isArray(nodeRuns) && nodeRuns.length > 0) {
                                outputData = nodeRuns[nodeRuns.length - 1]?.data?.main?.[0];
                            }
                        }
                    }
                    return {
                        success: true,
                        data: {
                            id: execution.id,
                            workflowId: execution.workflowId,
                            status: execution.status,
                            finished: execution.finished,
                            startedAt: execution.startedAt,
                            stoppedAt: execution.stoppedAt,
                            output: outputData,
                        },
                    };
                }

                case "n8n_status": {
                    const healthy = await client.healthCheck();
                    return {
                        success: true,
                        data: {
                            connected: healthy,
                            baseUrl: process.env.N8N_BASE_URL,
                            message: healthy
                                ? "n8n instance is reachable and API key is valid."
                                : "Cannot reach n8n instance. Check N8N_BASE_URL and N8N_API_KEY.",
                        },
                    };
                }

                default:
                    return { success: false, error: `Unknown tool: ${toolName}` };
            }
        } catch (err) {
            return {
                success: false,
                error: `n8n API error: ${(err as Error).message}`,
            };
        }
    },

    async cleanup() {
        client = null;
    },
};

export default plugin;
