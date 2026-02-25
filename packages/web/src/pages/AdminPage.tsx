/**
 * AdminPage — Setup Wizard + Admin Terminal.
 *
 * Section 1: Setup Wizard — Cards for pending setup steps with "Ejecutar" buttons.
 * Section 2: Terminal — Real terminal to execute allowlisted commands on the server.
 */

import React, { useState, useEffect, useRef, useCallback } from "react";
import { apiFetch } from "../auth/api.js";
import { useTerminal, type TerminalEntry } from "../hooks/useTerminal.js";

// ─── Types ──────────────────────────────────────────────

interface SetupStep {
    id: string;
    name: string;
    description: string;
    done: boolean;
    output?: string;
}

interface MigrationInfo {
    name: string;
    applied: boolean;
    appliedAt?: string;
}

// ─── Styles ─────────────────────────────────────────────

const CARD: React.CSSProperties = {
    background: "#161b22", border: "1px solid #21262d", borderRadius: 8,
    padding: 24, marginBottom: 24,
};
const TITLE: React.CSSProperties = {
    color: "#e6edf3", fontSize: 16, fontWeight: 600, marginBottom: 16,
};

// ─── Setup Wizard Section ───────────────────────────────

function SetupWizard() {
    const [steps, setSteps] = useState<SetupStep[]>([]);
    const [migrations, setMigrations] = useState<MigrationInfo[]>([]);
    const [loading, setLoading] = useState(true);
    const [runningStep, setRunningStep] = useState<string | null>(null);
    const [stepOutput, setStepOutput] = useState<Record<string, string>>({});
    const [runningAll, setRunningAll] = useState(false);

    const fetchData = useCallback(async () => {
        try {
            const [stepsData, migrationsData] = await Promise.all([
                apiFetch<{ steps: SetupStep[] }>("/api/admin/setup/steps"),
                apiFetch<{ migrations: MigrationInfo[] }>("/api/admin/migrate/status"),
            ]);
            setSteps(stepsData.steps);
            setMigrations(migrationsData.migrations);
        } catch {
            // silently fail
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchData(); }, [fetchData]);

    const runStep = async (stepId: string) => {
        setRunningStep(stepId);
        try {
            const result = await apiFetch<{ success: boolean; output: string }>("/api/admin/setup/step", {
                method: "POST",
                body: { stepId },
            });
            setStepOutput(prev => ({ ...prev, [stepId]: result.output }));
            await fetchData();
        } catch (err) {
            setStepOutput(prev => ({
                ...prev,
                [stepId]: err instanceof Error ? err.message : "Error",
            }));
        }
        setRunningStep(null);
    };

    const runAll = async () => {
        setRunningAll(true);
        const pending = steps.filter(s => !s.done);
        for (const step of pending) {
            await runStep(step.id);
        }
        // Run pending migrations
        const pendingMigrations = migrations.filter(m => !m.applied);
        if (pendingMigrations.length > 0) {
            try {
                const result = await apiFetch<{ success: boolean; output: string }>("/api/admin/migrate/all", {
                    method: "POST",
                });
                setStepOutput(prev => ({ ...prev, _migrations: result.output }));
                await fetchData();
            } catch (err) {
                setStepOutput(prev => ({
                    ...prev,
                    _migrations: err instanceof Error ? err.message : "Error",
                }));
            }
        }
        setRunningAll(false);
    };

    const runMigrations = async () => {
        setRunningStep("_migrations");
        try {
            const result = await apiFetch<{ success: boolean; output: string }>("/api/admin/migrate/all", {
                method: "POST",
            });
            setStepOutput(prev => ({ ...prev, _migrations: result.output }));
            await fetchData();
        } catch (err) {
            setStepOutput(prev => ({
                ...prev,
                _migrations: err instanceof Error ? err.message : "Error",
            }));
        }
        setRunningStep(null);
    };

    if (loading) {
        return (
            <div style={CARD}>
                <div style={{ color: "#8b949e", fontSize: 14 }}>Cargando estado del sistema...</div>
            </div>
        );
    }

    const pendingSteps = steps.filter(s => !s.done);
    const completedSteps = steps.filter(s => s.done);
    const pendingMigrations = migrations.filter(m => !m.applied);
    const totalTasks = steps.length + migrations.length;
    const doneTasks = completedSteps.length + migrations.filter(m => m.applied).length;
    const progress = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 100;

    const progressColor = progress >= 80 ? "#3fb950" : progress >= 50 ? "#d29922" : "#f85149";

    return (
        <div style={CARD}>
            {/* Header with progress */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                    <div style={TITLE}>Setup Wizard</div>
                    <div style={{ color: "#484f58", fontSize: 12 }}>
                        {pendingSteps.length + pendingMigrations.length === 0
                            ? "Todo configurado correctamente"
                            : `${pendingSteps.length + pendingMigrations.length} tareas pendientes`}
                    </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                    {(pendingSteps.length > 0 || pendingMigrations.length > 0) && (
                        <button
                            onClick={runAll}
                            disabled={runningAll || !!runningStep}
                            style={{
                                padding: "8px 16px",
                                background: runningAll ? "#21262d" : "#238636",
                                color: "#fff",
                                border: "none",
                                borderRadius: 6,
                                cursor: runningAll ? "default" : "pointer",
                                fontSize: 13,
                                fontWeight: 500,
                            }}
                        >
                            {runningAll ? "Ejecutando..." : "Configurar Todo"}
                        </button>
                    )}
                    <div style={{ textAlign: "center" }}>
                        <div style={{
                            width: 48, height: 48, borderRadius: "50%",
                            border: `3px solid ${progressColor}`,
                            display: "flex", alignItems: "center", justifyContent: "center",
                            background: `${progressColor}11`,
                        }}>
                            <span style={{ color: progressColor, fontSize: 14, fontWeight: 700 }}>
                                {progress}%
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Progress bar */}
            <div style={{
                height: 4, background: "#21262d", borderRadius: 2, marginBottom: 20, overflow: "hidden",
            }}>
                <div style={{
                    height: "100%", width: `${progress}%`, background: progressColor,
                    borderRadius: 2, transition: "width 0.3s",
                }} />
            </div>

            {/* Pending steps */}
            {pendingSteps.map(step => (
                <StepCard
                    key={step.id}
                    step={step}
                    running={runningStep === step.id}
                    output={stepOutput[step.id]}
                    onRun={() => runStep(step.id)}
                    disabled={!!runningStep || runningAll}
                />
            ))}

            {/* Pending migrations */}
            {pendingMigrations.length > 0 && (
                <div style={{
                    background: "#0d1117", border: "1px solid #21262d", borderRadius: 8,
                    padding: 16, marginBottom: 12,
                }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div>
                            <div style={{ color: "#e6edf3", fontSize: 14, fontWeight: 500 }}>
                                Migraciones pendientes
                            </div>
                            <div style={{ color: "#8b949e", fontSize: 12, marginTop: 4 }}>
                                {pendingMigrations.length} {pendingMigrations.length === 1 ? "migración" : "migraciones"} por aplicar:
                                {" "}{pendingMigrations.map(m => m.name).join(", ")}
                            </div>
                        </div>
                        <button
                            onClick={runMigrations}
                            disabled={runningStep === "_migrations" || runningAll}
                            style={{
                                padding: "6px 14px",
                                background: runningStep === "_migrations" ? "#21262d" : "#238636",
                                color: "#fff",
                                border: "none",
                                borderRadius: 6,
                                cursor: runningStep === "_migrations" ? "default" : "pointer",
                                fontSize: 12,
                            }}
                        >
                            {runningStep === "_migrations" ? "Aplicando..." : "Aplicar todas"}
                        </button>
                    </div>
                    {stepOutput._migrations && (
                        <pre style={{
                            background: "#010409", padding: 12, borderRadius: 6, marginTop: 12,
                            color: "#8b949e", fontSize: 11, fontFamily: "monospace",
                            maxHeight: 150, overflow: "auto", whiteSpace: "pre-wrap",
                        }}>
                            {stepOutput._migrations}
                        </pre>
                    )}
                </div>
            )}

            {/* Completed steps summary */}
            {completedSteps.length > 0 && (
                <div style={{ marginTop: 8 }}>
                    <div style={{ color: "#484f58", fontSize: 11, marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 }}>
                        Completados
                    </div>
                    {completedSteps.map(step => (
                        <div key={step.id} style={{
                            display: "flex", alignItems: "center", gap: 8,
                            padding: "6px 0", color: "#3fb950", fontSize: 13,
                        }}>
                            <span>{"\u2713"}</span>
                            <span style={{ color: "#8b949e" }}>{step.name}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function StepCard({
    step, running, output, onRun, disabled,
}: {
    step: SetupStep;
    running: boolean;
    output?: string;
    onRun: () => void;
    disabled: boolean;
}) {
    return (
        <div style={{
            background: "#0d1117", border: "1px solid #21262d", borderRadius: 8,
            padding: 16, marginBottom: 12,
        }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                    <div style={{ color: "#e6edf3", fontSize: 14, fontWeight: 500 }}>
                        {step.name}
                    </div>
                    <div style={{ color: "#8b949e", fontSize: 12, marginTop: 4 }}>
                        {step.description}
                    </div>
                </div>
                <button
                    onClick={onRun}
                    disabled={running || disabled}
                    style={{
                        padding: "6px 14px",
                        background: running ? "#21262d" : "#238636",
                        color: "#fff",
                        border: "none",
                        borderRadius: 6,
                        cursor: running || disabled ? "default" : "pointer",
                        fontSize: 12,
                        flexShrink: 0,
                    }}
                >
                    {running ? "Ejecutando..." : "Ejecutar"}
                </button>
            </div>
            {output && (
                <pre style={{
                    background: "#010409", padding: 12, borderRadius: 6, marginTop: 12,
                    color: "#8b949e", fontSize: 11, fontFamily: "monospace",
                    maxHeight: 150, overflow: "auto", whiteSpace: "pre-wrap",
                }}>
                    {output}
                </pre>
            )}
        </div>
    );
}

// ─── Terminal Section ───────────────────────────────────

function Terminal() {
    const { history, isRunning, exec, clear, getPreviousCommand, getNextCommand } = useTerminal();
    const [input, setInput] = useState("");
    const terminalRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    // Auto-scroll to bottom
    useEffect(() => {
        if (terminalRef.current) {
            terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
        }
    }, [history]);

    // Focus input on click
    const focusInput = () => inputRef.current?.focus();

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!input.trim() || isRunning) return;
        exec(input);
        setInput("");
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "ArrowUp") {
            e.preventDefault();
            const prev = getPreviousCommand();
            if (prev !== null) setInput(prev);
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            const next = getNextCommand();
            if (next !== null) setInput(next);
        } else if (e.key === "l" && e.ctrlKey) {
            e.preventDefault();
            clear();
        }
    };

    return (
        <div style={CARD}>
            <div style={{ ...TITLE, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>Terminal</span>
                <div style={{ display: "flex", gap: 8 }}>
                    <button
                        onClick={clear}
                        style={{
                            padding: "4px 10px", background: "#21262d", color: "#8b949e",
                            border: "none", borderRadius: 4, cursor: "pointer", fontSize: 11,
                        }}
                    >
                        Limpiar
                    </button>
                </div>
            </div>

            {/* Terminal body */}
            <div
                ref={terminalRef}
                onClick={focusInput}
                style={{
                    background: "#010409",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 16,
                    height: 400,
                    overflowY: "auto",
                    fontFamily: "'SF Mono', 'Fira Code', 'Cascadia Code', Menlo, monospace",
                    fontSize: 13,
                    lineHeight: 1.6,
                    cursor: "text",
                }}
            >
                {/* Welcome message */}
                {history.length === 0 && !isRunning && (
                    <div style={{ color: "#484f58" }}>
                        Orbis Admin Terminal. Escribe <span style={{ color: "#00e5cc" }}>help</span> para ver los comandos disponibles.
                    </div>
                )}

                {/* History entries */}
                {history.map(entry => (
                    <TerminalEntryView key={entry.id} entry={entry} />
                ))}

                {/* Current input line */}
                <form onSubmit={handleSubmit} style={{ display: "flex", alignItems: "center" }}>
                    <span style={{ color: "#00e5cc", marginRight: 8, userSelect: "none" }}>orbis $</span>
                    <input
                        ref={inputRef}
                        value={input}
                        onChange={e => setInput(e.target.value)}
                        onKeyDown={handleKeyDown}
                        disabled={isRunning}
                        autoFocus
                        spellCheck={false}
                        autoComplete="off"
                        style={{
                            flex: 1,
                            background: "transparent",
                            border: "none",
                            outline: "none",
                            color: "#e6edf3",
                            fontFamily: "inherit",
                            fontSize: "inherit",
                            padding: 0,
                            caretColor: "#00e5cc",
                        }}
                    />
                    {isRunning && (
                        <span style={{ color: "#d29922", fontSize: 11, marginLeft: 8 }}>ejecutando...</span>
                    )}
                </form>
            </div>

            {/* Hints */}
            <div style={{
                display: "flex", gap: 16, marginTop: 8,
                color: "#484f58", fontSize: 11,
            }}>
                <span><kbd style={KBD}>{"\u2191"}{"\u2193"}</kbd> historial</span>
                <span><kbd style={KBD}>Ctrl+L</kbd> limpiar</span>
                <span><kbd style={KBD}>Tab</kbd> ayuda</span>
            </div>
        </div>
    );
}

const KBD: React.CSSProperties = {
    background: "#21262d", padding: "1px 5px", borderRadius: 3,
    fontSize: 10, border: "1px solid #30363d", fontFamily: "monospace",
};

function TerminalEntryView({ entry }: { entry: TerminalEntry }) {
    const isError = entry.exitCode !== 0;

    return (
        <div style={{ marginBottom: 12 }}>
            {/* Command line */}
            <div style={{ display: "flex", alignItems: "center" }}>
                <span style={{ color: "#00e5cc", marginRight: 8, userSelect: "none" }}>orbis $</span>
                <span style={{ color: "#e6edf3" }}>{entry.command}</span>
            </div>

            {/* Output */}
            <div style={{
                color: isError ? "#f85149" : "#8b949e",
                whiteSpace: "pre-wrap",
                wordBreak: "break-all",
                paddingLeft: 4,
                marginTop: 2,
            }}>
                {entry.output}
            </div>

            {/* Status line */}
            <div style={{
                display: "flex", gap: 12, marginTop: 4,
                color: "#484f58", fontSize: 10,
            }}>
                {entry.exitCode !== 0 && (
                    <span style={{ color: "#f85149" }}>exit {entry.exitCode}</span>
                )}
                {entry.duration > 0 && (
                    <span>{(entry.duration / 1000).toFixed(1)}s</span>
                )}
            </div>
        </div>
    );
}

// ─── AdminPage ──────────────────────────────────────────

export function AdminPage() {
    return (
        <div style={{
            maxWidth: 900,
            margin: "0 auto",
            padding: "32px 24px",
        }}>
            <div style={{
                color: "#e6edf3", fontSize: 22, fontWeight: 700, marginBottom: 8,
            }}>
                Administracion
            </div>
            <div style={{
                color: "#484f58", fontSize: 13, marginBottom: 32,
            }}>
                Configura automaticamente el sistema y ejecuta comandos de administracion.
            </div>

            <SetupWizard />
            <Terminal />
        </div>
    );
}
