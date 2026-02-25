/**
 * Replicate Plugin — Run AI models (image gen, video, audio, LLMs) via Replicate API.
 *
 * Connects Orbis to the Replicate ecosystem: Seedream 5.0, Flux, SDXL,
 * Stable Video Diffusion, MusicGen, Whisper, and thousands more.
 *
 * No SDK dependency — uses raw fetch against Replicate HTTP API v1.
 *
 * Tools:
 *   replicate_run           — Run any model with custom input
 *   replicate_generate_image — Shortcut: image generation with sensible defaults
 *   replicate_search_models — Search/discover available models
 *   replicate_get_model     — Get model details and available versions
 */

import type { OrbisPlugin, ToolDefinition, ToolResult } from "@orbis/shared";

const API_BASE = "https://api.replicate.com/v1";

let apiToken: string | undefined;

// ─── Tool Definitions ───────────────────────────────────

const tools: ToolDefinition[] = [
    {
        name: "replicate_run",
        description:
            "Run any AI model on Replicate. Supports image generation, video, audio, text, and more. " +
            "Provide the model as 'owner/name' (e.g., 'bytedance/seedream-3-0', 'black-forest-labs/flux-schnell'). " +
            "The input object depends on the model — use replicate_get_model to discover input schema.",
        category: "ai",
        riskLevel: "low",
        cost: 5,
        parameters: [
            {
                name: "model",
                type: "string",
                description: "Model identifier as 'owner/name' (e.g., 'stability-ai/sdxl', 'bytedance/seedream-3-0')",
                required: true,
            },
            {
                name: "input",
                type: "string",
                description: "JSON string of model input parameters (e.g., '{\"prompt\": \"a cat in space\", \"width\": 1024}')",
                required: true,
            },
            {
                name: "version",
                type: "string",
                description: "Specific model version hash. If omitted, uses the latest version.",
                required: false,
            },
            {
                name: "wait",
                type: "boolean",
                description: "Wait for the prediction to complete (default: true). Set false for long-running models.",
                required: false,
            },
        ],
    },
    {
        name: "replicate_generate_image",
        description:
            "Generate images using AI models on Replicate. Simplified interface — just provide a prompt " +
            "and optionally choose a model. Defaults to Flux Schnell (fast, high quality). " +
            "Supports: Flux, SDXL, Seedream, Stable Diffusion, and many more.",
        category: "ai",
        riskLevel: "low",
        cost: 5,
        parameters: [
            {
                name: "prompt",
                type: "string",
                description: "Text description of the image to generate",
                required: true,
            },
            {
                name: "model",
                type: "string",
                description:
                    "Model to use (default: 'black-forest-labs/flux-schnell'). " +
                    "Popular options: 'black-forest-labs/flux-dev', 'stability-ai/sdxl', " +
                    "'bytedance/seedream-3-0', 'black-forest-labs/flux-1.1-pro'",
                required: false,
            },
            {
                name: "negative_prompt",
                type: "string",
                description: "What to exclude from the image (not supported by all models)",
                required: false,
            },
            {
                name: "width",
                type: "number",
                description: "Image width in pixels (default: 1024)",
                required: false,
            },
            {
                name: "height",
                type: "number",
                description: "Image height in pixels (default: 1024)",
                required: false,
            },
            {
                name: "num_outputs",
                type: "number",
                description: "Number of images to generate (default: 1, max: 4)",
                required: false,
            },
            {
                name: "guidance_scale",
                type: "number",
                description: "How closely to follow the prompt (default: 7.5, higher = more literal)",
                required: false,
            },
            {
                name: "seed",
                type: "number",
                description: "Random seed for reproducibility",
                required: false,
            },
        ],
    },
    {
        name: "replicate_search_models",
        description:
            "Search for AI models on Replicate. Find image generators, video models, audio models, " +
            "LLMs, and more. Returns model names, descriptions, and run counts.",
        category: "ai",
        riskLevel: "low",
        cost: 1,
        parameters: [
            {
                name: "query",
                type: "string",
                description: "Search query (e.g., 'image generation', 'text to speech', 'video')",
                required: true,
            },
        ],
    },
    {
        name: "replicate_get_model",
        description:
            "Get details about a specific Replicate model including its input/output schema, " +
            "latest version, description, and example inputs. Use this to understand what " +
            "parameters a model accepts before running it.",
        category: "ai",
        riskLevel: "low",
        cost: 1,
        parameters: [
            {
                name: "model",
                type: "string",
                description: "Model identifier as 'owner/name' (e.g., 'stability-ai/sdxl')",
                required: true,
            },
        ],
    },
];

