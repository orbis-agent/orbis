/**
 * Office Plugin — Excel spreadsheet generation
 *
 * Provides tools for creating and manipulating Excel spreadsheets:
 * - Advanced spreadsheets with formulas, styling, and data manipulation
 * - Multi-sheet workbooks with cell formatting and auto-fit columns
 * - Data reading and exporting for analysis and reporting
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext } from "@orbis/shared";
import * as excel from "./excel.js";
import type { ExcelCell, ExcelChart } from "./types.js";

const tools: ToolDefinition[] = [
    // ─── Excel Tools ─────────────────────────────────────────
    {
        name: "excel_create",
        description: "Create a new Excel workbook with one or more sheets. Returns the file path.",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            {
                name: "filename",
                type: "string",
                description: "Name of the Excel file (e.g., 'report.xlsx')",
                required: true,
            },
            {
                name: "sheetNames",
                type: "array",
                description: "Names of sheets to create (default: ['Sheet1'])",
                required: false,
            },
        ],
    },
    {
        name: "excel_set_cells",
        description: "Set values, formulas, and styles for multiple cells in an Excel sheet. Use this to populate data.",
        category: "utility",
        riskLevel: "low",
        cost: 2,
        parameters: [
            {
                name: "filename",
                type: "string",
                description: "Excel filename",
                required: true,
            },
            {
                name: "sheetName",
                type: "string",
                description: "Sheet name",
                required: true,
            },
            {
                name: "cells",
                type: "array",
                description: "Array of cell objects with row, col, value, optional formula and style",
                required: true,
            },
        ],
    },
    {
        name: "excel_add_sheet",
        description: "Add a new sheet to an existing Excel workbook",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            {
                name: "filename",
                type: "string",
                description: "Excel filename",
                required: true,
            },
            {
                name: "sheetName",
                type: "string",
                description: "Name of the new sheet",
                required: true,
            },
        ],
    },
    {
        name: "excel_auto_fit",
        description: "Auto-fit column widths based on content in an Excel sheet",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            {
                name: "filename",
                type: "string",
                description: "Excel filename",
                required: true,
            },
            {
                name: "sheetName",
                type: "string",
                description: "Sheet name",
                required: true,
            },
        ],
    },
    {
        name: "excel_merge_cells",
        description: "Merge a range of cells in an Excel sheet",
        category: "utility",
        riskLevel: "low",
        cost: 1,
        parameters: [
            {
                name: "filename",
                type: "string",
                description: "Excel filename",
                required: true,
            },
            {
                name: "sheetName",
                type: "string",
                description: "Sheet name",
                required: true,
            },
            {
                name: "startRow",
                type: "number",
                description: "Starting row (1-indexed)",
                required: true,
            },
            {
                name: "startCol",
                type: "number",
                description: "Starting column (1-indexed)",
                required: true,
            },
            {
                name: "endRow",
                type: "number",
                description: "Ending row (1-indexed)",
                required: true,
            },
            {
                name: "endCol",
                type: "number",
                description: "Ending column (1-indexed)",
                required: true,
            },
        ],
    },
    {
        name: "excel_read",
        description: "Read data from an Excel file. Returns all sheets with their data.",
        category: "utility",
        riskLevel: "low",
        cost: 2,
        parameters: [
            {
                name: "filename",
                type: "string",
                description: "Excel filename",
                required: true,
            },
        ],
    },
];

const plugin: OrbisPlugin = {
    name: "office",
    version: "0.1.0",
    description: "Excel spreadsheet automation plugin for data analysis and reporting",
    tools,

    async initialize() {
        // Ensure storage directory exists
        const STORAGE_DIR = process.env.OFFICE_STORAGE_DIR || "./storage/office";
        const fs = await import("fs/promises");
        await fs.mkdir(STORAGE_DIR, { recursive: true });
    },

    async execute(toolName: string, params: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
        try {
            switch (toolName) {
                // ─── Excel ───────────────────────────────────────
                case "excel_create": {
                    const filename = params.filename as string;
                    const sheetNames = params.sheetNames as string[] | undefined;
                    const filepath = await excel.createWorkbook(filename, sheetNames);
                    return { success: true, data: `Created Excel file: ${filepath}` };
                }

                case "excel_set_cells": {
                    const filename = params.filename as string;
                    const sheetName = params.sheetName as string;
                    const cells = params.cells as ExcelCell[];
                    await excel.setCells(filename, sheetName, cells);
                    return { success: true, data: `Updated ${cells.length} cells in ${sheetName}` };
                }

                case "excel_add_sheet": {
                    const filename = params.filename as string;
                    const sheetName = params.sheetName as string;
                    await excel.addSheet(filename, sheetName);
                    return { success: true, data: `Added sheet "${sheetName}" to ${filename}` };
                }

                case "excel_auto_fit": {
                    const filename = params.filename as string;
                    const sheetName = params.sheetName as string;
                    await excel.autoFitColumns(filename, sheetName);
                    return { success: true, data: `Auto-fitted columns in ${sheetName}` };
                }

                case "excel_merge_cells": {
                    const filename = params.filename as string;
                    const sheetName = params.sheetName as string;
                    const startRow = params.startRow as number;
                    const startCol = params.startCol as number;
                    const endRow = params.endRow as number;
                    const endCol = params.endCol as number;
                    await excel.mergeCells(filename, sheetName, startRow, startCol, endRow, endCol);
                    return { success: true, data: `Merged cells in ${sheetName}` };
                }

                case "excel_read": {
                    const filename = params.filename as string;
                    const data = await excel.readWorkbook(filename);
                    return { success: true, data: JSON.stringify(data, null, 2) };
                }

                default:
                    return { success: false, error: `Unknown tool: ${toolName}` };
            }
        } catch (err) {
            return {
                success: false,
                error: `Office plugin error: ${(err as Error).message}`,
            };
        }
    },

    async cleanup() {
        // No cleanup needed
    },
};

export default plugin;
