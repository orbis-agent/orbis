/**
 * useTerminal — Hook for admin terminal state management.
 *
 * Manages command history, execution state, and localStorage persistence
 * for the admin terminal in the AdminPage.
 */

import { useState, useCallback, useRef } from "react";
import { apiFetch } from "../auth/api.js";

export interface TerminalEntry {
    id: string;
    command: string;
    output: string;
    exitCode: number;
    duration: number;
    timestamp: Date;
}

interface ExecResponse {
    output: string;
    exitCode: number;
    duration: number;
}

interface HelpResponse {
    allowedCommands: string[];
    maxTimeout: number;
    cwd: string;
}

const HISTORY_KEY = "orbis_terminal_history";
const MAX_STORED = 50;

function loadStoredCommands(): string[] {
    try {
        return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    } catch {
        return [];
    }
}

function saveStoredCommands(cmds: string[]): void {
    try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(cmds.slice(-MAX_STORED)));
    } catch { /* ignore */ }
}

export function useTerminal() {
    const [history, setHistory] = useState<TerminalEntry[]>([]);
    const [isRunning, setIsRunning] = useState(false);
    const [commandHistory] = useState<string[]>(loadStoredCommands);
    const historyIndex = useRef(-1);
    const idCounter = useRef(0);

    const exec = useCallback(async (cmd: string) => {
        const trimmed = cmd.trim();
        if (!trimmed) return;

        const id = `te_${Date.now()}_${idCounter.current++}`;

        // Built-in commands
        if (trimmed === "clear") {
            setHistory([]);
            return;
        }

        if (trimmed === "help") {
            setIsRunning(true);
            try {
                const help = await apiFetch<HelpResponse>("/api/admin/exec/help");
                setHistory(prev => [...prev, {
                    id,
                    command: "help",
                    output: `Allowed commands:\n  ${help.allowedCommands.join(", ")}\n\nCWD: ${help.cwd}\nTimeout: ${help.maxTimeout / 1000}s\n\nSpecial commands:\n  help    — Show this help\n  clear   — Clear terminal\n  migrate — Apply pending DB migrations\n  status  — Show setup status`,
                    exitCode: 0,
                    duration: 0,
                    timestamp: new Date(),
                }]);
            } catch {
                setHistory(prev => [...prev, {
                    id, command: "help", output: "Failed to fetch help", exitCode: 1, duration: 0, timestamp: new Date(),
                }]);
            }
            setIsRunning(false);
            return;
        }

        if (trimmed === "migrate") {
            setIsRunning(true);
            try {
                const result = await apiFetch<{ success: boolean; output: string; applied: number }>("/api/admin/migrate/all", { method: "POST" });
                setHistory(prev => [...prev, {
                    id,
                    command: "migrate",
                    output: result.output,
                    exitCode: result.success ? 0 : 1,
                    duration: 0,
                    timestamp: new Date(),
                }]);
            } catch (err) {
                setHistory(prev => [...prev, {
                    id, command: "migrate", output: err instanceof Error ? err.message : "Error",
                    exitCode: 1, duration: 0, timestamp: new Date(),
                }]);
            }
            setIsRunning(false);
            return;
        }

        if (trimmed === "status") {
            setIsRunning(true);
            try {
                const status = await apiFetch<{ steps: Array<{ id: string; name: string; done: boolean }> }>("/api/admin/setup/steps");
                const lines = status.steps.map(s => `  ${s.done ? "\u2713" : "\u2717"} ${s.name}`);
                setHistory(prev => [...prev, {
                    id, command: "status", output: `Setup Status:\n${lines.join("\n")}`,
                    exitCode: 0, duration: 0, timestamp: new Date(),
                }]);
            } catch {
                setHistory(prev => [...prev, {
                    id, command: "status", output: "Failed to fetch status", exitCode: 1, duration: 0, timestamp: new Date(),
                }]);
            }
            setIsRunning(false);
            return;
        }

        // Save to command history
        commandHistory.push(trimmed);
        saveStoredCommands(commandHistory);
        historyIndex.current = -1;

        // Execute real command
        setIsRunning(true);
        try {
            const result = await apiFetch<ExecResponse>("/api/admin/exec", {
                method: "POST",
                body: { command: trimmed },
            });
            setHistory(prev => [...prev, {
                id,
                command: trimmed,
                output: result.output || "(no output)",
                exitCode: result.exitCode,
                duration: result.duration,
                timestamp: new Date(),
            }]);
        } catch (err) {
            setHistory(prev => [...prev, {
                id,
                command: trimmed,
                output: err instanceof Error ? err.message : "Execution failed",
                exitCode: 1,
                duration: 0,
                timestamp: new Date(),
            }]);
        }
        setIsRunning(false);
    }, [commandHistory]);

    const clear = useCallback(() => {
        setHistory([]);
    }, []);

    const getPreviousCommand = useCallback((): string | null => {
        if (commandHistory.length === 0) return null;
        if (historyIndex.current < commandHistory.length - 1) {
            historyIndex.current++;
        }
        return commandHistory[commandHistory.length - 1 - historyIndex.current] || null;
    }, [commandHistory]);

    const getNextCommand = useCallback((): string | null => {
        if (historyIndex.current <= 0) {
            historyIndex.current = -1;
            return "";
        }
        historyIndex.current--;
        return commandHistory[commandHistory.length - 1 - historyIndex.current] || "";
    }, [commandHistory]);

    return {
        history,
        isRunning,
        exec,
        clear,
        getPreviousCommand,
        getNextCommand,
    };
}
