/**
 * Excel operations using exceljs
 */

import ExcelJS from "exceljs";
import fs from "fs/promises";
import path from "path";
import type { ExcelCell, ExcelCellStyle, ExcelChart } from "./types.js";

const STORAGE_DIR = process.env.OFFICE_STORAGE_DIR || "./storage/office";

/**
 * Ensure storage directory exists
 */
async function ensureStorageDir(): Promise<void> {
    await fs.mkdir(STORAGE_DIR, { recursive: true });
}

/**
 * Create a new Excel workbook
 */
export async function createWorkbook(filename: string, sheetNames: string[] = ["Sheet1"]): Promise<string> {
    await ensureStorageDir();

    const workbook = new ExcelJS.Workbook();

    // Add sheets
    for (const sheetName of sheetNames) {
        workbook.addWorksheet(sheetName);
    }

    const filepath = path.join(STORAGE_DIR, filename);
    await workbook.xlsx.writeFile(filepath);

    return filepath;
}

/**
 * Add a new sheet to an existing workbook
 */
export async function addSheet(filename: string, sheetName: string): Promise<void> {
    const filepath = path.join(STORAGE_DIR, filename);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filepath);

    workbook.addWorksheet(sheetName);
    await workbook.xlsx.writeFile(filepath);
}

/**
 * Set cell value with optional style and formula
 */
export async function setCell(
    filename: string,
    sheetName: string,
    cell: ExcelCell,
): Promise<void> {
    const filepath = path.join(STORAGE_DIR, filename);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filepath);

    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) {
        throw new Error(`Sheet "${sheetName}" not found`);
    }

    const excelCell = worksheet.getCell(cell.row, cell.col);

    // Set value or formula
    if (cell.formula) {
        excelCell.value = { formula: cell.formula };
    } else {
        excelCell.value = cell.value;
    }

    // Apply styles
    if (cell.style) {
        applyStyle(excelCell, cell.style);
    }

    await workbook.xlsx.writeFile(filepath);
}

/**
 * Set multiple cells at once
 */
export async function setCells(
    filename: string,
    sheetName: string,
    cells: ExcelCell[],
): Promise<void> {
    const filepath = path.join(STORAGE_DIR, filename);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filepath);

    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) {
        throw new Error(`Sheet "${sheetName}" not found`);
    }

    for (const cell of cells) {
        const excelCell = worksheet.getCell(cell.row, cell.col);

        if (cell.formula) {
            excelCell.value = { formula: cell.formula };
        } else {
            excelCell.value = cell.value;
        }

        if (cell.style) {
            applyStyle(excelCell, cell.style);
        }
    }

    await workbook.xlsx.writeFile(filepath);
}

/**
 * Apply style to a cell
 */
function applyStyle(cell: ExcelJS.Cell, style: ExcelCellStyle): void {
    if (style.bold || style.italic) {
        cell.font = {
            ...cell.font,
            bold: style.bold,
            italic: style.italic,
            size: style.fontSize,
            color: style.fontColor ? { argb: style.fontColor } : undefined,
        };
    }

    if (style.backgroundColor) {
        cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: style.backgroundColor },
        };
    }

    if (style.border) {
        const borderStyle = { style: "thin" as const };
        cell.border = {
            top: borderStyle,
            left: borderStyle,
            bottom: borderStyle,
            right: borderStyle,
        };
    }

    if (style.align) {
        cell.alignment = {
            horizontal: style.align,
            vertical: style.verticalAlign || "middle",
        };
    }
}

/**
 * Add a chart to a worksheet
 */
export async function addChart(
    filename: string,
    sheetName: string,
    chart: ExcelChart,
): Promise<void> {
    const filepath = path.join(STORAGE_DIR, filename);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filepath);

    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) {
        throw new Error(`Sheet "${sheetName}" not found`);
    }

    // Note: exceljs doesn't support charts directly in the open-source version
    // This is a placeholder that would need a premium library like xlsx-chart
    // For now, we'll add a comment indicating where the chart should go
    const cell = worksheet.getCell(chart.position.row, chart.position.col);
    cell.note = `Chart: ${chart.title} (${chart.type})\nData: ${chart.dataRange}`;

    await workbook.xlsx.writeFile(filepath);
}

/**
 * Read data from an Excel file
 */
export async function readWorkbook(filename: string): Promise<Record<string, unknown[][]>> {
    const filepath = path.join(STORAGE_DIR, filename);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filepath);

    const data: Record<string, unknown[][]> = {};

    workbook.eachSheet((worksheet) => {
        const sheetData: unknown[][] = [];

        worksheet.eachRow((row) => {
            const rowData: unknown[] = [];
            row.eachCell((cell) => {
                rowData.push(cell.value);
            });
            sheetData.push(rowData);
        });

        data[worksheet.name] = sheetData;
    });

    return data;
}

/**
 * Auto-fit column widths based on content
 */
export async function autoFitColumns(filename: string, sheetName: string): Promise<void> {
    const filepath = path.join(STORAGE_DIR, filename);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filepath);

    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) {
        throw new Error(`Sheet "${sheetName}" not found`);
    }

    worksheet.columns.forEach((column) => {
        let maxLength = 0;
        column.eachCell?.({ includeEmpty: false }, (cell) => {
            const cellValue = cell.value?.toString() || "";
            maxLength = Math.max(maxLength, cellValue.length);
        });
        column.width = Math.min(maxLength + 2, 50); // Max width 50
    });

    await workbook.xlsx.writeFile(filepath);
}

/**
 * Merge cells in a range
 */
export async function mergeCells(
    filename: string,
    sheetName: string,
    startRow: number,
    startCol: number,
    endRow: number,
    endCol: number,
): Promise<void> {
    const filepath = path.join(STORAGE_DIR, filename);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filepath);

    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) {
        throw new Error(`Sheet "${sheetName}" not found`);
    }

    worksheet.mergeCells(startRow, startCol, endRow, endCol);
    await workbook.xlsx.writeFile(filepath);
}