// ─── HTTP Helpers ───────────────────────────────────────

async function replicateAPI(
    method: string,
    path: string,
    body?: unknown,
): Promise<{ ok: boolean; status: number; data: any }> {
    if (!apiToken) {
        return { ok: false, status: 401, data: { error: "REPLICATE_API_TOKEN not configured" } };
    }

    const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
    const headers: Record<string, string> = {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
        Prefer: "wait",
    };

    const res = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });

    const data = await res.json().catch(() => ({ error: "Failed to parse response" }));
    return { ok: res.ok, status: res.status, data };
}

async function pollPrediction(
    id: string,
    maxWaitMs: number = 300_000,
): Promise<{ ok: boolean; data: any }> {
    const start = Date.now();
    const intervals = [1000, 2000, 3000, 5000]; // escalating poll intervals

    let attempt = 0;
    while (Date.now() - start < maxWaitMs) {
        const delay = intervals[Math.min(attempt, intervals.length - 1)];
        await new Promise(r => setTimeout(r, delay));
        attempt++;

        const res = await replicateAPI("GET", `/predictions/${id}`);
        if (!res.ok) return res;

        const status = res.data.status;
        if (status === "succeeded" || status === "failed" || status === "canceled") {
            return res;
        }
    }

    return { ok: false, data: { error: "Prediction timed out after 5 minutes" } };
}

// ─── Tool Handlers ──────────────────────────────────────

async function runModel(params: Record<string, unknown>): Promise<ToolResult> {
    const model = params.model as string;
    const wait = params.wait !== false;

    let input: Record<string, unknown>;
    try {
        input = typeof params.input === "string" ? JSON.parse(params.input) : (params.input as Record<string, unknown>);
    } catch {
        return { success: false, error: "Invalid input JSON. Provide a valid JSON string." };
    }

    const version = params.version as string | undefined;

    // If version provided, use /predictions endpoint
    // Otherwise, use /models/{owner}/{name}/predictions (auto-resolves latest version)
    let res;
    if (version) {
        res = await replicateAPI("POST", "/predictions", {
            version,
            input,
        });
    } else {
        res = await replicateAPI("POST", `/models/${model}/predictions`, {
            input,
        });
    }

    if (!res.ok) {
        return {
            success: false,
            error: `Replicate API error (${res.status}): ${JSON.stringify(res.data.detail || res.data.error || res.data)}`,
        };
    }

    // If wait=true, poll until complete
    if (wait && res.data.status !== "succeeded") {
        const pollRes = await pollPrediction(res.data.id);
        if (!pollRes.ok || pollRes.data.status === "failed") {
            return {
                success: false,
                error: `Prediction failed: ${pollRes.data.error || JSON.stringify(pollRes.data)}`,
            };
        }
        res.data = pollRes.data;
    }

    // Format output
    const output = res.data.output;
    const urls: string[] = Array.isArray(output) ? output : output ? [output] : [];

    return {
        success: true,
        data: {
            id: res.data.id,
            model,
            status: res.data.status,
            output: urls,
            metrics: res.data.metrics,
            urls: {
                get: res.data.urls?.get,
                cancel: res.data.urls?.cancel,
            },
        },
    };
}

