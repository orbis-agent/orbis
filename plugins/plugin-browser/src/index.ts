/**
 * Browser Plugin — Headless browser tools via Playwright.
 *
 * Ported from Jarvis's browser pool system.
 * Provides: navigate, click, type, scroll, extract, screenshot.
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";

const tools: ToolDefinition[] = [
    {
        name: "browser_navigate",
        description: "Navigate to a URL and take a screenshot. Returns the page title and screenshot.",
        category: "browser",
        riskLevel: "low",
        cost: 2,
        parameters: [
            { name: "url", type: "string", description: "URL to navigate to", required: true },
            { name: "wait_for", type: "string", description: "CSS selector to wait for before screenshot", required: false },
        ],
    },
    {
        name: "browser_click",
        description: "Click an element on the current page by CSS selector.",
        category: "browser",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "selector", type: "string", description: "CSS selector of element to click", required: true },
        ],
    },
    {
        name: "browser_type",
        description: "Type text into an input field on the current page.",
        category: "browser",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "selector", type: "string", description: "CSS selector of input element", required: true },
            { name: "text", type: "string", description: "Text to type", required: true },
        ],
    },
    {
        name: "browser_extract",
        description: "Extract text content from elements matching a CSS selector.",
        category: "browser",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "selector", type: "string", description: "CSS selector to extract from", required: true },
            { name: "attribute", type: "string", description: "HTML attribute to extract (default: textContent)", required: false },
        ],
    },
];

// Session-isolated browser contexts
const contexts = new Map<string, any>();

const plugin: OrbisPlugin = {
    name: "browser",
    version: "0.1.0",
    description: "Headless browser for web navigation, scraping, and interaction",
    tools,

    async execute(toolName, params, context): Promise<ToolResult> {
        const { chromium } = await import("playwright");

        // Get or create browser context for this session
        if (!contexts.has(context.sessionId)) {
            const browser = await chromium.launch({
                headless: process.env.BROWSER_HEADLESS !== "false",
            });
            const ctx = await browser.newContext({
                viewport: { width: 1280, height: 720 },
                userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            });
            const page = await ctx.newPage();
            contexts.set(context.sessionId, { browser, ctx, page });
        }

        const { page } = contexts.get(context.sessionId)!;

        try {
            switch (toolName) {
                case "browser_navigate": {
                    await page.goto(params.url as string, { waitUntil: "domcontentloaded", timeout: 30_000 });
                    if (params.wait_for) {
                        await page.waitForSelector(params.wait_for as string, { timeout: 10_000 }).catch(() => {});
                    }
                    const screenshot = await page.screenshot({ type: "jpeg", quality: 60 });
                    return {
                        success: true,
                        data: { title: await page.title(), url: page.url() },
                        screenshot: screenshot.toString("base64"),
                    };
                }

                case "browser_click": {
                    await page.click(params.selector as string, { timeout: 10_000 });
                    await page.waitForLoadState("domcontentloaded").catch(() => {});
                    const screenshot = await page.screenshot({ type: "jpeg", quality: 60 });
                    return {
                        success: true,
                        data: { clicked: params.selector },
                        screenshot: screenshot.toString("base64"),
                    };
                }

                case "browser_type": {
                    await page.fill(params.selector as string, params.text as string);
                    return { success: true, data: { typed: params.text, into: params.selector } };
                }

                case "browser_extract": {
                    const elements = await page.$$(params.selector as string);
                    const attr = (params.attribute as string) || "textContent";
                    const results: string[] = [];
                    for (const el of elements.slice(0, 50)) {
                        const value = attr === "textContent"
                            ? await el.textContent()
                            : await el.getAttribute(attr);
                        if (value) results.push(value.trim());
                    }
                    return { success: true, data: { selector: params.selector, results, count: results.length } };
                }

                default:
                    return { success: false, error: `Unknown tool: ${toolName}` };
            }
        } catch (err) {
            return { success: false, error: (err as Error).message };
        }
    },

    async cleanup() {
        for (const [sessionId, { browser }] of contexts) {
            await browser.close().catch(() => {});
            contexts.delete(sessionId);
        }
    },
};

export default plugin;
