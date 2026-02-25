/**
 * SVGCharts — Lightweight, pure SVG chart components for the Genome Dashboard.
 *
 * No external chart library. Uses inline SVG with GitHub dark theme colors.
 * Components: LineChart, BarChart, Heatmap, ProgressBar
 */

import React from "react";

// ─── Theme ──────────────────────────────────────────────

const COLORS = {
    bg: "#0d1117",
    card: "#161b22",
    border: "#21262d",
    textPrimary: "#e6edf3",
    textSecondary: "#8b949e",
    textTertiary: "#484f58",
    cyan: "#00e5cc",
    green: "#3fb950",
    red: "#f85149",
    purple: "#d2a8ff",
    orange: "#f0883e",
    pink: "#f778ba",
    yellow: "#d29922",
};

// ─── LineChart ──────────────────────────────────────────

export interface LineChartPoint {
    x: number;
    y: number;
    label?: string;
}

interface LineChartProps {
    data: LineChartPoint[];
    width?: number;
    height?: number;
    color?: string;
    showDots?: boolean;
    showGrid?: boolean;
    yMin?: number;
    yMax?: number;
    /** Highlight zones (e.g., exploration eras) */
    zones?: { xStart: number; xEnd: number; color: string }[];
}

export function LineChart({
    data,
    width = 600,
    height = 200,
    color = COLORS.cyan,
    showDots = true,
    showGrid = true,
    yMin = 0,
    yMax = 1,
    zones,
}: LineChartProps) {
    if (data.length === 0) {
        return (
            <svg width={width} height={height}>
                <text x={width / 2} y={height / 2} textAnchor="middle" fill={COLORS.textTertiary} fontSize={12}>
                    No data yet
                </text>
            </svg>
        );
    }

    const padding = { top: 10, right: 20, bottom: 30, left: 45 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    const xMin = Math.min(...data.map(d => d.x));
    const xMax = Math.max(...data.map(d => d.x));
    const xRange = xMax - xMin || 1;
    const yRange = yMax - yMin || 1;

    const scaleX = (v: number) => padding.left + ((v - xMin) / xRange) * chartW;
    const scaleY = (v: number) => padding.top + chartH - ((v - yMin) / yRange) * chartH;

    const pathD = data
        .map((d, i) => `${i === 0 ? "M" : "L"} ${scaleX(d.x).toFixed(1)} ${scaleY(d.y).toFixed(1)}`)
        .join(" ");

    // Y-axis ticks
    const yTicks = [yMin, yMin + yRange * 0.25, yMin + yRange * 0.5, yMin + yRange * 0.75, yMax];

    return (
        <svg width={width} height={height} style={{ overflow: "visible" }}>
            {/* Grid lines */}
            {showGrid && yTicks.map((tick, i) => (
                <g key={i}>
                    <line
                        x1={padding.left} y1={scaleY(tick)}
                        x2={width - padding.right} y2={scaleY(tick)}
                        stroke={COLORS.border} strokeDasharray="3,3"
                    />
                    <text
                        x={padding.left - 8} y={scaleY(tick) + 4}
                        textAnchor="end" fill={COLORS.textTertiary} fontSize={10}
                    >
                        {tick.toFixed(2)}
                    </text>
                </g>
            ))}

            {/* Highlight zones */}
            {zones?.map((zone, i) => (
                <rect
                    key={i}
                    x={scaleX(zone.xStart)}
                    y={padding.top}
                    width={scaleX(zone.xEnd) - scaleX(zone.xStart)}
                    height={chartH}
                    fill={zone.color}
                    opacity={0.1}
                />
            ))}

            {/* Line */}
            <path d={pathD} fill="none" stroke={color} strokeWidth={2} />

            {/* Dots */}
            {showDots && data.map((d, i) => (
                <circle
                    key={i}
                    cx={scaleX(d.x)}
                    cy={scaleY(d.y)}
                    r={3}
                    fill={color}
                    stroke={COLORS.card}
                    strokeWidth={1}
                />
            ))}
        </svg>
    );
}

// ─── BarChart (horizontal) ──────────────────────────────

export interface BarChartItem {
    label: string;
    value: number;
    color?: string;
    secondary?: string;
}

interface BarChartProps {
    data: BarChartItem[];
    width?: number;
    barHeight?: number;
    maxValue?: number;
    defaultColor?: string;
}

export function BarChart({
    data,
    width = 400,
    barHeight = 24,
    maxValue,
    defaultColor = COLORS.cyan,
}: BarChartProps) {
    if (data.length === 0) return null;

    const max = maxValue ?? Math.max(...data.map(d => d.value), 0.01);
    const labelWidth = 120;
    const valueWidth = 60;
    const barAreaWidth = width - labelWidth - valueWidth;
    const totalHeight = data.length * (barHeight + 8);

    return (
        <svg width={width} height={totalHeight}>
            {data.map((item, i) => {
                const y = i * (barHeight + 8);
                const barW = Math.max((item.value / max) * barAreaWidth, 2);
                const barColor = item.color || defaultColor;

                return (
                    <g key={i}>
                        {/* Label */}
                        <text
                            x={labelWidth - 8}
                            y={y + barHeight / 2 + 4}
                            textAnchor="end"
                            fill={COLORS.textSecondary}
                            fontSize={11}
                        >
                            {item.label.length > 16 ? item.label.slice(0, 14) + ".." : item.label}
                        </text>

                        {/* Bar background */}
                        <rect
                            x={labelWidth}
                            y={y + 2}
                            width={barAreaWidth}
                            height={barHeight - 4}
                            fill={COLORS.border}
                            rx={3}
                        />

                        {/* Bar fill */}
                        <rect
                            x={labelWidth}
                            y={y + 2}
                            width={barW}
                            height={barHeight - 4}
                            fill={barColor}
                            rx={3}
                            opacity={0.8}
                        />

                        {/* Value */}
                        <text
                            x={labelWidth + barAreaWidth + 8}
                            y={y + barHeight / 2 + 4}
                            fill={COLORS.textPrimary}
                            fontSize={11}
                            fontWeight={600}
                        >
                            {item.value.toFixed(4)}
                        </text>

                        {/* Secondary text */}
                        {item.secondary && (
                            <text
                                x={labelWidth + barW + 4}
                                y={y + barHeight / 2 + 3}
                                fill={COLORS.textTertiary}
                                fontSize={9}
                            >
                                {item.secondary}
                            </text>
                        )}
                    </g>
                );
            })}
        </svg>
    );
}

// ─── Heatmap ────────────────────────────────────────────

export interface HeatmapCell {
    row: string;
    col: string;
    value: number;
}

interface HeatmapProps {
    data: HeatmapCell[];
    rows: string[];
    cols: string[];
    width?: number;
    cellSize?: number;
    colorLow?: string;
    colorHigh?: string;
}

export function Heatmap({
    data,
    rows,
    cols,
    width,
    cellSize = 48,
    colorLow = "#161b22",
    colorHigh = "#00e5cc",
}: HeatmapProps) {
    const labelWidth = 80;
    const headerHeight = 30;
    const totalW = width || (labelWidth + cols.length * cellSize);
    const totalH = headerHeight + rows.length * cellSize;

    const actualCellSize = (totalW - labelWidth) / cols.length;

    // Build lookup
    const valueMap = new Map<string, number>();
    for (const cell of data) {
        valueMap.set(`${cell.row}:${cell.col}`, cell.value);
    }

    const maxVal = Math.max(...data.map(d => d.value), 0.01);

    return (
        <svg width={totalW} height={totalH}>
            {/* Column headers */}
            {cols.map((col, ci) => (
                <text
                    key={col}
                    x={labelWidth + ci * actualCellSize + actualCellSize / 2}
                    y={headerHeight - 8}
                    textAnchor="middle"
                    fill={COLORS.textTertiary}
                    fontSize={10}
                >
                    {col}
                </text>
            ))}

            {/* Rows */}
            {rows.map((row, ri) => (
                <g key={row}>
                    {/* Row label */}
                    <text
                        x={labelWidth - 8}
                        y={headerHeight + ri * cellSize + cellSize / 2 + 4}
                        textAnchor="end"
                        fill={COLORS.textSecondary}
                        fontSize={10}
                    >
                        {row}
                    </text>

                    {/* Cells */}
                    {cols.map((col, ci) => {
                        const value = valueMap.get(`${row}:${col}`) ?? 0;
                        const intensity = maxVal > 0 ? value / maxVal : 0;
                        const color = interpolateColor(colorLow, colorHigh, intensity);

                        return (
                            <g key={col}>
                                <rect
                                    x={labelWidth + ci * actualCellSize + 1}
                                    y={headerHeight + ri * cellSize + 1}
                                    width={actualCellSize - 2}
                                    height={cellSize - 2}
                                    fill={color}
                                    rx={4}
                                />
                                {value > 0 && (
                                    <text
                                        x={labelWidth + ci * actualCellSize + actualCellSize / 2}
                                        y={headerHeight + ri * cellSize + cellSize / 2 + 4}
                                        textAnchor="middle"
                                        fill={intensity > 0.5 ? COLORS.bg : COLORS.textSecondary}
                                        fontSize={10}
                                        fontWeight={600}
                                    >
                                        {value.toFixed(2)}
                                    </text>
                                )}
                            </g>
                        );
                    })}
                </g>
            ))}
        </svg>
    );
}

// ─── ProgressBar ────────────────────────────────────────

interface ProgressBarProps {
    value: number;
    max: number;
    width?: number;
    height?: number;
    color?: string;
    label?: string;
}

export function ProgressBar({
    value,
    max,
    width = 200,
    height = 16,
    color = COLORS.cyan,
    label,
}: ProgressBarProps) {
    const pct = max > 0 ? Math.min(value / max, 1) : 0;

    return (
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <svg width={width} height={height}>
                <rect x={0} y={0} width={width} height={height} fill={COLORS.border} rx={height / 2} />
                <rect x={0} y={0} width={width * pct} height={height} fill={color} rx={height / 2} opacity={0.8} />
            </svg>
            {label && (
                <span style={{ color: COLORS.textSecondary, fontSize: 11, whiteSpace: "nowrap" }}>
                    {label}
                </span>
            )}
        </div>
    );
}

// ─── Utilities ──────────────────────────────────────────

function interpolateColor(low: string, high: string, t: number): string {
    const lR = parseInt(low.slice(1, 3), 16);
    const lG = parseInt(low.slice(3, 5), 16);
    const lB = parseInt(low.slice(5, 7), 16);
    const hR = parseInt(high.slice(1, 3), 16);
    const hG = parseInt(high.slice(3, 5), 16);
    const hB = parseInt(high.slice(5, 7), 16);

    const r = Math.round(lR + (hR - lR) * t);
    const g = Math.round(lG + (hG - lG) * t);
    const b = Math.round(lB + (hB - lB) * t);

    return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}
