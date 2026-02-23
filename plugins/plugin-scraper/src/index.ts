/**
 * Web Scraper Plugin — Structured data extraction from websites.
 *
 * Goes beyond the basic browser plugin by providing intelligent
 * data extraction with multiple strategies:
 * - CSS selector-based extraction
 * - Auto-detect tables, lists, prices, contacts
 * - Meta tag / SEO analysis
 * - JSON-LD structured data extraction
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";

const tools: ToolDefinition[] = [
    {
        name: "web_scrape",
        description: "Scrape and extract structured data from a webpage. Can extract text, links, tables, prices, contacts, meta tags, and more. Use this for market research, competitor analysis, and data collection.",
        category: "scraping",
        riskLevel: "low",
        cost: 3,
        parameters: [
            { name: "url", type: "string", description: "URL to scrape", required: true },
            {
                name: "extract_type", type: "string",
                description: "What to extract: 'general' (full page text + links), 'products' (names, prices, images), 'contacts' (emails, phones, addresses), 'tables' (HTML tables as JSON), 'meta' (SEO meta tags, Open Graph), 'links' (all links), 'custom' (use selectors param)",
                required: false,
                enum: ["general", "products", "contacts", "tables", "meta", "links", "custom"],
            },
            { name: "selectors", type: "string", description: "CSS selectors for custom extraction (JSON: {\"title\": \"h1\", \"price\": \".price\"})", required: false },
            { name: "wait_for", type: "string", description: "CSS selector to wait for before extracting (for JS-rendered pages)", required: false },
            { name: "max_items", type: "number", description: "Maximum items to extract (default: 50)", required: false },
        ],
    },
    {
        name: "web_screenshot",
        description: "Take a full-page or viewport screenshot of a webpage. Returns a base64 JPEG image.",
        category: "scraping",
        riskLevel: "low",
        cost: 2,
        parameters: [
            { name: "url", type: "string", description: "URL to screenshot", required: true },
            { name: "full_page", type: "boolean", description: "Capture full page (true) or just viewport (false, default)", required: false },
            { name: "wait_for", type: "string", description: "CSS selector to wait for before screenshot", required: false },
        ],
    },
];

// Shared browser instance for scraping sessions
let browserInstance: any = null;

const plugin: OrbisPlugin = {
    name: "scraper",
    version: "0.1.0",
    description: "Intelligent web scraping and structured data extraction",
    tools,

    async execute(toolName, params, _context): Promise<ToolResult> {
        const { chromium } = await import("playwright");

        // Reuse browser instance
        if (!browserInstance) {
            browserInstance = await chromium.launch({
                headless: process.env.BROWSER_HEADLESS !== "false",
            });
        }

        const ctx = await browserInstance.newContext({
            viewport: { width: 1280, height: 720 },
            userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        });

        try {
            const page = await ctx.newPage();

            switch (toolName) {
                case "web_scrape":
                    return await scrape(page, params);

                case "web_screenshot":
                    return await screenshot(page, params);

                default:
                    return { success: false, error: `Unknown tool: ${toolName}` };
            }
        } catch (err) {
            return { success: false, error: (err as Error).message };
        } finally {
            await ctx.close();
        }
    },

    async cleanup() {
        if (browserInstance) {
            await browserInstance.close().catch(() => {});
            browserInstance = null;
        }
    },
};

async function scrape(page: any, params: Record<string, unknown>): Promise<ToolResult> {
    const url = params.url as string;
    const extractType = (params.extract_type as string) || "general";
    const maxItems = (params.max_items as number) || 50;

    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });

    if (params.wait_for) {
        await page.waitForSelector(params.wait_for as string, { timeout: 10_000 }).catch(() => {});
    }

    // Wait a bit for dynamic content
    await page.waitForTimeout(1000);

    switch (extractType) {
        case "general":
            return await extractGeneral(page, url, maxItems);
        case "products":
            return await extractProducts(page, url, maxItems);
        case "contacts":
            return await extractContacts(page, url);
        case "tables":
            return await extractTables(page, url, maxItems);
        case "meta":
            return await extractMeta(page, url);
        case "links":
            return await extractLinks(page, url, maxItems);
        case "custom":
            return await extractCustom(page, url, params.selectors as string);
        default:
            return await extractGeneral(page, url, maxItems);
    }
}

async function extractGeneral(page: any, url: string, maxItems: number): Promise<ToolResult> {
    const data = await page.evaluate((max: number) => {
        const title = document.title;
        const description = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";

        // Get main text content (skip nav, footer, scripts)
        const mainEl = document.querySelector("main, article, .content, #content, .main") || document.body;
        const textContent = mainEl.textContent?.replace(/\s+/g, " ").trim().substring(0, 5000) || "";

        // Get headings
        const headings = Array.from(document.querySelectorAll("h1, h2, h3")).slice(0, max).map(h => ({
            level: h.tagName.toLowerCase(),
            text: h.textContent?.trim() || "",
        }));

        // Get links
        const links = Array.from(document.querySelectorAll("a[href]")).slice(0, max).map(a => ({
            text: a.textContent?.trim() || "",
            href: (a as HTMLAnchorElement).href,
        })).filter(l => l.text && l.href);

        // Get images
        const images = Array.from(document.querySelectorAll("img[src]")).slice(0, 20).map(img => ({
            alt: img.getAttribute("alt") || "",
            src: (img as HTMLImageElement).src,
        }));

        return { title, description, textContent, headings, links: links.slice(0, 30), images };
    }, maxItems);

    return { success: true, data: { url, ...data } };
}

async function extractProducts(page: any, url: string, maxItems: number): Promise<ToolResult> {
    const products = await page.evaluate((max: number) => {
        const results: any[] = [];

        // Common product selectors
        const productSelectors = [
            "[data-product]", ".product", ".product-card", ".product-item",
            "[itemtype*='Product']", ".woocommerce-loop-product__title",
            ".shopify-section", ".grid__item",
        ];

        let productElements: Element[] = [];
        for (const sel of productSelectors) {
            const els = document.querySelectorAll(sel);
            if (els.length > 0) { productElements = Array.from(els); break; }
        }

        // If no product containers found, try to detect price + title combos
        if (productElements.length === 0) {
            const priceElements = document.querySelectorAll('[class*="price"], [data-price]');
            priceElements.forEach(el => {
                const parent = el.closest("div, li, article, section");
                if (parent && !productElements.includes(parent)) {
                    productElements.push(parent);
                }
            });
        }

        for (const el of productElements.slice(0, max)) {
            const name = el.querySelector("h2, h3, h4, .title, .name, [class*='title'], [class*='name']")?.textContent?.trim()
                || el.querySelector("a")?.textContent?.trim() || "";
            const priceEl = el.querySelector("[class*='price'], [data-price], .amount");
            const price = priceEl?.textContent?.trim() || "";
            const imgEl = el.querySelector("img");
            const image = imgEl ? (imgEl as HTMLImageElement).src : "";
            const linkEl = el.querySelector("a[href]");
            const link = linkEl ? (linkEl as HTMLAnchorElement).href : "";

            if (name || price) {
                results.push({ name, price, image, link });
            }
        }

        return results;
    }, maxItems);

    return { success: true, data: { url, products, count: products.length } };
}

async function extractContacts(page: any, url: string): Promise<ToolResult> {
    const contacts = await page.evaluate(() => {
        const bodyText = document.body.textContent || "";

        // Extract emails
        const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
        const emails = [...new Set(bodyText.match(emailRegex) || [])];

        // Extract phone numbers
        const phoneRegex = /(?:\+\d{1,3}[-.\s]?)?\(?\d{1,4}\)?[-.\s]?\d{1,4}[-.\s]?\d{1,9}/g;
        const phones = [...new Set(
            (bodyText.match(phoneRegex) || [])
                .filter((p: string) => p.replace(/\D/g, "").length >= 7)
        )];

        // Extract social links
        const socialPatterns = ["facebook.com", "twitter.com", "x.com", "linkedin.com", "instagram.com", "youtube.com", "tiktok.com"];
        const socialLinks = Array.from(document.querySelectorAll("a[href]"))
            .map(a => (a as HTMLAnchorElement).href)
            .filter(href => socialPatterns.some(p => href.includes(p)));

        // Extract address
        const addressEl = document.querySelector("[itemtype*='PostalAddress'], address, .address, [class*='address']");
        const address = addressEl?.textContent?.replace(/\s+/g, " ").trim() || "";

        return {
            emails: emails.slice(0, 10),
            phones: phones.slice(0, 10),
            socialLinks: [...new Set(socialLinks)].slice(0, 10),
            address,
        };
    });

    return { success: true, data: { url, ...contacts } };
}

async function extractTables(page: any, url: string, maxItems: number): Promise<ToolResult> {
    const tables = await page.evaluate((max: number) => {
        const results: any[] = [];

        document.querySelectorAll("table").forEach((table, tableIndex) => {
            if (tableIndex >= 5) return; // Max 5 tables

            const headers: string[] = [];
            table.querySelectorAll("thead th, thead td, tr:first-child th").forEach(th => {
                headers.push(th.textContent?.trim() || "");
            });

            const rows: any[] = [];
            const bodyRows = table.querySelectorAll("tbody tr, tr");
            bodyRows.forEach((tr, i) => {
                if (i === 0 && headers.length > 0) return; // Skip header row
                if (rows.length >= max) return;

                const cells: string[] = [];
                tr.querySelectorAll("td, th").forEach(td => {
                    cells.push(td.textContent?.trim() || "");
                });

                if (cells.length > 0) {
                    if (headers.length > 0 && headers.length === cells.length) {
                        const row: any = {};
                        headers.forEach((h, idx) => { row[h || `col_${idx}`] = cells[idx]; });
                        rows.push(row);
                    } else {
                        rows.push(cells);
                    }
                }
            });

            if (rows.length > 0) {
                results.push({ headers, rows, rowCount: rows.length });
            }
        });

        return results;
    }, maxItems);

    return { success: true, data: { url, tables, tableCount: tables.length } };
}

async function extractMeta(page: any, url: string): Promise<ToolResult> {
    const meta = await page.evaluate(() => {
        const getMeta = (name: string) =>
            document.querySelector(`meta[name="${name}"], meta[property="${name}"]`)?.getAttribute("content") || "";

        // JSON-LD structured data
        const jsonLd: any[] = [];
        document.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
            try {
                jsonLd.push(JSON.parse(script.textContent || ""));
            } catch { /* ignore malformed JSON-LD */ }
        });

        return {
            title: document.title,
            description: getMeta("description"),
            keywords: getMeta("keywords"),
            author: getMeta("author"),
            robots: getMeta("robots"),
            canonical: document.querySelector("link[rel='canonical']")?.getAttribute("href") || "",
            // Open Graph
            og: {
                title: getMeta("og:title"),
                description: getMeta("og:description"),
                image: getMeta("og:image"),
                type: getMeta("og:type"),
                url: getMeta("og:url"),
                siteName: getMeta("og:site_name"),
            },
            // Twitter Card
            twitter: {
                card: getMeta("twitter:card"),
                title: getMeta("twitter:title"),
                description: getMeta("twitter:description"),
                image: getMeta("twitter:image"),
                site: getMeta("twitter:site"),
            },
            // JSON-LD
            structuredData: jsonLd,
            // Tech hints
            generator: getMeta("generator"),
            viewport: getMeta("viewport"),
        };
    });

    return { success: true, data: { url, ...meta } };
}

