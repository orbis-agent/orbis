/**
 * useKnowledgeBase — React hook for managing the user's knowledge base documents.
 * Lists, uploads, and deletes documents via the REST API.
 */

import { useState, useCallback, useEffect } from "react";
import { apiFetch, apiUpload } from "../auth/api.js";

export interface KBDocument {
    id: string;
    filename: string;
    mimeType: string;
    fileSize: number;
    chunkCount: number;
    createdAt: string;
}

interface UseKnowledgeBaseReturn {
    documents: KBDocument[];
    isLoading: boolean;
    isUploading: boolean;
    error: string | null;
    refresh: () => void;
    upload: (file: File) => Promise<void>;
    remove: (docId: string) => Promise<void>;
}

export function useKnowledgeBase(): UseKnowledgeBaseReturn {
    const [documents, setDocuments] = useState<KBDocument[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        try {
            const docs = await apiFetch<KBDocument[]>("/api/knowledge");
            setDocuments(docs);
        } catch (err) {
            console.error("Failed to load KB documents:", err);
            setError("Failed to load documents");
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        refresh();
    }, [refresh]);

    const upload = useCallback(async (file: File) => {
        setIsUploading(true);
        setError(null);
        try {
            const formData = new FormData();
            formData.append("file", file);
            await apiUpload("/api/knowledge/upload", formData);
            await refresh();
        } catch (err) {
            const message = err instanceof Error ? err.message : "Upload failed";
            setError(message);
            throw err;
        } finally {
            setIsUploading(false);
        }
    }, [refresh]);

    const remove = useCallback(async (docId: string) => {
        setError(null);
        try {
            await apiFetch(`/api/knowledge/${docId}`, { method: "DELETE" });
            setDocuments(prev => prev.filter(d => d.id !== docId));
        } catch (err) {
            const message = err instanceof Error ? err.message : "Delete failed";
            setError(message);
        }
    }, []);

    return { documents, isLoading, isUploading, error, refresh, upload, remove };
}
