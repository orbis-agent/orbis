/**
 * Shared utilities across all Orbis packages.
 */

import { randomUUID } from "crypto";

/** Generate a short ID for sessions, tools, etc. */
export function generateId(prefix?: string): string {
    const id = randomUUID().replace(/-/g, "").substring(0, 12);
    return prefix ? `${prefix}_${id}` : id;
}

/** Sleep for N milliseconds */
export function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/** Truncate text to max length, adding ellipsis */
export function truncate(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength - 3) + "...";
}

/** Sanitize a string for safe file/directory names */
export function sanitizeFilename(name: string): string {
    return name.replace(/[^a-zA-Z0-9._-]/g, "_").substring(0, 200);
}

/** Parse a duration string like "30s", "5m", "1h" to milliseconds */
export function parseDuration(duration: string): number {
    const match = duration.match(/^(\d+)(ms|s|m|h)$/);
    if (!match) throw new Error(`Invalid duration: ${duration}`);
    const value = parseInt(match[1], 10);
    const unit = match[2];
    switch (unit) {
        case "ms": return value;
        case "s": return value * 1000;
        case "m": return value * 60_000;
        case "h": return value * 3_600_000;
        default: return value;
    }
}

/** Retry a function with exponential backoff */
export async function retry<T>(
    fn: () => Promise<T>,
    maxAttempts: number = 3,
    baseDelayMs: number = 1000,
): Promise<T> {
    let lastError: Error | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await fn();
        } catch (err) {
            lastError = err as Error;
            if (attempt < maxAttempts) {
                const delay = baseDelayMs * Math.pow(2, attempt - 1);
                await sleep(delay);
            }
        }
    }
    throw lastError;
}

/** Create a timeout promise that rejects after N ms */
export function withTimeout<T>(promise: Promise<T>, ms: number, label?: string): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new Error(`Timeout after ${ms}ms${label ? `: ${label}` : ""}`)),
            ms,
        );
        promise
            .then(result => { clearTimeout(timer); resolve(result); })
            .catch(err => { clearTimeout(timer); reject(err); });
    });
}