async function extractLinks(page: any, url: string, maxItems: number): Promise<ToolResult> {
    const links = await page.evaluate((max: number) => {
        return Array.from(document.querySelectorAll("a[href]"))
            .slice(0, max)
            .map(a => ({
                text: a.textContent?.trim() || "",
                href: (a as HTMLAnchorElement).href,
                rel: a.getAttribute("rel") || "",
                isExternal: !(a as HTMLAnchorElement).href.startsWith(window.location.origin),
            }))
            .filter(l => l.href && !l.href.startsWith("javascript:") && !l.href.startsWith("#"));
    }, maxItems);

    const internal = links.filter((l: any) => !l.isExternal);
    const external = links.filter((l: any) => l.isExternal);

    return { success: true, data: { url, links, internal: internal.length, external: external.length, total: links.length } };
}

async function extractCustom(page: any, url: string, selectorsJson: string): Promise<ToolResult> {
    let selectors: Record<string, string>;
    try {
        selectors = JSON.parse(selectorsJson || "{}");
    } catch {
        return { success: false, error: "Invalid selectors JSON. Expected format: {\"key\": \"css-selector\"}" };
    }

    const data = await page.evaluate((sels: Record<string, string>) => {
        const result: Record<string, string | string[]> = {};
        for (const [key, selector] of Object.entries(sels)) {
            const elements = document.querySelectorAll(selector);
            if (elements.length === 1) {
                result[key] = elements[0].textContent?.trim() || "";
            } else {
                result[key] = Array.from(elements).map(el => el.textContent?.trim() || "");
            }
        }
        return result;
    }, selectors);

    return { success: true, data: { url, ...data } };
}

async function screenshot(page: any, params: Record<string, unknown>): Promise<ToolResult> {
    await page.goto(params.url as string, { waitUntil: "domcontentloaded", timeout: 30_000 });

    if (params.wait_for) {
        await page.waitForSelector(params.wait_for as string, { timeout: 10_000 }).catch(() => {});
    }

    await page.waitForTimeout(1000);

    const buffer = await page.screenshot({
        type: "jpeg",
        quality: 70,
        fullPage: params.full_page as boolean || false,
    });

    return {
        success: true,
        data: {
            url: params.url,
            title: await page.title(),
            fullPage: params.full_page || false,
        },
        screenshot: buffer.toString("base64"),
    };
}

export default plugin;
