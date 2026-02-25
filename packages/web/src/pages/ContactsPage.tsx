/**
 * Contacts Page — Search, view, and manage contacts.
 */

import React, { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../auth/api.js";

interface Contact {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    company: string | null;
    tags: string[];
    status: string;
    source: string;
    notes: string | null;
    created_at: string;
}

export function ContactsPage() {
    const [contacts, setContacts] = useState<Contact[]>([]);
    const [search, setSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState("all");
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [expandedId, setExpandedId] = useState<string | null>(null);

    const loadContacts = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (search) params.set("search", search);
            if (statusFilter !== "all") params.set("status", statusFilter);
            const data = await apiFetch<{ contacts: Contact[] }>(`/api/crm/contacts?${params}`);
            setContacts(data.contacts);
        } catch { /* ignore */ }
        setLoading(false);
    }, [search, statusFilter]);

    useEffect(() => { loadContacts(); }, [loadContacts]);

    return (
        <div style={{ padding: "32px 40px", maxWidth: 1000 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
                <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 600 }}>Contacts</h1>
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
                    {showForm ? "Cancel" : "+ Add Contact"}
                </button>
            </div>

            {/* Add Contact Form */}
            {showForm && (
                <ContactForm onSave={() => { setShowForm(false); loadContacts(); }} />
            )}

            {/* Search & Filter */}
            <div style={{ display: "flex", gap: 12, marginBottom: 20 }}>
                <input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search by name, email, or company..."
                    style={{
                        flex: 1,
                        padding: "8px 14px",
                        background: "#0d1117",
                        border: "1px solid #30363d",
                        borderRadius: 6,
                        color: "#e6edf3",
                        fontSize: 14,
                        outline: "none",
                    }}
                />
                <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value)}
                    style={{
                        padding: "8px 14px",
                        background: "#0d1117",
                        border: "1px solid #30363d",
                        borderRadius: 6,
                        color: "#e6edf3",
                        fontSize: 14,
                    }}
                >
                    <option value="all">All Status</option>
                    <option value="active">Active</option>
                    <option value="lead">Lead</option>
                    <option value="customer">Customer</option>
                    <option value="inactive">Inactive</option>
                </select>
            </div>

            {/* Contact List */}
            {loading ? (
                <div style={{ color: "#8b949e", padding: 20 }}>Loading contacts...</div>
            ) : contacts.length === 0 ? (
                <div style={{
                    background: "#161b22",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 40,
                    textAlign: "center",
                    color: "#8b949e",
                }}>
                    No contacts found. Try talking to the Agent: "Add a new contact"
                </div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {contacts.map(contact => (
                        <div key={contact.id} style={{
                            background: "#161b22",
                            border: "1px solid #21262d",
                            borderRadius: 8,
                            padding: "12px 16px",
                            cursor: "pointer",
                        }}
                        onClick={() => setExpandedId(expandedId === contact.id ? null : contact.id)}
                        >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                <div>
                                    <span style={{ color: "#e6edf3", fontSize: 15, fontWeight: 500 }}>
                                        {contact.name}
                                    </span>
                                    {contact.company && (
                                        <span style={{ color: "#8b949e", fontSize: 13, marginLeft: 8 }}>
                                            {contact.company}
                                        </span>
                                    )}
                                </div>
                                <span style={{
                                    padding: "2px 8px",
                                    borderRadius: 12,
                                    fontSize: 11,
                                    background: statusBg(contact.status),
                                    color: statusFg(contact.status),
                                }}>
                                    {contact.status}
                                </span>
                            </div>

                            {/* Expanded details */}
                            {expandedId === contact.id && (
                                <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #21262d" }}>
                                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                        {contact.email && <Detail label="Email" value={contact.email} />}
                                        {contact.phone && <Detail label="Phone" value={contact.phone} />}
                                        {contact.source && <Detail label="Source" value={contact.source} />}
                                        {contact.tags.length > 0 && <Detail label="Tags" value={contact.tags.join(", ")} />}
                                    </div>
                                    {contact.notes && (
                                        <div style={{ marginTop: 8, color: "#8b949e", fontSize: 13 }}>
                                            {contact.notes}
                                        </div>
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

function Detail({ label, value }: { label: string; value: string }) {
    return (
        <div>
            <span style={{ color: "#484f58", fontSize: 11, textTransform: "uppercase" }}>{label}</span>
            <div style={{ color: "#c9d1d9", fontSize: 13 }}>{value}</div>
        </div>
    );
}

function ContactForm({ onSave }: { onSave: () => void }) {
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [phone, setPhone] = useState("");
    const [company, setCompany] = useState("");
    const [status, setStatus] = useState("active");
    const [saving, setSaving] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;
        setSaving(true);
        try {
            await apiFetch("/api/crm/contacts", {
                method: "POST",
                body: { name, email: email || undefined, phone: phone || undefined, company: company || undefined, status },
            });
            onSave();
        } catch { /* ignore */ }
        setSaving(false);
    };

    const inputStyle = {
        padding: "8px 12px",
        background: "#0d1117",
        border: "1px solid #30363d",
        borderRadius: 6,
        color: "#e6edf3",
        fontSize: 14,
        outline: "none",
        width: "100%",
    };

    return (
        <form onSubmit={handleSubmit} style={{
            background: "#161b22",
            border: "1px solid #21262d",
            borderRadius: 8,
            padding: 20,
            marginBottom: 20,
        }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <input placeholder="Name *" value={name} onChange={e => setName(e.target.value)} required style={inputStyle} />
                <input placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} type="email" style={inputStyle} />
                <input placeholder="Phone" value={phone} onChange={e => setPhone(e.target.value)} style={inputStyle} />
                <input placeholder="Company" value={company} onChange={e => setCompany(e.target.value)} style={inputStyle} />
            </div>
            <div style={{ display: "flex", gap: 12, marginTop: 12, alignItems: "center" }}>
                <select value={status} onChange={e => setStatus(e.target.value)} style={{ ...inputStyle, width: "auto" }}>
                    <option value="active">Active</option>
                    <option value="lead">Lead</option>
                    <option value="customer">Customer</option>
                </select>
                <button type="submit" disabled={saving || !name.trim()} style={{
                    padding: "8px 20px",
                    background: name.trim() ? "#238636" : "#21262d",
                    color: "#fff",
                    border: "none",
                    borderRadius: 6,
                    cursor: name.trim() ? "pointer" : "default",
                    fontSize: 14,
                }}>
                    {saving ? "Saving..." : "Save Contact"}
                </button>
            </div>
        </form>
    );
}

function statusBg(status: string): string {
    switch (status) {
        case "active": return "#0d419d33";
        case "customer": return "#23863633";
        case "lead": return "#d2a8ff22";
        case "inactive": return "#21262d";
        default: return "#21262d";
    }
}

function statusFg(status: string): string {
    switch (status) {
        case "active": return "#00e5cc";
        case "customer": return "#3fb950";
        case "lead": return "#d2a8ff";
        case "inactive": return "#484f58";
        default: return "#8b949e";
    }
}