async function generateImage(params: Record<string, unknown>): Promise<ToolResult> {
    const model = (params.model as string) || "black-forest-labs/flux-schnell";
    const prompt = params.prompt as string;

    if (!prompt) {
        return { success: false, error: "Prompt is required" };
    }

    // Build input — different models use different param names
    const input: Record<string, unknown> = { prompt };

    if (params.negative_prompt) input.negative_prompt = params.negative_prompt;
    if (params.width) input.width = params.width;
    if (params.height) input.height = params.height;
    if (params.num_outputs) input.num_outputs = Math.min(params.num_outputs as number, 4);
    if (params.guidance_scale) input.guidance_scale = params.guidance_scale;
    if (params.seed) input.seed = params.seed;

    // Run the model
    return runModel({
        model,
        input: JSON.stringify(input),
        wait: true,
    });
}

async function searchModels(params: Record<string, unknown>): Promise<ToolResult> {
    const query = params.query as string;

    // Replicate uses a collection/search API
    const res = await replicateAPI("GET", `/models?query=${encodeURIComponent(query)}`);

    if (!res.ok) {
        return {
            success: false,
            error: `Search failed (${res.status}): ${JSON.stringify(res.data.detail || res.data)}`,
        };
    }

    const models = (res.data.results || []).slice(0, 15).map((m: any) => ({
        owner: m.owner,
        name: m.name,
        full_name: `${m.owner}/${m.name}`,
        description: m.description?.substring(0, 200) || "",
        visibility: m.visibility,
        run_count: m.run_count,
        cover_image_url: m.cover_image_url || null,
        url: m.url,
    }));

    return {
        success: true,
        data: {
            query,
            count: models.length,
            models,
        },
    };
}

async function getModel(params: Record<string, unknown>): Promise<ToolResult> {
    const model = params.model as string;

    const res = await replicateAPI("GET", `/models/${model}`);

    if (!res.ok) {
        return {
            success: false,
            error: `Model not found (${res.status}): ${JSON.stringify(res.data.detail || res.data)}`,
        };
    }

    const latestVersion = res.data.latest_version;
    const schema = latestVersion?.openapi_schema?.components?.schemas?.Input?.properties || {};

    // Simplify the input schema for the agent
    const inputParams: Record<string, any> = {};
    for (const [key, val] of Object.entries(schema) as [string, any][]) {
        inputParams[key] = {
            type: val.type || val["x-order"] ? "unknown" : undefined,
            description: val.description?.substring(0, 150) || "",
            default: val.default,
        };
        if (val.enum) inputParams[key].options = val.enum;
        if (val.minimum !== undefined) inputParams[key].min = val.minimum;
        if (val.maximum !== undefined) inputParams[key].max = val.maximum;
    }

    return {
        success: true,
        data: {
            owner: res.data.owner,
            name: res.data.name,
            full_name: `${res.data.owner}/${res.data.name}`,
            description: res.data.description?.substring(0, 500) || "",
            visibility: res.data.visibility,
            run_count: res.data.run_count,
            latest_version: latestVersion?.id || null,
            license: res.data.license_url || null,
            input_schema: inputParams,
            url: res.data.url,
        },
    };
}

// ─── Plugin ─────────────────────────────────────────────

const plugin: OrbisPlugin = {
    name: "replicate",
    version: "0.1.0",
    description: "Run AI models (image gen, video, audio) via Replicate API",
    tools,

    async initialize(config: Record<string, unknown>) {
        apiToken = (config.apiToken as string) || process.env.REPLICATE_API_TOKEN;
        if (!apiToken) {
            console.warn("[REPLICATE] No API token configured — set REPLICATE_API_TOKEN in .env");
        } else {
            console.log("[REPLICATE] Plugin initialized — connected to Replicate API");
        }
    },

    async execute(toolName, params): Promise<ToolResult> {
        if (!apiToken) {
            return {
                success: false,
                error: "Replicate API token not configured. Set REPLICATE_API_TOKEN in your .env file.",
            };
        }

        switch (toolName) {
            case "replicate_run":
                return runModel(params);
            case "replicate_generate_image":
                return generateImage(params);
            case "replicate_search_models":
                return searchModels(params);
            case "replicate_get_model":
                return getModel(params);
            default:
                return { success: false, error: `Unknown tool: ${toolName}` };
        }
    },
};

export default plugin;
