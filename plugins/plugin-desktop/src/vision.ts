/**
 * Layer 3: Vision — Screenshot capture + Claude Vision analysis.
 *
 * This is the COSTLY layer. Each vision call sends a screenshot
 * to Claude's API for analysis. Use only when Layers 1-2 can't
 * accomplish the task (i.e., the agent needs to SEE the screen).
 *
 * Uses macOS built-in `screencapture` for screenshots.
 * Uses Anthropic API for vision analysis.
 *
 * IMPORTANT: macOS Retina displays have a pixel-to-point ratio (usually 2x).
 * - screencapture captures at full pixel resolution (e.g., 4096×2560)
 * - cliclick operates in screen points (e.g., 2048×1280)
 * - All coordinates returned by findElement are in SCREEN POINTS (ready for cliclick).
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getFrontmostApp } from "./applescript.js";

const exec = promisify(execFile);

const SCREENSHOT_TIMEOUT = 10_000;
const VISION_TIMEOUT = 60_000; // 60s — large images need more time

// Claude Vision: max 1568px on the long edge, ~1.15 megapixels total
const MAX_LONG_EDGE = 1568;

// Anthropic Computer Use: recommended max resolution for speed
const COMPUTER_USE_WIDTH = 1280;
const COMPUTER_USE_HEIGHT = 800;

interface Region {
    x: number;
    y: number;
    width: number;
    height: number;
}

interface VisionConfig {
    anthropicKey: string;
}

let config: VisionConfig | null = null;

export function initVision(cfg: VisionConfig): void {
    config = cfg;
}

// ─── Display Scale Detection ────────────────────────────────────────────────

/**
 * Cached display scale factor (screenshot pixels ÷ screen points).
 * On Retina Macs this is typically 2.0.
 */
let displayScaleCache: number | null = null;

/**
 * Detect the pixel-to-point ratio for the main display.
 * Compares screencapture pixel dimensions with Finder's point bounds.
 * Result is cached after first call.
 */
export async function getDisplayScale(): Promise<number> {
    if (displayScaleCache !== null) return displayScaleCache;

    try {
        // Get screen bounds in points from Finder
        const { stdout: boundsStr } = await exec("osascript", ["-e",
            'tell application "Finder" to get bounds of window of desktop',
        ], { timeout: 5000 });

        // Returns "0, 0, 2048, 1280"
        const parts = boundsStr.trim().split(",").map(s => parseInt(s.trim()));
        const pointWidth = parts[2];

        if (pointWidth > 0) {
            // Take a quick screenshot to get pixel width
            const tmpPath = join(tmpdir(), `orbis-scale-${Date.now()}.jpg`);
            try {
                await exec("screencapture", ["-x", "-t", "jpg", tmpPath], { timeout: SCREENSHOT_TIMEOUT });
                const buf = await readFile(tmpPath);
                const dims = getJpegDimensions(buf);
                if (dims) {
                    displayScaleCache = dims.width / pointWidth;
                    console.log(`[Vision] Display scale: ${displayScaleCache}x (${dims.width}px screenshot → ${pointWidth}pt screen)`);
                }
            } finally {
                await unlink(tmpPath).catch(() => {});
            }
        }
    } catch {
        // Fall through to default
    }

    if (displayScaleCache === null) {
        displayScaleCache = 2; // Safe default for Retina Macs
        console.log("[Vision] Using default display scale: 2x");
    }
    return displayScaleCache;
}

// ─── Screenshot Capture ──────────────────────────────────────────────────────

/**
 * Take a screenshot using macOS screencapture.
 * Returns the JPEG buffer (compressed, token-efficient).
 */
export async function takeScreenshot(region?: Region): Promise<Buffer> {
    const filename = `orbis-screenshot-${Date.now()}.jpg`;
    const filepath = join(tmpdir(), filename);

    try {
        const args = ["-x", "-t", "jpg"]; // -x = no sound

        if (region) {
            // -R x,y,w,h captures a specific region
            args.push("-R", `${region.x},${region.y},${region.width},${region.height}`);
        }

        args.push(filepath);

        await exec("screencapture", args, { timeout: SCREENSHOT_TIMEOUT });

        const buffer = await readFile(filepath);
        return buffer;
    } finally {
        // Clean up temp file
        await unlink(filepath).catch(() => {});
    }
}

