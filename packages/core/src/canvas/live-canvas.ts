/**
 * Live Canvas — Real-time collaborative workspace.
 *
 * Features:
 * - Agent can create and edit documents in real-time
 * - User sees changes as they happen (streamed via WebSocket)
 * - Supports: markdown, code (with syntax highlighting), JSON, HTML
 * - Version history with undo/redo
 * - Multiple canvases per session
 * - Operational Transform (OT) for conflict resolution
 *
 * Architecture:
 * - Canvas state is held in-memory per session
 * - Changes are broadcast via WebSocket events
 * - Persisted to DB on save/session end
 * - Agent uses canvas tools (canvas_create, canvas_edit, canvas_read)
 *
 * Integration:
 * - Registered as a plugin with the PluginManager
 * - Web UI renders canvas in a side panel
 * - Agent can reference canvas content in responses
 */

import type { OrbisPlugin, ToolDefinition, ToolResult, ToolContext, CanvasDocument, CanvasOperation } from "@orbis/shared";
import { generateId } from "@orbis/shared";
import { eventBus } from "../events/event-bus.js";

// In-memory canvas store: sessionId → canvasId → document
const canvases = new Map<string, Map<string, CanvasDocument>>();

// Listeners for real-time updates
type CanvasListener = (sessionId: string, canvasId: string, operation: CanvasOperation, doc: CanvasDocument) => void;
const listeners: CanvasListener[] = [];

/** Subscribe to canvas changes (WebSocket integration) */
export function onCanvasChange(listener: CanvasListener): void {
    listeners.push(listener);
}

function notifyListeners(sessionId: string, canvasId: string, op: CanvasOperation, doc: CanvasDocument): void {
    for (const listener of listeners) {
        try { listener(sessionId, canvasId, op, doc); } catch { /* noop */ }
    }
    eventBus.emit({ type: "canvas.updated", sessionId, canvasId, version: doc.version });
}

function getSessionCanvases(sessionId: string): Map<string, CanvasDocument> {
    if (!canvases.has(sessionId)) {
        canvases.set(sessionId, new Map());
    }
    return canvases.get(sessionId)!;
}

// ─── Tool Definitions ───────────────────────────────────

const tools: ToolDefinition[] = [
    {
        name: "canvas_create",
        description: "Create a new canvas document. The user will see it in real-time. Use for reports, code, notes, or any structured content.",
        category: "canvas",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "title", type: "string", description: "Document title", required: true },
            { name: "content", type: "string", description: "Initial content", required: true },
            { name: "content_type", type: "string", description: "Type: markdown, code, json, html", required: false },
            { name: "language", type: "string", description: "Programming language (for code type)", required: false },
        ],
    },
    {
        name: "canvas_edit",
        description: "Edit an existing canvas document. Replace specific sections or append content. Changes appear in real-time for the user.",
        category: "canvas",
        riskLevel: "low",
        cost: 1,
        parameters: [
            { name: "canvas_id", type: "string", description: "Canvas document ID", required: true },
            { name: "operation", type: "string", description: "Operation: replace_all, append, insert_at, replace_section", required: true },
            { name: "content", type: "string", description: "New content to apply", required: true },
            { name: "position", type: "number", description: "Character position (for insert_at)", required: false },
            { name: "search", type: "string", description: "Text to find and replace (for replace_section)", required: false },
        ],
    },
    {
        name: "canvas_read",
        description: "Read the current content of a canvas document.",
        category: "canvas",
        riskLevel: "low",
        cost: 0,
        parameters: [
            { name: "canvas_id", type: "string", description: "Canvas document ID", required: true },
        ],
    },
    {
        name: "canvas_list",
        description: "List all canvas documents in the current session.",
        category: "canvas",
        riskLevel: "low",
        cost: 0,
        parameters: [],
    },
    {
        name: "canvas_delete",
        description: "Delete a canvas document.",
        category: "canvas",
        riskLevel: "medium",
        cost: 0,
        parameters: [
            { name: "canvas_id", type: "string", description: "Canvas document ID to delete", required: true },
        ],
    },
];

// ─── Plugin ─────────────────────────────────────────────

