/**
 * Safety module — Validates commands and scripts before execution.
 *
 * Blocks dangerous operations, sanitizes outputs, and prevents
 * the agent from accidentally destroying the user's system.
 */

// ─── Blocked Patterns ────────────────────────────────────────────────────────
// These patterns are NEVER allowed in AppleScript or shell commands

const BLOCKED_SCRIPT_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /rm\s+(-[a-zA-Z]*f|-[a-zA-Z]*r|--force|--recursive)\s*/i, reason: "Destructive file deletion (rm -rf)" },
    { pattern: /sudo\s+rm/i, reason: "Privileged file deletion" },
    { pattern: /mkfs/i, reason: "Filesystem formatting" },
    { pattern: /dd\s+if=/i, reason: "Raw disk write (dd)" },
    { pattern: /\b(shutdown|reboot|halt)\b/i, reason: "System shutdown/reboot" },
    { pattern: />\s*\/dev\//i, reason: "Write to device file" },
    { pattern: /chmod\s+777\s+\//i, reason: "Dangerous permissions change" },
    { pattern: /do\s+shell\s+script\s+"[^"]*sudo/i, reason: "Privileged shell execution via AppleScript" },
    { pattern: /do\s+shell\s+script\s+"[^"]*rm\s+-rf/i, reason: "Destructive deletion via AppleScript shell" },
    { pattern: /diskutil\s+erase/i, reason: "Disk erasure" },
    { pattern: /launchctl\s+unload.*com\.apple/i, reason: "Unloading system services" },
    { pattern: /defaults\s+write\s+com\.apple/i, reason: "Modifying system preferences programmatically" },
];

// Apps that should not be automated (security risk)
const BLOCKED_APPS = new Set([
    "terminal",
    "iterm",
    "iterm2",
    "system preferences",
    "system settings",
    "keychain access",
    "disk utility",
    "activity monitor",
]);

// Sensitive file paths that should not appear in output
const SENSITIVE_PATTERNS = [
    /\/Users\/[^/]+\/.ssh\//g,
    /\/Users\/[^/]+\/.env/g,
    /(?:password|secret|token|api_key)\s*[=:]\s*\S+/gi,
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/g,
];

// ─── Validation Functions ────────────────────────────────────────────────────

export function validateAppleScript(script: string): { safe: boolean; reason?: string } {
    for (const { pattern, reason } of BLOCKED_SCRIPT_PATTERNS) {
        if (pattern.test(script)) {
            return { safe: false, reason: `Blocked: ${reason}` };
        }
    }
    return { safe: true };
}

export function validateAppName(appName: string): { safe: boolean; reason?: string } {
    const normalized = appName.toLowerCase().trim();

    if (BLOCKED_APPS.has(normalized)) {
        return {
            safe: false,
            reason: `App "${appName}" is blocked for security reasons. Cannot automate system utilities.`,
        };
    }

    // Reject if the name looks like a path traversal or injection attempt
    if (appName.includes("/") || appName.includes("..") || appName.includes(";") || appName.includes("`")) {
        return {
            safe: false,
            reason: `Invalid app name: "${appName}". Must be a plain application name.`,
        };
    }

    // Reject empty or very long names
    if (appName.length < 1 || appName.length > 100) {
        return { safe: false, reason: "App name must be 1-100 characters." };
    }

    return { safe: true };
}

export function sanitizeOutput(output: string): string {
    let sanitized = output;
    for (const pattern of SENSITIVE_PATTERNS) {
        sanitized = sanitized.replace(pattern, "[REDACTED]");
    }

    // Truncate very long outputs (e.g., large AppleScript results)
    if (sanitized.length > 10000) {
        sanitized = sanitized.substring(0, 10000) + "\n... [output truncated at 10,000 characters]";
    }

    return sanitized;
}

/**
 * Sanitize a string for safe use inside AppleScript quotes.
 * Prevents injection by escaping backslashes and double quotes.
 */
export function escapeAppleScript(str: string): string {
    return str
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"');
}

/**
 * Validate coordinates are within reasonable screen bounds.
 */
export function validateCoordinates(x: number, y: number): { safe: boolean; reason?: string } {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { safe: false, reason: "Coordinates must be finite numbers." };
    }
    if (x < 0 || y < 0) {
        return { safe: false, reason: "Coordinates must be non-negative." };
    }
    // Reasonable upper bound for 6K display
    if (x > 7680 || y > 4320) {
        return { safe: false, reason: "Coordinates exceed maximum screen resolution (7680x4320)." };
    }
    return { safe: true };
}
