/**
 * Search Plugin — Google Search and Google Maps tools.
 *
 * Ported from Jarvis's battle-tested search tools.
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";

const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY || "";
const GOOGLE_CX = process.env.GOOGLE_CX || "";

const tools: ToolDefinition[] = [
    {
        name: "google_search",
        description: "Search Google for information. Returns top results with titles, snippets, and URLs.",
        category: "search",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "query", type: "string", description: "Search query", required: true },
            { name: "num_results", type: "number", description: "Number of results (1-10)", required: false, default: 5 },
        ],
    },
    {
        name: "google_maps_search",
        description: "Search Google Maps for businesses and places. Returns name, address, rating, phone.",
        category: "search",
        riskLevel: "low",
        cost: 2,
        parameters: [
            { name: "query", type: "string", description: "Search query (e.g., 'restaurants in Miami')", required: true },
            { name: "limit", type: "number", description: "Max results (1-20)", required: false, default: 10 },
        ],
    },
];

const plugin: OrbisPlugin = {
    name: "search",
    version: "0.1.0",
    description: "Google Search and Google Maps integration",
    tools,

    async execute(toolName, params, _context): Promise<ToolResult> {
        switch (toolName) {
            case "google_search":
                return googleSearch(params.query as string, (params.num_results as number) || 5);

            case "google_maps_search":
                return googleMapsSearch(params.query as string, (params.limit as number) || 10);

            default:
                return { success: false, error: `Unknown tool: ${toolName}` };
        }
    },
};

async function googleSearch(query: string, numResults: number): Promise<ToolResult> {
    if (!GOOGLE_API_KEY || !GOOGLE_CX) {
        return { success: false, error: "GOOGLE_API_KEY and GOOGLE_CX required for search" };
    }

    try {
        const url = `https://www.googleapis.com/customsearch/v1?key=${GOOGLE_API_KEY}&cx=${GOOGLE_CX}&q=${encodeURIComponent(query)}&num=${Math.min(numResults, 10)}`;
        const response = await fetch(url);
        const data: any = await response.json();

        const results = (data.items || []).map((item: any) => ({
            title: item.title,
            url: item.link,
            snippet: item.snippet,
        }));

        return { success: true, data: { query, results, totalResults: data.searchInformation?.totalResults } };
    } catch (err) {
        return { success: false, error: (err as Error).message };
    }
}

async function googleMapsSearch(query: string, limit: number): Promise<ToolResult> {
    if (!GOOGLE_API_KEY) {
        return { success: false, error: "GOOGLE_API_KEY required for Maps search" };
    }

    try {
        const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(query)}&key=${GOOGLE_API_KEY}`;
        const response = await fetch(url);
        const data: any = await response.json();

        const results = (data.results || []).slice(0, limit).map((place: any) => ({
            name: place.name,
            address: place.formatted_address,
            rating: place.rating,
            totalRatings: place.user_ratings_total,
            placeId: place.place_id,
            types: place.types,
            isOpen: place.opening_hours?.open_now,
        }));

        return { success: true, data: { query, results, total: results.length } };
    } catch (err) {
        return { success: false, error: (err as Error).message };
    }
}

export default plugin;
