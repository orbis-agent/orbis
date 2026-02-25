/**
 * Browser Plugin — Web browser tools via Playwright.
 *
 * Modes:
 * - "local" (default): Launches headless Chromium for isolated browsing
 * - "cdp": Attaches to user's real Chrome via Chrome DevTools Protocol
 *          (Chrome must be started with --remote-debugging-port=9222)
 *
 * Provides: navigate, click, type, extract, list_tabs (CDP only).
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";

const isCDP = (process.env.BROWSER_MODE || "local") === "cdp";

const tools: ToolDefinition[] = [
    {
        name: "browser_navigate",
        description: "Navigate to a URL and take a screenshot. Returns the page title and screenshot.",
        category: "browser",
        riskLevel: isCDP ? "medium" : "low",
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
        riskLevel: isCDP ? "medium" : "low",
        cost: 1,
        parameters: [
            { name: "selector", type: "string", description: "CSS selector of element to click", required: true },
        ],
    },
    {
        name: "browser_type",
        description: "Type text into an input field on the current page.",
        category: "browser",
        riskLevel: isCDP ? "medium" : "low",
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
        riskLevel: isCDP ? "medium" : "low",
        cost: 1,
        parameters: [
            { name: "selector", type: "string", description: "CSS selector to extract from", required: true },
            { name: "attribute", type: "string", description: "HTML attribute to extract (default: textContent)", required: false },
        ],
    },
    {
        name: "browser_list_tabs",
        description: "List all open tabs in the connected browser. Only available in CDP mode.",
        category: "browser",
        riskLevel: "medium",
        cost: 1,
        parameters: [],
    },
];

// Session-isolated browser contexts
const contexts = new Map<string, { browser: any; ctx: any; page: any; cdp: boolean }>();

const plugin: OrbisPlugin = {
    name: "browser",
    version: "0.2.0",
    description: isCDP
        ? "Browser automation attached to user's Chrome via CDP"
        : "Headless browser for web navigation, scraping, and interaction",
    tools,

    async execute(toolName, params, context): Promise<ToolResult> {
        const { chromium } = await import("playwright");

        // Get or create browser context for this session
        if (!contexts.has(context.sessionId)) {
            if (isCDP) {
                const cdpUrl = process.env.BROWSER_CDP_URL;
                if (!cdpUrl) {
                    return { success: false, error: "BROWSER_CDP_URL is required when BROWSER_MODE=cdp. Start Chrome with --remote-debugging-port=9222" };
                }
                try {
                    const browser = await chromium.connectOverCDP(cdpUrl);
                    const existingContexts = browser.contexts();
                    const ctx = existingContexts[0] || await browser.newContext();
                    const pages = ctx.pages();
                    const page = pages[0] || await ctx.newPage();
                    contexts.set(context.sessionId, { browser, ctx, page, cdp: true });
                } catch (err) {
                    return { success: false, error: `CDP connection failed: ${(err as Error).message}. Is Chrome running with --remote-debugging-port?` };
                }
            } else {
                const browser = await chromium.launch({
                    headless: process.env.BROWSER_HEADLESS !== "false",
                });
                const ctx = await browser.newContext({
                    viewport: { width: 1280, height: 720 },
                    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                });
                const page = await ctx.newPage();
                contexts.set(context.sessionId, { browser, ctx, page, cdp: false });
            }
        }

        const { browser, page } = contexts.get(context.sessionId)!;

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

                case "browser_list_tabs": {
                    if (!isCDP) {
                        return { success: false, error: "browser_list_tabs is only available in CDP mode (BROWSER_MODE=cdp)" };
                    }
                    const allContexts = browser.contexts();
                    const tabs: { title: string; url: string }[] = [];
                    for (const ctx of allContexts) {
                        for (const p of ctx.pages()) {
                            tabs.push({ title: await p.title(), url: p.url() });
                        }
                    }
                    return { success: true, data: { tabs, count: tabs.length } };
                }

                default:
                    return { success: false, error: `Unknown tool: ${toolName}` };
            }
        } catch (err) {
            return { success: false, error: (err as Error).message };
        }
    },

    async cleanup() {
        for (const [sessionId, { browser, cdp }] of contexts) {
            if (cdp) {
                // In CDP mode: disconnect but don't close the user's browser
                await browser.close().catch(() => {});
            } else {
                await browser.close().catch(() => {});
            }
            contexts.delete(sessionId);
        }
    },
};

export default plugin;
