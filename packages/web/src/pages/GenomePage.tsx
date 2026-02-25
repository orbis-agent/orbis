/**
 * GenomePage — Prompt Genome Evolution Dashboard.
 *
 * 7 sections: Health Overview, Gene Explorer, Fitness Timeline,
 * Evolution Feed, Experiment Dashboard, Lineage Tree, Temporal Heatmap.
 */

import React, { useState, useEffect, useCallback } from "react";
import { useGenome } from "../hooks/useGenome.js";
import type { GeneAllele, TemporalEntry } from "../hooks/useGenome.js";
import { LineChart, BarChart, Heatmap, ProgressBar } from "../components/genome/SVGCharts.js";

// ─── Theme ──────────────────────────────────────────────

const C = {
    bg: "#0d1117",
    card: "#161b22",
    border: "#21262d",
    text: "#e6edf3",
    textSec: "#8b949e",
    textTert: "#484f58",
    cyan: "#00e5cc",
    green: "#3fb950",
    red: "#f85149",
    purple: "#d2a8ff",
    orange: "#f0883e",
    pink: "#f778ba",
    yellow: "#d29922",
};

// ─── GenomePage ─────────────────────────────────────────

export function GenomePage() {
    const {
        health, genes, events, experiments,
        loading, error, refresh,
        fetchGeneDetail, fetchTemporal,
    } = useGenome();

    const [selectedGene, setSelectedGene] = useState<string | null>(null);
    const [geneAlleles, setGeneAlleles] = useState<GeneAllele[]>([]);
    const [temporalData, setTemporalData] = useState<TemporalEntry[]>([]);
    const [temporalGene, setTemporalGene] = useState<string | null>(null);

    // Load gene details when selected
    useEffect(() => {
        if (selectedGene) {
            fetchGeneDetail(selectedGene)
                .then(setGeneAlleles)
                .catch(() => setGeneAlleles([]));
        }
    }, [selectedGene, fetchGeneDetail]);

    // Load temporal data for first gene
    useEffect(() => {
        const gene = temporalGene || genes[0]?.gene;
        if (gene) {
            fetchTemporal(gene)
                .then(setTemporalData)
                .catch(() => setTemporalData([]));
        }
    }, [temporalGene, genes, fetchTemporal]);

    if (loading) {
        return <div style={{ color: C.textSec, padding: 40 }}>Loading genome data...</div>;
    }

    if (error) {
        return (
            <div style={{ color: C.textSec, padding: 40 }}>
                <p>Genome not available. Enable with GENOME_ENABLED=true.</p>
                <p style={{ color: C.textTert, fontSize: 13, marginTop: 8 }}>{error}</p>
            </div>
        );
    }

    return (
        <div style={{ padding: "32px 40px", maxWidth: 1200, overflow: "auto" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24 }}>
                <h1 style={{ color: C.text, fontSize: 24, fontWeight: 600 }}>
                    Prompt Genome
                </h1>
                <button onClick={refresh} style={btnStyle}>
                    Refresh
                </button>
            </div>

            {/* Section 1: Health Overview */}
            <HealthOverview health={health} />

            {/* Section 2: Gene Explorer */}
            <GeneExplorer
                genes={genes}
                selectedGene={selectedGene}
                onSelectGene={setSelectedGene}
                alleles={geneAlleles}
            />

            {/* Section 3: Fitness Timeline */}
            <FitnessTimeline events={events} />

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 24 }}>
                {/* Section 4: Evolution Feed */}
                <EvolutionFeed events={events} />

                {/* Section 5: Experiment Dashboard */}
                <ExperimentDashboard experiments={experiments} />
            </div>

            {/* Section 6: Lineage Tree */}
            {selectedGene && geneAlleles.length > 0 && (
                <LineageTree gene={selectedGene} alleles={geneAlleles} />
            )}

            {/* Section 7: Temporal Heatmap */}
            <TemporalHeatmap
                genes={genes}
                selectedGene={temporalGene || genes[0]?.gene}
                onSelectGene={setTemporalGene}
                data={temporalData}
            />
        </div>
    );
}

// ─── Section 1: Health Overview ─────────────────────────

function HealthOverview({ health }: { health: ReturnType<typeof useGenome>["health"] }) {
    if (!health) return null;

    return (
        <div style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: 16,
            marginBottom: 24,
        }}>
            <StatCard label="Gene Count" value={String(health.geneCount)} color={C.cyan} />
            <StatCard label="Active Variants" value={String(health.variantCount)} color={C.green} />
            <StatCard
                label="Avg Fitness"
                value={health.avgFitness.toFixed(4)}
                color={C.purple}
            />
            <StatCard
                label="Adaptive Epsilon"
                value={health.adaptiveEpsilon.toFixed(3)}
                color={C.orange}
            />
            <StatCard
                label="Exploration Era"
                value={health.explorationEra ? "ACTIVE" : "Off"}
                color={health.explorationEra ? C.red : C.green}
            />
        </div>
    );
}