/**
 * Estimate the dimensions of a JPEG from its buffer.
 * Parses the SOF0 marker to get width/height.
 */
function getJpegDimensions(buffer: Buffer): { width: number; height: number } | null {
    let offset = 0;
    // JPEG starts with FF D8
    if (buffer[0] !== 0xFF || buffer[1] !== 0xD8) return null;
    offset = 2;

    while (offset < buffer.length - 1) {
        if (buffer[offset] !== 0xFF) {
            offset++;
            continue;
        }
        const marker = buffer[offset + 1];
        // SOF0, SOF1, SOF2 markers contain dimensions
        if (marker >= 0xC0 && marker <= 0xC3 && marker !== 0xC1) {
            const height = buffer.readUInt16BE(offset + 5);
            const width = buffer.readUInt16BE(offset + 7);
            return { width, height };
        }
        // Skip to next marker
        const segLength = buffer.readUInt16BE(offset + 2);
        offset += 2 + segLength;
    }
    return null;
}

/**
 * Calculate scale factor needed to fit within Claude's limits.
 * Returns { scaleFactor, scaledWidth, scaledHeight }.
 */
export function calculateScale(width: number, height: number): {
    scaleFactor: number;
    scaledWidth: number;
    scaledHeight: number;
    needsScaling: boolean;
} {
    const longEdge = Math.max(width, height);
    if (longEdge <= MAX_LONG_EDGE) {
        return { scaleFactor: 1, scaledWidth: width, scaledHeight: height, needsScaling: false };
    }

    const scaleFactor = MAX_LONG_EDGE / longEdge;
    return {
        scaleFactor,
        scaledWidth: Math.round(width * scaleFactor),
        scaledHeight: Math.round(height * scaleFactor),
        needsScaling: true,
    };
}

/**
 * Resize a screenshot to fit Claude's vision limits using sips (built-in macOS).
 */
async function resizeScreenshot(buffer: Buffer, targetWidth: number, targetHeight: number): Promise<Buffer> {
    const inputPath = join(tmpdir(), `orbis-resize-in-${Date.now()}.jpg`);
    const outputPath = join(tmpdir(), `orbis-resize-out-${Date.now()}.jpg`);

    try {
        const { writeFile: writeFs } = await import("node:fs/promises");
        await writeFs(inputPath, buffer);

        // sips is macOS built-in image processor
        await exec("sips", [
            "--resampleWidth", String(targetWidth),
            "--resampleHeight", String(targetHeight),
            inputPath,
            "--out", outputPath,
        ], { timeout: 10_000 });

        return await readFile(outputPath);
    } finally {
        await unlink(inputPath).catch(() => {});
        await unlink(outputPath).catch(() => {});
    }
}

// ─── Vision Analysis ─────────────────────────────────────────────────────────

/**
 * Send a screenshot to Claude Vision and ask a question about it.
 * Uses Haiku for speed — screen reading doesn't need Sonnet's reasoning.
 */
async function analyzeWithVision(
    screenshot: Buffer,
    prompt: string,
): Promise<string> {
    if (!config?.anthropicKey) {
        throw new Error("Anthropic API key not configured. Set ANTHROPIC_API_KEY in .env");
    }

    const t0 = Date.now();

    // Always resize for speed — max 1568px long edge
    const dims = getJpegDimensions(screenshot);
    let imageBuffer = screenshot;

    if (dims) {
        const scale = calculateScale(dims.width, dims.height);
        if (scale.needsScaling) {
            imageBuffer = await resizeScreenshot(screenshot, scale.scaledWidth, scale.scaledHeight);
            console.log(`[Vision] readScreen resized: ${dims.width}×${dims.height} → ${scale.scaledWidth}×${scale.scaledHeight} (${(imageBuffer.length / 1024).toFixed(0)}KB)`);
        }
    }

    const base64 = imageBuffer.toString("base64");
    const t1 = Date.now();

    const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-api-key": config.anthropicKey,
            "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
            model: "claude-haiku-4-5-20251001",  // Haiku: fast + cheap for screen reading
            max_tokens: 1024,
            messages: [{
                role: "user",
                content: [
                    {
                        type: "image",
                        source: {
                            type: "base64",
                            media_type: "image/jpeg",
                            data: base64,
                        },
                    },
                    {
                        type: "text",
                        text: prompt,
                    },
                ],
            }],
        }),
        signal: AbortSignal.timeout(VISION_TIMEOUT),
    });

    const t2 = Date.now();
    console.log(`[Vision] readScreen API responded: ${response.status} (prep: ${t1 - t0}ms, API: ${t2 - t1}ms)`);

    if (!response.ok) {
        const body = await response.text();
        throw new Error(`Claude Vision API error (${response.status}): ${body.substring(0, 200)}`);
    }

    const data = await response.json() as {
        content: Array<{ type: string; text?: string }>;
    };

    const textBlock = data.content.find(b => b.type === "text");
    return textBlock?.text || "(no response from vision)";
}

