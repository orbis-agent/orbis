/**
 * Plugin: Desktop Automation
 *
 * Gives Orbis the ability to control the user's Mac:
 * open/close apps, type text, click UI elements, read screen content.
 *
 * Architecture: 3-layer hybrid model
 *   Layer 1 (FREE):  AppleScript — open apps, read windows, keystrokes
 *   Layer 2 (FREE):  cliclick — precise mouse clicks, text input
 *   Layer 3 (COSTLY): Claude Vision — screenshot analysis, element finding
 *
 * All high-risk actions go through the SecurityGate approval flow.
 */

import type { OrbisPlugin, ToolResult, ToolContext } from "@orbis/shared";
import { tools } from "./tools.js";
import { openApp, closeApp, listWindows, sendKeystroke, runScript, getFrontmostApp } from "./applescript.js";
import { click, typeText, checkCliclick } from "./input.js";
import { initVision, screenshotHandler, findElement, readScreen } from "./vision.js";

let initialized = false;

const plugin: OrbisPlugin = {
    name: "desktop",
    version: "0.1.0",
    description: "Desktop automation: control apps, keyboard, mouse, and screen on macOS",
    tools,

    async initialize(config: Record<string, unknown>): Promise<void> {
        // Platform check
        if (process.platform !== "darwin") {
            console.warn("[PLUGIN:desktop] WARNING: Desktop plugin requires macOS. Current platform:", process.platform);
            return;
        }

        // Check cliclick availability (non-blocking — just warns)
        const hasCli = await checkCliclick();
        if (!hasCli) {
            console.warn(
                "[PLUGIN:desktop] cliclick not installed. Mouse/keyboard tools (desktop_click, desktop_type_text) will not work.\n" +
                "  Install with: brew install cliclick\n" +
                "  Then grant accessibility permissions in System Settings → Privacy → Accessibility.",
            );
        } else {
            console.log("[PLUGIN:desktop] cliclick detected ✓");
        }

        // Initialize vision layer with API key
        const anthropicKey = config.anthropicKey as string || process.env.ANTHROPIC_API_KEY;
        if (anthropicKey) {
            initVision({ anthropicKey });
            console.log("[PLUGIN:desktop] Vision layer configured ✓");
        } else {
            console.warn(
                "[PLUGIN:desktop] No ANTHROPIC_API_KEY found. Vision tools (desktop_screenshot, desktop_find_element, desktop_read_screen) will not work.",
            );
        }

        initialized = true;
        console.log(`[PLUGIN:desktop] Initialized with ${tools.length} tools (platform: macOS, cliclick: ${hasCli})`);
    },

    async execute(
        toolName: string,
        params: Record<string, unknown>,
        _context: ToolContext,
    ): Promise<ToolResult> {
        if (!initialized) {
            return { success: false, error: "Desktop plugin not initialized. Is this running on macOS?" };
        }

        try {
            switch (toolName) {

                // ─── Layer 1: AppleScript (FREE) ─────────────────────
                case "desktop_open_app": {
                    const data = await openApp(params.app_name as string);
                    // Wait briefly for app to come to foreground, then verify
                    await new Promise(r => setTimeout(r, 500));
                    const front = await getFrontmostApp();
                    return {
                        success: true,
                        data: {
                            ...data,
                            frontmostApp: front.app,
                            windowTitle: front.windowTitle,
                            verified: front.app.toLowerCase().includes(String(params.app_name).toLowerCase().split(".")[0]),
                        },
                    };
                }

                case "desktop_close_app": {
                    const data = await closeApp(params.app_name as string);
                    return { success: true, data };
                }

                case "desktop_list_windows": {
                    const data = await listWindows();
                    return {
                        success: true,
                        data: {
                            windows: data,
                            count: data.length,
                            summary: data.map(w =>
                                `${w.app}${w.frontmost ? " (active)" : ""}: ${w.windows.length > 0 ? w.windows.join(", ") : "(no windows)"}`,
                            ).join("\n"),
                        },
                    };
                }

                case "desktop_run_applescript": {
                    const data = await runScript(params.script as string);
                    return { success: true, data };
                }

                case "desktop_keystroke": {
                    const data = await sendKeystroke(
                        params.keys as string,
                        params.modifiers as string | undefined,
                        params.text as string | undefined,
                    );
                    return { success: true, data };
                }

                // ─── Layer 2: Direct Input (FREE) ────────────────────
                case "desktop_click": {
                    // Check frontmost app BEFORE clicking so the agent knows where the click lands
                    const preClickApp = await getFrontmostApp();
                    const data = await click(
                        params.x as number,
                        params.y as number,
                        (params.click_type as string) || "single",
                    );
                    return {
                        success: true,
                        data: {
                            ...data,
                            action: `Clicked at (${data.x}, ${data.y}) — ${data.type} click`,
                            frontmostApp: preClickApp.app,
                            windowTitle: preClickApp.windowTitle,
                        },
                    };
                }

                case "desktop_type_text": {
                    // Check where text will be typed
                    const preTypeApp = await getFrontmostApp();
                    const data = await typeText(params.text as string);
                    return {
                        success: true,
                        data: {
                            ...data,
                            frontmostApp: preTypeApp.app,
                            windowTitle: preTypeApp.windowTitle,
                            warning: `Text was typed into "${preTypeApp.app}"${preTypeApp.windowTitle ? ` (${preTypeApp.windowTitle})` : ""}. Verify this is correct.`,
                        },
                    };
                }

                // ─── Layer 3: Vision (COSTLY) ────────────────────────
                case "desktop_screenshot": {
                    const region = params.region as { x: number; y: number; width: number; height: number } | undefined;
                    const data = await screenshotHandler(region);
                    return {
                        success: true,
                        data: {
                            message: "Screenshot captured successfully.",
                            dimensions: data.dimensions,
                        },
                        screenshot: data.screenshot, // Base64 JPEG
                    };
                }

                case "desktop_find_element": {
                    const data = await findElement(params.description as string);
                    return {
                        success: true,
                        data: {
                            ...data,
                            action: `Found element "${params.description}" at (${data.x}, ${data.y}) — confidence: ${data.confidence}`,
                            warning: `ACTIVE APP: "${data.frontmostApp}"${data.windowTitle ? ` — "${data.windowTitle}"` : ""}. ` +
                                `STOP and switch apps if this is NOT the app you intend to interact with.`,
                        },
                    };
                }

                case "desktop_read_screen": {
                    const region = params.region as { x: number; y: number; width: number; height: number } | undefined;
                    const data = await readScreen(params.prompt as string, region);
                    return {
                        success: true,
                        data: {
                            ...data,
                            warning: `ACTIVE APP: "${data.frontmostApp}"${data.windowTitle ? ` — "${data.windowTitle}"` : ""}. ` +
                                `Verify this is the correct app before proceeding.`,
                        },
                    };
                }

                default:
                    return { success: false, error: `Unknown desktop tool: ${toolName}` };
            }
        } catch (err) {
            return {
                success: false,
                error: (err as Error).message,
            };
        }
    },

    async cleanup(): Promise<void> {
        console.log("[PLUGIN:desktop] Cleaned up.");
    },
};

export default plugin;
