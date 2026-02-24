/**
 * KnowledgePanel — Upload and manage knowledge base documents.
 * Shown in the sidebar when the "Knowledge" tab is active.
 */

import React, { useRef, useState } from "react";
import type { KBDocument } from "../../hooks/useKnowledgeBase.js";

interface KnowledgePanelProps {
    documents: KBDocument[];
    isLoading: boolean;
    isUploading: boolean;
    error: string | null;
    onUpload: (file: File) => Promise<void>;
    onDelete: (docId: string) => Promise<void>;
}

const ACCEPT = ".pdf,.txt,.md,.csv,.json";

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(dateStr: string): string {
    const d = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - d.getTime();
    if (diff < 60_000) return "Just now";
    if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m ago`;
    if (diff < 86400_000) return `${Math.floor(diff / 3600_000)}h ago`;
    return d.toLocaleDateString();
}

function fileIcon(mime: string): string {
    if (mime === "application/pdf") return "\u{1F4C4}";
    if (mime === "application/json") return "\u{1F4CB}";
    if (mime.includes("csv")) return "\u{1F4CA}";
    return "\u{1F4DD}";
}

export function KnowledgePanel({
    documents,
    isLoading,
    isUploading,
    error,
    onUpload,
    onDelete,
}: KnowledgePanelProps) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            await onUpload(file);
        } catch {
            // error is set by the hook
        }
        // Reset input so same file can be re-uploaded
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handleDelete = async (docId: string) => {
        if (confirmDelete === docId) {
            await onDelete(docId);
            setConfirmDelete(null);
        } else {
            setConfirmDelete(docId);
            // Auto-reset confirm after 3 seconds
            setTimeout(() => setConfirmDelete(prev => prev === docId ? null : prev), 3000);
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
            {/* Upload button */}
            <div style={{ padding: "16px 12px 8px" }}>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPT}
                    onChange={handleFileChange}
                    style={{ display: "none" }}
                />
                <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploading}
                    style={{
                        width: "100%",
                        padding: "10px 12px",
                        background: isUploading ? "#21262d" : "#161b22",
                        border: "1px solid #30363d",
                        borderRadius: 8,
                        color: isUploading ? "#8b949e" : "#e6edf3",
                        fontSize: 14,
                        cursor: isUploading ? "wait" : "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 8,
                        transition: "background 0.15s",
                    }}
                    onMouseEnter={e => { if (!isUploading) e.currentTarget.style.background = "#21262d"; }}
                    onMouseLeave={e => { if (!isUploading) e.currentTarget.style.background = "#161b22"; }}
                >
                    {isUploading ? (
                        <>
                            <span style={{ fontSize: 14 }}>&#8987;</span>
                            Uploading...
                        </>
                    ) : (
                        <>
                            <span style={{ fontSize: 16 }}>+</span>
                            Upload document
                        </>
                    )}
                </button>
            </div>

            {/* Error message */}
            {error && (
                <div style={{
                    margin: "0 12px",
                    padding: "8px 10px",
                    background: "rgba(248, 81, 73, 0.1)",
                    border: "1px solid rgba(248, 81, 73, 0.3)",
                    borderRadius: 6,
                    color: "#f85149",
                    fontSize: 12,
                }}>
                    {error}
                </div>
            )}

            {/* Document list */}
            <div style={{
                flex: 1,
                overflowY: "auto",
                padding: "4px 8px",
            }}>
                {isLoading && documents.length === 0 && (
                    <div style={{
                        padding: "24px 8px",
                        textAlign: "center",
                        color: "#484f58",
                        fontSize: 13,
                    }}>
                        Loading...
                    </div>
                )}

                {!isLoading && documents.length === 0 && (
                    <div style={{
                        padding: "24px 12px",
                        textAlign: "center",
                        color: "#484f58",
                        fontSize: 13,
                        lineHeight: 1.5,
                    }}>
                        Upload documents to teach Orbis about your brand, content strategy, processes, and more.
                        <div style={{
                            marginTop: 12,
                            fontSize: 11,
                            color: "#30363d",
                        }}>
                            Supports: PDF, TXT, MD, CSV, JSON
                        </div>
                    </div>
                )}

                {documents.map(doc => {
                    const isHovered = doc.id === hoveredId;
                    const isConfirming = doc.id === confirmDelete;
                    return (
                        <div
                            key={doc.id}
                            onMouseEnter={() => setHoveredId(doc.id)}
                            onMouseLeave={() => setHoveredId(null)}
                            style={{
                                padding: "8px 10px",
                                borderRadius: 6,
                                background: isHovered ? "rgba(22, 27, 34, 0.5)" : "transparent",
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                transition: "background 0.1s",
                            }}
                        >
                            <span style={{ fontSize: 16, flexShrink: 0 }}>
                                {fileIcon(doc.mimeType)}
                            </span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{
                                    color: "#e6edf3",
                                    fontSize: 13,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                }}>
                                    {doc.filename}
                                </div>
                                <div style={{
                                    color: "#484f58",
                                    fontSize: 11,
                                    marginTop: 2,
                                }}>
                                    {formatFileSize(doc.fileSize)} · {doc.chunkCount} chunks · {formatDate(doc.createdAt)}
                                </div>
                            </div>
                            {isHovered && (
                                <button
                                    onClick={() => handleDelete(doc.id)}
                                    style={{
                                        background: "none",
                                        border: "none",
                                        color: isConfirming ? "#f85149" : "#484f58",
                                        cursor: "pointer",
                                        fontSize: 12,
                                        padding: "2px 6px",
                                        borderRadius: 4,
                                        flexShrink: 0,
                                    }}
                                    title={isConfirming ? "Click again to confirm" : "Delete document"}
                                >
                                    {isConfirming ? "Confirm?" : "\u2715"}
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Info footer */}
            <div style={{
                padding: "8px 16px",
                borderTop: "1px solid #21262d",
                fontSize: 11,
                color: "#484f58",
                textAlign: "center",
            }}>
                {documents.length} document{documents.length !== 1 ? "s" : ""}
            </div>
        </div>
    );
}