// ─── Tool Handlers ───────────────────────────────────────────────────────────

export async function screenshotHandler(
    region?: Region,
): Promise<{ screenshot: string; dimensions?: { width: number; height: number }; displayScale?: number; screenPoints?: { width: number; height: number } }> {
    const t0 = Date.now();
    const buffer = await takeScreenshot(region);
    const dims = getJpegDimensions(buffer);
    const dScale = await getDisplayScale();
    console.log(`[Vision] screenshot: ${(buffer.length / 1024).toFixed(0)}KB, ${dims?.width}×${dims?.height} (${Date.now() - t0}ms)`);

    return {
        screenshot: buffer.toString("base64"),
        dimensions: dims || undefined,
        displayScale: dScale,
        screenPoints: dims ? { width: Math.round(dims.width / dScale), height: Math.round(dims.height / dScale) } : undefined,
    };
}

/**
 * Find a UI element on screen using Anthropic's Computer Use API.
 *
 * This uses the `computer_20250124` tool type which is specifically trained
 * for precise UI element location. Screenshots are resized to 1280×800
 * (Anthropic's recommended resolution) for fast processing, then coordinates
 * are scaled back to screen points for cliclick.
 */
export async function findElement(
    description: string,
): Promise<{ x: number; y: number; confidence: string; explanation: string; frontmostApp: string; windowTitle: string }> {
    if (!config?.anthropicKey) {
        throw new Error("Anthropic API key not configured. Set ANTHROPIC_API_KEY in .env");
    }

    const t0 = Date.now();

    // CRITICAL: Always check which app is in the foreground
    const frontmost = await getFrontmostApp();
    console.log(`[Vision] findElement: frontmost app = "${frontmost.app}" window = "${frontmost.windowTitle}"`);

    const screenshot = await takeScreenshot();
    const dScale = await getDisplayScale();
    const dims = getJpegDimensions(screenshot);

    // Screen point dimensions (what cliclick uses)
    const screenWidth = dims ? Math.round(dims.width / dScale) : 2048;
    const screenHeight = dims ? Math.round(dims.height / dScale) : 1280;

    const t1 = Date.now();
    console.log(`[Vision] Screenshot captured: ${(screenshot.length / 1024).toFixed(0)}KB, ${dims?.width}×${dims?.height}px (${t1 - t0}ms)`);

    // Resize to Anthropic's recommended Computer Use resolution (1280×800)
    // This is MUCH faster than sending full Retina screenshots
    const resized = await resizeScreenshot(screenshot, COMPUTER_USE_WIDTH, COMPUTER_USE_HEIGHT);
    const base64 = resized.toString("base64");

    const t2 = Date.now();
    console.log(`[Vision] Resized to ${COMPUTER_USE_WIDTH}×${COMPUTER_USE_HEIGHT}: ${(resized.length / 1024).toFixed(0)}KB (${t2 - t1}ms)`);

    // Scale factor: API coords → screen points
    const scaleX = screenWidth / COMPUTER_USE_WIDTH;
    const scaleY = screenHeight / COMPUTER_USE_HEIGHT;

    // Use Anthropic Computer Use API — returns coordinates in display_width/height space
    const screenshotToolUseId = `toolu_screenshot_${Date.now()}`;

    const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "x-api-key": config.anthropicKey,
            "anthropic-version": "2023-06-01",
            "anthropic-beta": "computer-use-2025-01-24",
        },
        body: JSON.stringify({
            model: "claude-sonnet-4-5-20250929",
            max_tokens: 512,
            tools: [{
                type: "computer_20250124",
                name: "computer",
                display_width_px: COMPUTER_USE_WIDTH,
                display_height_px: COMPUTER_USE_HEIGHT,
            }],
            messages: [
                {
                    role: "user",
                    content: `Find and click on: ${description}`,
                },
                {
                    role: "assistant",
                    content: [{
                        type: "tool_use",
                        id: screenshotToolUseId,
                        name: "computer",
                        input: { action: "screenshot" },
                    }],
                },
                {
                    role: "user",
                    content: [{
                        type: "tool_result",
                        tool_use_id: screenshotToolUseId,
                        content: [{
                            type: "image",
                            source: {
                                type: "base64",
                                media_type: "image/jpeg",
                                data: base64,
                            },
                        }],
                    }],
                },
            ],
        }),
        signal: AbortSignal.timeout(VISION_TIMEOUT),
    });

    const t3 = Date.now();
    console.log(`[Vision] Computer Use API responded: ${response.status} (${t3 - t2}ms)`);

    if (!response.ok) {
        const body = await response.text();
        throw new Error(`Claude Computer Use API error (${response.status}): ${body.substring(0, 300)}`);
    }

    const data = await response.json() as {
        content: Array<{
            type: string;
            text?: string;
            name?: string;
            input?: { action?: string; coordinate?: [number, number] };
        }>;
    };

    // Extract coordinates from the computer tool_use response
    const toolUse = data.content.find(b => b.type === "tool_use" && b.name === "computer");
    const textBlock = data.content.find(b => b.type === "text");
    const explanation = textBlock?.text || "";

    if (toolUse?.input?.coordinate) {
        const [apiX, apiY] = toolUse.input.coordinate;
        // Scale from API resolution (1280×800) → screen points (2048×1280)
        const x = Math.round(apiX * scaleX);
        const y = Math.round(apiY * scaleY);
        console.log(`[Vision] findElement "${description}": API(${apiX},${apiY}) → screen(${x},${y}) [total: ${Date.now() - t0}ms]`);
        return {
            x,
            y,
            confidence: "high",
            explanation: explanation || `Found element at (${x}, ${y})`,
            frontmostApp: frontmost.app,
            windowTitle: frontmost.windowTitle,
        };
    }

    // Fallback: try to extract coordinates from text response
    if (textBlock?.text) {
        const coordMatch = textBlock.text.match(/\((\d+),\s*(\d+)\)/);
        if (coordMatch) {
            const apiX = parseInt(coordMatch[1]);
            const apiY = parseInt(coordMatch[2]);
            return {
                x: Math.round(apiX * scaleX),
                y: Math.round(apiY * scaleY),
                confidence: "medium",
                explanation: textBlock.text.substring(0, 200),
                frontmostApp: frontmost.app,
                windowTitle: frontmost.windowTitle,
            };
        }
    }

    console.log(`[Vision] findElement FAILED for "${description}" [total: ${Date.now() - t0}ms]`);
    throw new Error(`Could not find element "${description}" on screen. Frontmost app: ${frontmost.app} (${frontmost.windowTitle}). ${explanation.substring(0, 200)}`);
}

export async function readScreen(
    prompt: string,
    region?: Region,
): Promise<{ content: string; frontmostApp: string; windowTitle: string }> {
    // Always check which app is active — this context is critical
    const frontmost = await getFrontmostApp();
    console.log(`[Vision] readScreen: frontmost app = "${frontmost.app}" window = "${frontmost.windowTitle}"`);

    const screenshot = await takeScreenshot(region);

    const fullPrompt =
        `You are looking at a macOS screenshot. ` +
        `The frontmost application is: ${frontmost.app}` +
        `${frontmost.windowTitle ? ` (window: "${frontmost.windowTitle}")` : ""}.\n\n` +
        `${prompt}\n\n` +
        `Be concise and factual. Describe exactly what you see.`;

    const content = await analyzeWithVision(screenshot, fullPrompt);
    return {
        content: `[Active app: ${frontmost.app}${frontmost.windowTitle ? ` — ${frontmost.windowTitle}` : ""}]\n${content}`,
        frontmostApp: frontmost.app,
        windowTitle: frontmost.windowTitle,
    };
}
