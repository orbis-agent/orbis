/**
 * Types for Excel plugin operations
 */

export interface ExcelCellStyle {
    bold?: boolean;
    italic?: boolean;
    fontSize?: number;
    fontColor?: string;
    backgroundColor?: string;
    border?: boolean;
    align?: "left" | "center" | "right";
    verticalAlign?: "top" | "middle" | "bottom";
}

export interface ExcelCell {
    row: number;
    col: number;
    value: string | number | boolean | Date;
    formula?: string;
    style?: ExcelCellStyle;
}

export interface ExcelChart {
    type: "line" | "bar" | "pie" | "scatter";
    title: string;
    dataRange: string;  // e.g., "A1:B10"
    position: { row: number; col: number };
}