function StatCard({ label, value, color }: { label: string; value: string; color: string }) {
    return (
        <div style={{
            background: C.card,
            border: `1px solid ${C.border}`,
            borderRadius: 8,
            padding: 16,
            borderTop: `3px solid ${color}`,
        }}>
            <div style={{ color: C.textSec, fontSize: 12, marginBottom: 6 }}>{label}</div>
            <div style={{ color: C.text, fontSize: 22, fontWeight: 700 }}>{value}</div>
        </div>
    );
}

// ─── Section 2: Gene Explorer ───────────────────────────

function GeneExplorer({
    genes, selectedGene, onSelectGene, alleles,
}: {
    genes: ReturnType<typeof useGenome>["genes"];
    selectedGene: string | null;
    onSelectGene: (gene: string) => void;
    alleles: GeneAllele[];
}) {
    return (
        <div style={{ ...cardStyle, marginBottom: 24 }}>
            <h2 style={sectionTitle}>Gene Explorer</h2>

            {genes.length === 0 ? (
                <p style={{ color: C.textTert, fontSize: 13 }}>No genes in genome yet. Interact with the agent to seed genes.</p>
            ) : (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
                    {genes.map(g => (
                        <button
                            key={g.gene}
                            onClick={() => onSelectGene(g.gene)}
                            style={{
                                background: selectedGene === g.gene ? C.cyan + "22" : C.bg,
                                border: `1px solid ${selectedGene === g.gene ? C.cyan : C.border}`,
                                borderRadius: 6,
                                padding: "8px 14px",
                                color: selectedGene === g.gene ? C.cyan : C.text,
                                cursor: "pointer",
                                fontSize: 13,
                                fontWeight: 500,
                            }}
                        >
                            {g.gene}
                            <span style={{ marginLeft: 8, color: C.textTert, fontSize: 11 }}>
                                {g.bestFitness.toFixed(4)}
                            </span>
                        </button>
                    ))}
                </div>
            )}

            {/* Allele details when a gene is selected */}
            {selectedGene && alleles.length > 0 && (
                <div>
                    <BarChart
                        data={alleles.filter(a => a.status === "active").map(a => ({
                            label: a.variant,
                            value: a.fitness,
                            color: a.isDefault ? C.textSec : a.splicedFrom ? C.purple : C.cyan,
                            secondary: `n=${a.sampleCount} gen=${a.generation}`,
                        }))}
                        width={600}
                        maxValue={1}
                    />

                    <div style={{ marginTop: 16 }}>
                        {alleles.map(a => (
                            <div key={a.variant} style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 10,
                                padding: "6px 0",
                                borderBottom: `1px solid ${C.border}`,
                                fontSize: 12,
                            }}>
                                <StatusBadge status={a.status} />
                                <span style={{ color: C.text, fontWeight: 500, minWidth: 140 }}>
                                    {a.variant}
                                </span>
                                <span style={{ color: C.cyan, fontFamily: "monospace" }}>
                                    {a.fitness.toFixed(4)}
                                </span>
                                <span style={{ color: C.textTert }}>
                                    n={a.sampleCount}
                                </span>
                                <span style={{ color: C.textTert }}>
                                    gen {a.generation}
                                </span>
                                {a.splicedFrom && (
                                    <span style={{ color: C.purple, fontSize: 11 }}>
                                        spliced
                                    </span>
                                )}
                                {a.parentVariant && (
                                    <span style={{ color: C.textTert, fontSize: 11 }}>
                                        parent: {a.parentVariant}
                                    </span>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

function StatusBadge({ status }: { status: string }) {
    const color = status === "active" ? C.green
        : status === "immune_blocked" ? C.red
        : C.textTert;
    return (
        <span style={{
            display: "inline-block",
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: color,
            flexShrink: 0,
        }} />
    );
}

// ─── Section 3: Fitness Timeline ────────────────────────

function FitnessTimeline({ events }: { events: ReturnType<typeof useGenome>["events"] }) {
    // Extract selection events with fitness to build a timeline
    const selectionEvents = events
        .filter(e => e.event_type === "selection" && e.details?.fitness != null)
        .reverse(); // oldest first

    if (selectionEvents.length < 2) {
        return (
            <div style={{ ...cardStyle, marginBottom: 24 }}>
                <h2 style={sectionTitle}>Fitness Timeline</h2>
                <p style={{ color: C.textTert, fontSize: 13 }}>Not enough data points yet.</p>
            </div>
        );
    }

    const data = selectionEvents.map((e, i) => ({
        x: i,
        y: (e.details.fitness as number) || 0.5,
    }));

    return (
        <div style={{ ...cardStyle, marginBottom: 24 }}>
            <h2 style={sectionTitle}>Fitness Timeline</h2>
            <LineChart
                data={data}
                width={Math.min(800, selectionEvents.length * 8 + 100)}
                height={180}
                color={C.cyan}
                yMin={0}
                yMax={1}
            />
        </div>
    );
}

// ─── Section 4: Evolution Feed ──────────────────────────

const EVENT_COLORS: Record<string, string> = {
    mutation: C.green,
    immune_block: C.red,
    model_drift: C.orange,
    selection: C.textTert,
    rollback: C.yellow,
    splice: C.purple,
};

function EvolutionFeed({ events }: { events: ReturnType<typeof useGenome>["events"] }) {
    // Show non-selection events (selections are too noisy)
    const feed = events.filter(e => e.event_type !== "selection").slice(0, 30);

    return (
        <div style={{ ...cardStyle, maxHeight: 400, overflow: "auto" }}>
            <h2 style={sectionTitle}>Evolution Feed</h2>

            {feed.length === 0 ? (
                <p style={{ color: C.textTert, fontSize: 13 }}>No evolution events yet.</p>
            ) : (
                <div>
                    {feed.map((e, i) => (
                        <div key={e.id || i} style={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 10,
                            padding: "8px 0",
                            borderBottom: `1px solid ${C.border}`,
                            fontSize: 12,
                        }}>
                            <span style={{
                                width: 8, height: 8, borderRadius: "50%",
                                background: EVENT_COLORS[e.event_type] || C.textTert,
                                marginTop: 4, flexShrink: 0,
                            }} />
                            <div>
                                <div style={{ color: C.text }}>
                                    <strong>{e.event_type}</strong>
                                    {" "}
                                    <span style={{ color: C.textSec }}>{e.gene}/{e.variant}</span>
                                </div>
                                <div style={{ color: C.textTert, fontSize: 11 }}>
                                    {new Date(e.created_at).toLocaleString()}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ─── Section 5: Experiment Dashboard ────────────────────

function ExperimentDashboard({ experiments }: { experiments: ReturnType<typeof useGenome>["experiments"] }) {
    const statusColor = (s: string) =>
        s === "running" ? C.cyan
            : s === "significant" ? C.green
            : s === "completed" ? C.purple
            : C.textTert;

    return (
        <div style={{ ...cardStyle, maxHeight: 400, overflow: "auto" }}>
            <h2 style={sectionTitle}>A/B Experiments</h2>

            {experiments.length === 0 ? (
                <p style={{ color: C.textTert, fontSize: 13 }}>No experiments yet. Mutations trigger automatic A/B tests.</p>
            ) : (
                <div>
                    {experiments.map(exp => (
                        <div key={exp.id} style={{
                            padding: "12px 0",
                            borderBottom: `1px solid ${C.border}`,
                        }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                                <span style={{
                                    background: statusColor(exp.status) + "22",
                                    color: statusColor(exp.status),
                                    padding: "2px 8px",
                                    borderRadius: 4,
                                    fontSize: 11,
                                    fontWeight: 600,
                                }}>
                                    {exp.status}
                                </span>
                                <span style={{ color: C.text, fontSize: 13, fontWeight: 500 }}>
                                    {exp.gene}
                                </span>
                            </div>

                            <div style={{ fontSize: 12, color: C.textSec, display: "flex", gap: 16 }}>
                                <span>Control: {exp.controlVariant}</span>
                                <span>vs</span>
                                <span>Treatment: {exp.treatmentVariant}</span>
                            </div>

                            {exp.result.controlN != null && (
                                <div style={{ marginTop: 8, display: "flex", gap: 12, alignItems: "center" }}>
                                    <ProgressBar
                                        value={exp.result.controlN || 0}
                                        max={exp.minSamples}
                                        width={100}
                                        height={12}
                                        color={C.textSec}
                                        label={`Control n=${exp.result.controlN}`}
                                    />
                                    <ProgressBar
                                        value={exp.result.treatmentN || 0}
                                        max={exp.minSamples}
                                        width={100}
                                        height={12}
                                        color={C.cyan}
                                        label={`Treatment n=${exp.result.treatmentN}`}
                                    />
                                </div>
                            )}

                            {exp.result.pValue != null && (
                                <div style={{ fontSize: 11, color: C.textTert, marginTop: 4 }}>
                                    p={exp.result.pValue.toFixed(4)}
                                    {" | "}
                                    effect={exp.result.effectSize?.toFixed(3)}
                                    {exp.result.winner && (
                                        <span style={{ color: C.green, marginLeft: 8 }}>
                                            Winner: {exp.result.winner}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ─── Section 6: Lineage Tree ────────────────────────────

function LineageTree({ gene, alleles }: { gene: string; alleles: GeneAllele[] }) {
    // Build tree structure
    const byVariant = new Map(alleles.map(a => [a.variant, a]));
    const roots = alleles.filter(a => !a.parentVariant || !byVariant.has(a.parentVariant));
    const children = new Map<string, GeneAllele[]>();
    for (const a of alleles) {
        if (a.parentVariant) {
            const list = children.get(a.parentVariant) || [];
            list.push(a);
            children.set(a.parentVariant, list);
        }
    }

    function renderNode(allele: GeneAllele, depth: number): React.ReactNode {
        const kids = children.get(allele.variant) || [];
        const statusColor = allele.status === "active" ? C.green
            : allele.status === "immune_blocked" ? C.red : C.textTert;

        return (
            <div key={allele.variant} style={{ marginLeft: depth * 24 }}>
                <div style={{
                    display: "flex", alignItems: "center", gap: 8,
                    padding: "4px 0", fontSize: 12,
                }}>
                    {depth > 0 && (
                        <span style={{ color: C.border }}>{"-->"}</span>
                    )}
                    <span style={{
                        width: 8, height: 8, borderRadius: "50%",
                        background: statusColor, flexShrink: 0,
                    }} />
                    <span style={{ color: C.text, fontWeight: 500 }}>{allele.variant}</span>
                    <span style={{ color: C.cyan, fontFamily: "monospace" }}>{allele.fitness.toFixed(4)}</span>
                    <span style={{ color: C.textTert }}>gen {allele.generation}</span>
                    {allele.splicedFrom && (
                        <span style={{ color: C.purple, fontSize: 10 }}>
                            [splice: {allele.splicedFrom.join(" + ")}]
                        </span>
                    )}
                </div>
                {kids.map(k => renderNode(k, depth + 1))}
            </div>
        );
    }

    return (
        <div style={{ ...cardStyle, marginBottom: 24 }}>
            <h2 style={sectionTitle}>Lineage: {gene}</h2>
            {roots.map(r => renderNode(r, 0))}
        </div>
    );
}

// ─── Section 7: Temporal Heatmap ────────────────────────

const TIME_WINDOWS = ["morning", "afternoon", "evening", "night", "weekday", "weekend"];

function TemporalHeatmap({
    genes, selectedGene, onSelectGene, data,
}: {
    genes: ReturnType<typeof useGenome>["genes"];
    selectedGene?: string;
    onSelectGene: (gene: string) => void;
    data: TemporalEntry[];
}) {
    if (genes.length === 0) return null;

    // Build heatmap data
    const rows = data.map(d => d.variant);
    const cols = TIME_WINDOWS;
    const cells = data.flatMap(d =>
        TIME_WINDOWS.map(w => ({
            row: d.variant,
            col: w,
            value: d.windows[w] ?? 0,
        })),
    );

    return (
        <div style={{ ...cardStyle, marginBottom: 24 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
                <h2 style={{ ...sectionTitle, marginBottom: 0 }}>Temporal Fitness</h2>
                <select
                    value={selectedGene || genes[0]?.gene}
                    onChange={e => onSelectGene(e.target.value)}
                    style={{
                        background: C.bg, color: C.text, border: `1px solid ${C.border}`,
                        borderRadius: 4, padding: "4px 8px", fontSize: 12,
                    }}
                >
                    {genes.map(g => (
                        <option key={g.gene} value={g.gene}>{g.gene}</option>
                    ))}
                </select>
            </div>

            {rows.length === 0 ? (
                <p style={{ color: C.textTert, fontSize: 13 }}>No temporal data yet. Fitness patterns emerge over time.</p>
            ) : (
                <Heatmap
                    data={cells}
                    rows={rows}
                    cols={cols}
                    cellSize={44}
                />
            )}
        </div>
    );
}

// ─── Shared Styles ──────────────────────────────────────

const cardStyle: React.CSSProperties = {
    background: C.card,
    border: `1px solid ${C.border}`,
    borderRadius: 8,
    padding: 20,
};

const sectionTitle: React.CSSProperties = {
    color: C.text,
    fontSize: 16,
    fontWeight: 600,
    marginBottom: 16,
};

const btnStyle: React.CSSProperties = {
    background: C.bg,
    border: `1px solid ${C.border}`,
    borderRadius: 6,
    padding: "6px 16px",
    color: C.textSec,
    cursor: "pointer",
    fontSize: 13,
};