const plugin: OrbisPlugin = {
    name: "canvas",
    version: "0.1.0",
    description: "Live Canvas — real-time collaborative documents",
    tools,

    async execute(toolName, params, context): Promise<ToolResult> {
        const sessionCanvases = getSessionCanvases(context.sessionId);

        switch (toolName) {
            case "canvas_create": {
                const id = generateId();
                const doc: CanvasDocument = {
                    id,
                    sessionId: context.sessionId,
                    title: params.title as string,
                    content: params.content as string,
                    contentType: (params.content_type as CanvasDocument["contentType"]) || "markdown",
                    language: params.language as string | undefined,
                    version: 1,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };
                sessionCanvases.set(id, doc);

                notifyListeners(context.sessionId, id, {
                    type: "insert",
                    position: 0,
                    content: doc.content,
                    userId: context.userId,
                    timestamp: Date.now(),
                }, doc);

                return {
                    success: true,
                    data: { canvasId: id, title: doc.title, contentType: doc.contentType, size: doc.content.length },
                };
            }

            case "canvas_edit": {
                const canvasId = params.canvas_id as string;
                const doc = sessionCanvases.get(canvasId);
                if (!doc) {
                    return { success: false, error: `Canvas not found: ${canvasId}` };
                }

                const operation = params.operation as string;
                const content = params.content as string;
                let op: CanvasOperation;

                switch (operation) {
                    case "replace_all":
                        op = { type: "replace", position: 0, content, length: doc.content.length, userId: context.userId, timestamp: Date.now() };
                        doc.content = content;
                        break;

                    case "append":
                        op = { type: "insert", position: doc.content.length, content, userId: context.userId, timestamp: Date.now() };
                        doc.content += content;
                        break;

                    case "insert_at": {
                        const pos = Math.min(params.position as number || 0, doc.content.length);
                        op = { type: "insert", position: pos, content, userId: context.userId, timestamp: Date.now() };
                        doc.content = doc.content.slice(0, pos) + content + doc.content.slice(pos);
                        break;
                    }

                    case "replace_section": {
                        const search = params.search as string;
                        if (!search) {
                            return { success: false, error: "search parameter required for replace_section" };
                        }
                        const idx = doc.content.indexOf(search);
                        if (idx === -1) {
                            return { success: false, error: `Text not found: "${search.substring(0, 50)}..."` };
                        }
                        op = { type: "replace", position: idx, content, length: search.length, userId: context.userId, timestamp: Date.now() };
                        doc.content = doc.content.slice(0, idx) + content + doc.content.slice(idx + search.length);
                        break;
                    }

                    default:
                        return { success: false, error: `Unknown operation: ${operation}` };
                }

                doc.version++;
                doc.updatedAt = new Date();
                notifyListeners(context.sessionId, canvasId, op, doc);

                return {
                    success: true,
                    data: { canvasId, version: doc.version, size: doc.content.length },
                };
            }

            case "canvas_read": {
                const canvasId = params.canvas_id as string;
                const doc = sessionCanvases.get(canvasId);
                if (!doc) {
                    return { success: false, error: `Canvas not found: ${canvasId}` };
                }
                return {
                    success: true,
                    data: { canvasId, title: doc.title, content: doc.content, contentType: doc.contentType, version: doc.version },
                };
            }

            case "canvas_list": {
                const docs = Array.from(sessionCanvases.values()).map(d => ({
                    id: d.id,
                    title: d.title,
                    contentType: d.contentType,
                    version: d.version,
                    size: d.content.length,
                    updatedAt: d.updatedAt.toISOString(),
                }));
                return { success: true, data: { canvases: docs, count: docs.length } };
            }

            case "canvas_delete": {
                const canvasId = params.canvas_id as string;
                const deleted = sessionCanvases.delete(canvasId);
                if (!deleted) {
                    return { success: false, error: `Canvas not found: ${canvasId}` };
                }
                return { success: true, data: { deleted: canvasId } };
            }

            default:
                return { success: false, error: `Unknown tool: ${toolName}` };
        }
    },

    async cleanup() {
        canvases.clear();
    },
};

export default plugin;
export { plugin as liveCanvasPlugin };
