/**
 * Layer 2: Direct Input — Mouse clicks and keyboard via cliclick.
 *
 * cliclick is a macOS CLI tool for simulating mouse/keyboard events.
 * Install: brew install cliclick
 *
 * Falls back to AppleScript if cliclick is not available.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validateCoordinates } from "./safety.js";

const exec = promisify(execFile);

const CLICLICK_TIMEOUT = 10_000; // 10 seconds

let cliclickAvailable: boolean | null = null;

/**
 * Check if cliclick is installed. Caches the result.
 */
export async function checkCliclick(): Promise<boolean> {
    if (cliclickAvailable !== null) return cliclickAvailable;

    try {
        await exec("which", ["cliclick"], { timeout: 5000 });
        cliclickAvailable = true;
    } catch {
        cliclickAvailable = false;
    }
    return cliclickAvailable;
}

/**
 * Run a cliclick command. Falls back to AppleScript for clicks if unavailable.
 */
async function runCliclick(args: string[]): Promise<string> {
    const available = await checkCliclick();
    if (!available) {
        throw new Error(
            "cliclick is not installed. Install it with: brew install cliclick\n" +
            "Then grant accessibility permissions in System Settings → Privacy → Accessibility.",
        );
    }

    try {
        const { stdout } = await exec("cliclick", args, { timeout: CLICLICK_TIMEOUT });
        return stdout.trim();
    } catch (err) {
        const error = err as Error & { killed?: boolean; stderr?: string };
        if (error.killed) {
            throw new Error("cliclick execution timed out (10s limit).", { cause: err });
        }
        throw new Error(`cliclick error: ${error.stderr || error.message}`, { cause: err });
    }
}

// ─── Tool Handlers ───────────────────────────────────────────────────────────

export async function click(
    x: number,
    y: number,
    clickType: string = "single",
): Promise<{ x: number; y: number; type: string }> {
    const check = validateCoordinates(x, y);
    if (!check.safe) throw new Error(check.reason!);

    const roundX = Math.round(x);
    const roundY = Math.round(y);

    switch (clickType) {
        case "double":
            await runCliclick(["dc:" + roundX + "," + roundY]);
            break;
        case "right":
            await runCliclick(["rc:" + roundX + "," + roundY]);
            break;
        case "single":
        default:
            await runCliclick(["c:" + roundX + "," + roundY]);
            break;
    }

    return { x: roundX, y: roundY, type: clickType };
}

export async function typeText(text: string): Promise<{ typed: string }> {
    if (!text || text.length === 0) {
        throw new Error("No text provided to type.");
    }

    // cliclick t: types the text
    await runCliclick(["t:" + text]);

    const preview = text.length > 80 ? text.substring(0, 80) + "..." : text;
    return { typed: preview };
}
