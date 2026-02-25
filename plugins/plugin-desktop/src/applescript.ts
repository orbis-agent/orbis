/**
 * Layer 1: AppleScript — Free macOS automation via osascript.
 *
 * Opens/closes apps, reads window info, sends keystrokes,
 * and runs arbitrary AppleScript with safety validation.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validateAppleScript, validateAppName, escapeAppleScript, sanitizeOutput } from "./safety.js";

const exec = promisify(execFile);

const OSASCRIPT_TIMEOUT = 15_000; // 15 seconds max per command

// ─── Core Functions ──────────────────────────────────────────────────────────

/**
 * Execute an AppleScript command and return stdout.
 * All calls go through safety validation first.
 */
async function runOsascript(script: string): Promise<string> {
    const validation = validateAppleScript(script);
    if (!validation.safe) {
        throw new Error(validation.reason);
    }

    try {
        const { stdout, stderr } = await exec("osascript", ["-e", script], {
            timeout: OSASCRIPT_TIMEOUT,
            maxBuffer: 1024 * 1024, // 1MB output limit
        });
        if (stderr && !stdout) {
            return sanitizeOutput(stderr.trim());
        }
        return sanitizeOutput(stdout.trim());
    } catch (err) {
        const error = err as Error & { killed?: boolean; code?: number; stderr?: string };
        if (error.killed) {
            throw new Error("AppleScript execution timed out (15s limit).", { cause: err });
        }
        // AppleScript errors come through stderr
        const msg = error.stderr || error.message;
        throw new Error(`AppleScript error: ${sanitizeOutput(msg)}`, { cause: err });
    }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Get the frontmost app name and its window title.
 * Cheap AppleScript call — used by vision tools to add context.
 */
export async function getFrontmostApp(): Promise<{ app: string; windowTitle: string }> {
    try {
        const result = await runOsascript(
            `tell application "System Events"
                set frontApp to first application process whose frontmost is true
                set appName to name of frontApp
                -- Resolve real name for Electron-based apps (process name is "Electron" instead of the app name)
                try
                    set appFile to application file of frontApp
                    set realName to name of appFile
                    if realName ends with ".app" then
                        set realName to text 1 thru -5 of realName
                    end if
                    if realName is not "" and realName is not "Electron" then
                        set appName to realName
                    end if
                end try
                set winTitle to ""
                try
                    set winTitle to name of front window of frontApp
                end try
                return appName & ":::" & winTitle
            end tell`,
        );
        const parts = result.trim().split(":::");
        return { app: parts[0] || "(unknown)", windowTitle: (parts[1] || "").trim() };
    } catch {
        return { app: "(unknown)", windowTitle: "" };
    }
}

// ─── Tool Handlers ───────────────────────────────────────────────────────────

export async function openApp(appName: string): Promise<{ app: string; status: string }> {
    const check = validateAppName(appName);
    if (!check.safe) throw new Error(check.reason!);

    const safe = escapeAppleScript(appName);
    await runOsascript(`tell application "${safe}" to activate`);

    return { app: appName, status: "opened" };
}

export async function closeApp(appName: string): Promise<{ app: string; status: string }> {
    const check = validateAppName(appName);
    if (!check.safe) throw new Error(check.reason!);

    const safe = escapeAppleScript(appName);
    await runOsascript(`tell application "${safe}" to quit`);

    return { app: appName, status: "closed" };
}

export interface WindowInfo {
    app: string;
    windows: string[];
    frontmost: boolean;
}

export async function listWindows(): Promise<WindowInfo[]> {
    // Get list of running apps with their windows
    // Uses "application file" to resolve real names for Electron-based apps
    // (e.g., "Electron" → "Visual Studio Code", "Slack", "Discord", etc.)
    const script = `
tell application "System Events"
    set appList to ""
    set procs to every process whose background only is false
    repeat with p in procs
        set appName to name of p
        -- Resolve real app name from .app bundle (fixes Electron, helper processes, etc.)
        try
            set appFile to application file of p
            set realName to name of appFile
            if realName ends with ".app" then
                set realName to text 1 thru -5 of realName
            end if
            if realName is not "" then
                set appName to realName
            end if
        end try
        set isFront to frontmost of p
        set winNames to ""
        try
            set wins to every window of p
            repeat with w in wins
                set winNames to winNames & name of w & "|||"
            end repeat
        end try
        set appList to appList & appName & ":::" & isFront & ":::" & winNames & "\\n"
    end repeat
    return appList
end tell`;

    const result = await runOsascript(script);
    const lines = result.split("\n").filter(l => l.trim().length > 0);

    return lines.map(line => {
        const parts = line.split(":::");
        const app = (parts[0] || "").trim();
        const frontmost = (parts[1] || "").trim() === "true";
        const windowStr = (parts[2] || "").trim();
        const windows = windowStr
            .split("|||")
            .map(w => w.trim())
            .filter(w => w.length > 0);
        return { app, windows, frontmost };
    }).filter(w => w.app.length > 0);
}

export async function sendKeystroke(
    keys: string,
    modifiers?: string,
    text?: string,
): Promise<{ action: string }> {
    if (text) {
        // Type full text string
        const safeText = escapeAppleScript(text);
        await runOsascript(
            `tell application "System Events" to keystroke "${safeText}"`,
        );
        return { action: `Typed text: "${text.substring(0, 50)}${text.length > 50 ? "..." : ""}"` };
    }

    // Build modifier clause
    let modClause = "";
    if (modifiers) {
        const mods = modifiers
            .split(",")
            .map(m => m.trim().toLowerCase())
            .filter(m => ["command", "option", "control", "shift"].includes(m))
            .map(m => `${m} down`);
        if (mods.length > 0) {
            modClause = ` using {${mods.join(", ")}}`;
        }
    }

    // Map special key names to AppleScript key codes
    const keyCodeMap: Record<string, number> = {
        return: 36, tab: 48, escape: 53, space: 49, delete: 51,
        up: 126, down: 125, left: 123, right: 124,
        f1: 122, f2: 120, f3: 99, f4: 118, f5: 96,
    };

    const keyLower = keys.toLowerCase();
    if (keyCodeMap[keyLower] !== undefined) {
        await runOsascript(
            `tell application "System Events" to key code ${keyCodeMap[keyLower]}${modClause}`,
        );
        return { action: `Pressed key: ${keys}${modifiers ? ` with ${modifiers}` : ""}` };
    }

    // Single character keystroke
    const safeKey = escapeAppleScript(keys);
    await runOsascript(
        `tell application "System Events" to keystroke "${safeKey}"${modClause}`,
    );
    return { action: `Pressed: ${keys}${modifiers ? ` with ${modifiers}` : ""}` };
}

export async function runScript(script: string): Promise<{ output: string }> {
    const result = await runOsascript(script);
    return { output: result || "(no output)" };
}
