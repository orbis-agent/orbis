/**
 * Invoices Page — Create and manage invoices.
 */

import React, { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../auth/api.js";

interface Invoice {
    id: string;
    invoice_number: string;
    items: any;
    subtotal: string;
    total: string;
    currency: string;
    status: string;
    due_date: string | null;
    paid_at: string | null;
    contact_name: string | null;
    created_at: string;
}

export function InvoicesPage() {
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [loading, setLoading] = useState(true);
    const [statusFilter, setStatusFilter] = useState("all");
    const [showForm, setShowForm] = useState(false);

    const loadInvoices = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (statusFilter !== "all") params.set("status", statusFilter);
            const data = await apiFetch<{ invoices: Invoice[] }>(`/api/crm/invoices?${params}`);
            setInvoices(data.invoices);
        } catch { /* ignore */ }
        setLoading(false);
    }, [statusFilter]);

    useEffect(() => { loadInvoices(); }, [loadInvoices]);

    const updateStatus = async (id: string, status: string) => {
        try {
            await apiFetch(`/api/crm/invoices/${id}`, { method: "PUT", body: { status } });
            loadInvoices();
        } catch { /* ignore */ }
    };

    return (
        <div style={{ padding: "32px 40px", maxWidth: 1000 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
                <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 600 }}>Invoices</h1>
                <button
                    onClick={() => setShowForm(!showForm)}
                    style={{
                        padding: "8px 16px",
                        background: "#238636",
                        color: "#fff",
                        border: "none",
                        borderRadius: 6,
                        cursor: "pointer",
                        fontSize: 14,
                    }}
                >
                    {showForm ? "Cancel" : "+ New Invoice"}
                </button>
            </div>

            {showForm && (
                <InvoiceForm onSave={() => { setShowForm(false); loadInvoices(); }} />
            )}

            {/* Status Filter */}
            <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
                {["all", "draft", "sent", "paid", "overdue", "cancelled"].map(s => (
                    <button
                        key={s}
                        onClick={() => setStatusFilter(s)}
                        style={{
                            padding: "6px 14px",
                            background: statusFilter === s ? "#1f6feb" : "#21262d",
                            color: statusFilter === s ? "#fff" : "#8b949e",
                            border: "none",
                            borderRadius: 6,
                            cursor: "pointer",
                            fontSize: 13,
                            textTransform: "capitalize",
                        }}
                    >
                        {s}
                    </button>
                ))}
            </div>

            {loading ? (
                <div style={{ color: "#8b949e", padding: 20 }}>Loading invoices...</div>
            ) : invoices.length === 0 ? (
                <div style={{
                    background: "#161b22",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 40,
                    textAlign: "center",
                    color: "#8b949e",
                }}>
                    No invoices found. Try: "Create an invoice for 2 hours of consulting at $100/hr"
                </div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {invoices.map(inv => (
                        <div key={inv.id} style={{
                            background: "#161b22",
                            border: "1px solid #21262d",
                            borderRadius: 8,
                            padding: "14px 16px",
                        }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                <div>
                                    <span style={{ color: "#00e5cc", fontSize: 14, fontWeight: 600 }}>
                                        {inv.invoice_number}
                                    </span>
                                    {inv.contact_name && (
                                        <span style={{ color: "#8b949e", fontSize: 13, marginLeft: 12 }}>
                                            {inv.contact_name}
                                        </span>
                                    )}
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                                    <span style={{ color: "#e6edf3", fontSize: 16, fontWeight: 600 }}>
                                        {inv.currency} {parseFloat(inv.total).toFixed(2)}
                                    </span>
                                    <span style={{
                                        padding: "2px 8px",
                                        borderRadius: 12,
                                        fontSize: 11,
                                        background: invoiceStatusBg(inv.status),
                                        color: invoiceStatusFg(inv.status),
                                    }}>
                                        {inv.status}
                                    </span>
                                </div>
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                                <div style={{ color: "#484f58", fontSize: 12 }}>
                                    {new Date(inv.created_at).toLocaleDateString()}
                                    {inv.due_date && ` \u2022 Due: ${new Date(inv.due_date).toLocaleDateString()}`}
                                </div>
                                <div style={{ display: "flex", gap: 6 }}>
                                    {inv.status === "draft" && (
                                        <ActionBtn label="Mark Sent" onClick={() => updateStatus(inv.id, "sent")} />
                                    )}
                                    {(inv.status === "sent" || inv.status === "overdue") && (
                                        <ActionBtn label="Mark Paid" onClick={() => updateStatus(inv.id, "paid")} color="#238636" />
                                    )}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function ActionBtn({ label, onClick, color }: { label: string; onClick: () => void; color?: string }) {
    return (
        <button onClick={onClick} style={{
            padding: "3px 10px",
            background: "transparent",
            color: color || "#00e5cc",
            border: `1px solid ${color || "#30363d"}`,
            borderRadius: 4,
            cursor: "pointer",
            fontSize: 11,
        }}>
            {label}
        </button>
    );
}

function InvoiceForm({ onSave }: { onSave: () => void }) {
    const [items, setItems] = useState([{ description: "", quantity: 1, unit_price: 0 }]);
    const [currency, setCurrency] = useState("USD");
    const [dueDate, setDueDate] = useState("");
    const [saving, setSaving] = useState(false);

    const addItem = () => setItems([...items, { description: "", quantity: 1, unit_price: 0 }]);
    const removeItem = (idx: number) => setItems(items.filter((_, i) => i !== idx));
    const updateItem = (idx: number, field: string, value: string | number) => {
        const updated = [...items];
        (updated[idx] as any)[field] = value;
        setItems(updated);
    };

    const subtotal = items.reduce((sum, item) => sum + (item.quantity * item.unit_price), 0);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (items.every(i => !i.description.trim())) return;
        setSaving(true);
        try {
            await apiFetch("/api/crm/invoices", {
                method: "POST",
                body: {
                    items: items.filter(i => i.description.trim()),
                    currency,
                    due_date: dueDate || undefined,
                },
            });
            onSave();
        } catch { /* ignore */ }
        setSaving(false);
    };

    const inputStyle = {
        padding: "6px 10px",
        background: "#0d1117",
        border: "1px solid #30363d",
        borderRadius: 4,
        color: "#e6edf3",
        fontSize: 13,
        outline: "none",
    };

    return (
        <form onSubmit={handleSubmit} style={{
            background: "#161b22",
            border: "1px solid #21262d",
            borderRadius: 8,
            padding: 20,
            marginBottom: 20,
        }}>
            <div style={{ color: "#8b949e", fontSize: 12, marginBottom: 12, textTransform: "uppercase" }}>Line Items</div>
            {items.map((item, idx) => (
                <div key={idx} style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
                    <input
                        placeholder="Description"
                        value={item.description}
                        onChange={e => updateItem(idx, "description", e.target.value)}
                        style={{ ...inputStyle, flex: 3 }}
                    />
                    <input
                        type="number"
                        placeholder="Qty"
                        value={item.quantity}
                        onChange={e => updateItem(idx, "quantity", parseInt(e.target.value) || 0)}
                        style={{ ...inputStyle, width: 60 }}
                        min={1}
                    />
                    <input
                        type="number"
                        placeholder="Price"
                        value={item.unit_price}
                        onChange={e => updateItem(idx, "unit_price", parseFloat(e.target.value) || 0)}
                        style={{ ...inputStyle, width: 80 }}
                        step="0.01"
                    />
                    <span style={{ color: "#8b949e", fontSize: 13, minWidth: 60, textAlign: "right" }}>
                        ${(item.quantity * item.unit_price).toFixed(2)}
                    </span>
                    {items.length > 1 && (
                        <button type="button" onClick={() => removeItem(idx)} style={{
                            background: "transparent",
                            border: "none",
                            color: "#f85149",
                            cursor: "pointer",
                            fontSize: 16,
                        }}>
                            x
                        </button>
                    )}
                </div>
            ))}
            <button type="button" onClick={addItem} style={{
                background: "transparent",
                border: "1px dashed #30363d",
                color: "#8b949e",
                padding: "6px 12px",
                borderRadius: 4,
                cursor: "pointer",
                fontSize: 12,
                marginBottom: 12,
            }}>
                + Add line item
            </button>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, paddingTop: 12, borderTop: "1px solid #21262d" }}>
                <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                    <select value={currency} onChange={e => setCurrency(e.target.value)} style={{ ...inputStyle }}>
                        <option value="USD">USD</option>
                        <option value="EUR">EUR</option>
                        <option value="GBP">GBP</option>
                        <option value="MXN">MXN</option>
                    </select>
                    <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} style={inputStyle} placeholder="Due date" />
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                    <span style={{ color: "#e6edf3", fontSize: 16, fontWeight: 600 }}>
                        Total: {currency} {subtotal.toFixed(2)}
                    </span>
                    <button type="submit" disabled={saving} style={{
                        padding: "8px 20px",
                        background: "#238636",
                        color: "#fff",
                        border: "none",
                        borderRadius: 6,
                        cursor: "pointer",
                        fontSize: 14,
                    }}>
                        {saving ? "Creating..." : "Create Invoice"}
                    </button>
                </div>
            </div>
        </form>
    );
}

function invoiceStatusBg(status: string): string {
    switch (status) {
        case "paid": return "#23863633";
        case "sent": return "#0d419d33";
        case "draft": return "#21262d";
        case "overdue": return "#f8514933";
        case "cancelled": return "#21262d";
        default: return "#21262d";
    }
}

function invoiceStatusFg(status: string): string {
    switch (status) {
        case "paid": return "#3fb950";
        case "sent": return "#00e5cc";
        case "draft": return "#8b949e";
        case "overdue": return "#f85149";
        case "cancelled": return "#484f58";
        default: return "#8b949e";
    }
}
