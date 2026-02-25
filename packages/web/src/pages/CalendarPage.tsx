/**
 * Calendar Page — View and manage appointments.
 */

import React, { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../auth/api.js";

interface Appointment {
    id: string;
    title: string;
    description: string | null;
    start_at: string;
    end_at: string | null;
    location: string | null;
    status: string;
    contact_name: string | null;
}

export function CalendarPage() {
    const [appointments, setAppointments] = useState<Appointment[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [filter, setFilter] = useState("upcoming");

    const loadAppointments = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (filter === "upcoming") {
                params.set("from", new Date().toISOString());
            }
            if (filter !== "all" && filter !== "upcoming") {
                params.set("status", filter);
            }
            const data = await apiFetch<{ appointments: Appointment[] }>(`/api/crm/appointments?${params}`);
            setAppointments(data.appointments);
        } catch { /* ignore */ }
        setLoading(false);
    }, [filter]);

    useEffect(() => { loadAppointments(); }, [loadAppointments]);

    // Group appointments by date
    const grouped = groupByDate(appointments);

    return (
        <div style={{ padding: "32px 40px", maxWidth: 1000 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
                <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 600 }}>Calendar</h1>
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
                    {showForm ? "Cancel" : "+ New Appointment"}
                </button>
            </div>

            {showForm && (
                <AppointmentForm onSave={() => { setShowForm(false); loadAppointments(); }} />
            )}

            {/* Filter */}
            <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
                {["upcoming", "all", "completed", "cancelled"].map(f => (
                    <button
                        key={f}
                        onClick={() => setFilter(f)}
                        style={{
                            padding: "6px 14px",
                            background: filter === f ? "#1f6feb" : "#21262d",
                            color: filter === f ? "#fff" : "#8b949e",
                            border: "none",
                            borderRadius: 6,
                            cursor: "pointer",
                            fontSize: 13,
                            textTransform: "capitalize",
                        }}
                    >
                        {f}
                    </button>
                ))}
            </div>

            {loading ? (
                <div style={{ color: "#8b949e", padding: 20 }}>Loading appointments...</div>
            ) : appointments.length === 0 ? (
                <div style={{
                    background: "#161b22",
                    border: "1px solid #21262d",
                    borderRadius: 8,
                    padding: 40,
                    textAlign: "center",
                    color: "#8b949e",
                }}>
                    No appointments found. Try: "Schedule a meeting with Maria for tomorrow at 3pm"
                </div>
            ) : (
                Object.entries(grouped).map(([date, apts]) => (
                    <div key={date} style={{ marginBottom: 20 }}>
                        <div style={{ color: "#8b949e", fontSize: 13, fontWeight: 600, marginBottom: 8, textTransform: "uppercase" }}>
                            {date}
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            {apts.map(apt => (
                                <div key={apt.id} style={{
                                    background: "#161b22",
                                    border: "1px solid #21262d",
                                    borderRadius: 8,
                                    padding: "12px 16px",
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                }}>
                                    <div>
                                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                            <span style={{ color: "#00e5cc", fontSize: 13, fontWeight: 600, minWidth: 50 }}>
                                                {formatTime(apt.start_at)}
                                            </span>
                                            <span style={{ color: "#e6edf3", fontSize: 15 }}>{apt.title}</span>
                                        </div>
                                        <div style={{ display: "flex", gap: 12, marginTop: 4, marginLeft: 58 }}>
                                            {apt.contact_name && (
                                                <span style={{ color: "#8b949e", fontSize: 12 }}>
                                                    {apt.contact_name}
                                                </span>
                                            )}
                                            {apt.location && (
                                                <span style={{ color: "#8b949e", fontSize: 12 }}>
                                                    {apt.location}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <span style={{
                                        padding: "2px 8px",
                                        borderRadius: 12,
                                        fontSize: 11,
                                        background: apt.status === "scheduled" ? "#0d419d33" : apt.status === "completed" ? "#23863633" : "#21262d",
                                        color: apt.status === "scheduled" ? "#00e5cc" : apt.status === "completed" ? "#3fb950" : "#8b949e",
                                    }}>
                                        {apt.status}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                ))
            )}
        </div>
    );
}

function AppointmentForm({ onSave }: { onSave: () => void }) {
    const [title, setTitle] = useState("");
    const [startAt, setStartAt] = useState("");
    const [location, setLocation] = useState("");
    const [description, setDescription] = useState("");
    const [saving, setSaving] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!title.trim() || !startAt) return;
        setSaving(true);
        try {
            await apiFetch("/api/crm/appointments", {
                method: "POST",
                body: { title, start_at: startAt, location: location || undefined, description: description || undefined },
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
                <input placeholder="Title *" value={title} onChange={e => setTitle(e.target.value)} required style={inputStyle} />
                <input type="datetime-local" value={startAt} onChange={e => setStartAt(e.target.value)} required style={inputStyle} />
                <input placeholder="Location" value={location} onChange={e => setLocation(e.target.value)} style={inputStyle} />
                <input placeholder="Description" value={description} onChange={e => setDescription(e.target.value)} style={inputStyle} />
            </div>
            <button type="submit" disabled={saving || !title.trim() || !startAt} style={{
                marginTop: 12,
                padding: "8px 20px",
                background: (title.trim() && startAt) ? "#238636" : "#21262d",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                cursor: (title.trim() && startAt) ? "pointer" : "default",
                fontSize: 14,
            }}>
                {saving ? "Saving..." : "Save Appointment"}
            </button>
        </form>
    );
}

function groupByDate(appointments: Appointment[]): Record<string, Appointment[]> {
    const groups: Record<string, Appointment[]> = {};
    for (const apt of appointments) {
        const date = new Date(apt.start_at).toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
        });
        if (!groups[date]) groups[date] = [];
        groups[date].push(apt);
    }
    return groups;
}

function formatTime(iso: string): string {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
