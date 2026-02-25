/**
 * SettingsPage — Centro de configuracion completo de Orbis.
 * Secciones: Perfil, Agente, Voz, Vision, Cognicion, Email, Integraciones.
 */

import React, { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../auth/api.js";
import { SetupChecklist } from "../components/ui/SetupChecklist.js";

// ─── Types ──────────────────────────────────────────────

interface UserProfile { id: string; email: string; name: string | null; role: string; }
interface PromptPreferences { agentName?: string; tone?: string; language?: string; customInstructions?: string; }
interface EmailProvider { name: string; displayName: string; note: string | null; }
interface EmailConfig { configured?: boolean; provider?: string; email?: string; fromName?: string; isActive?: boolean; }
interface CognitionPrefs {
    enableThinking?: boolean; enableReflection?: boolean; enableEvaluation?: boolean;
    enableKnowledgeGraph?: boolean; enablePlanning?: boolean; enableMetaCognition?: boolean;
    enableProactive?: boolean;
}
interface VoicePrefs { language?: string; ttsRate?: number; ttsPitch?: number; }
interface VisionPrefs { frameIntervalMs?: number; jpegQuality?: number; }
interface ToolDef { name: string; description: string; category: string; riskLevel: string; }

type Feedback = { type: "success" | "error"; text: string } | null;

// ─── Shared Styles ──────────────────────────────────────

const INPUT: React.CSSProperties = {
    padding: "8px 12px", background: "#0d1117", border: "1px solid #30363d",
    borderRadius: 6, color: "#e6edf3", fontSize: 14, outline: "none",
    width: "100%", boxSizing: "border-box" as const,
};
const CARD: React.CSSProperties = {
    background: "#161b22", border: "1px solid #21262d", borderRadius: 8,
    padding: 24, marginBottom: 24,
};
const LBL: React.CSSProperties = {
    color: "#8b949e", fontSize: 12, marginBottom: 6, display: "block",
    textTransform: "uppercase" as const, letterSpacing: 0.5,
};
const TITLE: React.CSSProperties = { color: "#e6edf3", fontSize: 16, fontWeight: 600, marginBottom: 16 };

function SaveBtn({ saving, onClick, disabled }: { saving: boolean; onClick: () => void; disabled?: boolean }) {
    const ok = !saving && !disabled;
    return (
        <button onClick={onClick} disabled={!ok} style={{
            padding: "8px 20px", background: ok ? "#238636" : "#21262d", color: "#fff",
            border: "none", borderRadius: 6, cursor: ok ? "pointer" : "default", fontSize: 14,
            opacity: saving ? 0.7 : 1,
        }}>
            {saving ? "Guardando..." : "Guardar"}
        </button>
    );
}

function Msg({ msg }: { msg: Feedback }) {
    if (!msg) return null;
    return <span style={{ fontSize: 13, color: msg.type === "success" ? "#3fb950" : "#f85149" }}>{msg.text}</span>;
}

function Toggle({ label, desc, value, onChange }: { label: string; desc: string; value: boolean; onChange: (v: boolean) => void }) {
    return (
        <div
            onClick={() => onChange(!value)}
            style={{
                display: "flex", justifyContent: "space-between", alignItems: "center",
                padding: "10px 14px", background: "#0d1117", border: "1px solid #21262d",
                borderRadius: 6, cursor: "pointer", transition: "border-color 0.15s",
            }}
        >
            <div>
                <div style={{ color: "#e6edf3", fontSize: 14 }}>{label}</div>
                <div style={{ color: "#484f58", fontSize: 12, marginTop: 2 }}>{desc}</div>
            </div>
            <div style={{
                width: 40, height: 22, borderRadius: 11, padding: 2,
                background: value ? "#238636" : "#30363d", transition: "background 0.2s",
                display: "flex", alignItems: "center",
            }}>
                <div style={{
                    width: 18, height: 18, borderRadius: "50%", background: "#fff",
                    transform: value ? "translateX(18px)" : "translateX(0)", transition: "transform 0.2s",
                }} />
            </div>
        </div>
    );
}

function Slider({ label, value, min, max, step, unit, onChange }: {
    label: string; value: number; min: number; max: number; step: number; unit?: string;
    onChange: (v: number) => void;
}) {
    return (
        <div>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <label style={LBL}>{label}</label>
                <span style={{ color: "#00e5cc", fontSize: 12 }}>{value}{unit || ""}</span>
            </div>
            <input type="range" min={min} max={max} step={step} value={value}
                onChange={e => onChange(parseFloat(e.target.value))}
                style={{ width: "100%", accentColor: "#00e5cc" }}
            />
        </div>
    );
}

// ─── Main ───────────────────────────────────────────────

export function SettingsPage() {
    return (
        <div style={{ padding: "32px 40px", maxWidth: 800, margin: "0 auto" }}>
            <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 600, marginBottom: 32 }}>Ajustes</h1>
            <SetupChecklist />
            <ApiKeysSection />
            <ProfileSection />
            <AgentSection />
            <VoiceSection />
            <VisionSection />
            <CognitionSection />
            <EmailSection />
            <ToolsSection />
            <MCPSection />
            <IntegrationsSection />
        </div>
    );
}

// ─── API Keys ──────────────────────────────────────────

interface ConfigKeyInfo {
    key: string;
    label: string;
    isSet: boolean;
    maskedValue: string;
    placeholder: string;
    helpUrl?: string;
    source: "db" | "env" | "none";
}

interface ConfigKeyGroup {
    category: string;
    label: string;
    keys: ConfigKeyInfo[];
}

const CATEGORY_ICONS: Record<string, string> = {
    llm: "\uD83E\uDDE0",
    voice: "\uD83C\uDF99\uFE0F",
    search: "\uD83D\uDD0D",
    ai: "\uD83C\uDFA8",
    automation: "\u26A1",
    channel: "\uD83D\uDCE8",
};

function ApiKeysSection() {
    const [groups, setGroups] = useState<ConfigKeyGroup[]>([]);
    const [loading, setLoading] = useState(true);
    const [expandedCat, setExpandedCat] = useState<string | null>(null);
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [newValue, setNewValue] = useState("");
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<Feedback>(null);
    const [showDevTips, setShowDevTips] = useState(false);

    const load = useCallback(() => {
        apiFetch<{ groups: ConfigKeyGroup[] }>("/api/config/keys")
            .then(r => setGroups(r.groups))
            .catch(() => {})
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => { load(); }, [load]);

    const saveKey = async (key: string) => {
        if (!newValue.trim()) return;
        setSaving(true);
        setMsg(null);
        try {
            const r = await apiFetch<{ groups: ConfigKeyGroup[] }>(`/api/config/keys/${key}`, {
                method: "PUT",
                body: { value: newValue },
            });
            setGroups(r.groups);
            setEditingKey(null);
            setNewValue("");
            setMsg({ type: "success", text: "Guardado. Cambio aplicado inmediatamente." });
        } catch (err) {
            setMsg({ type: "error", text: err instanceof Error ? err.message : "Error al guardar." });
        }
        setSaving(false);
    };

    const deleteKey = async (key: string) => {
        setSaving(true);
        setMsg(null);
        try {
            const r = await apiFetch<{ groups: ConfigKeyGroup[] }>(`/api/config/keys/${key}`, { method: "DELETE" });
            setGroups(r.groups);
            setEditingKey(null);
            setNewValue("");
            setMsg({ type: "success", text: "Eliminado." });
        } catch (err) {
            setMsg({ type: "error", text: err instanceof Error ? err.message : "Error." });
        }
        setSaving(false);
    };

    if (loading) {
        return (
            <div id="api-keys" style={CARD}>
                <div style={TITLE}>API Keys</div>
                <div style={{ color: "#8b949e" }}>Cargando...</div>
            </div>
        );
    }

    return (
        <div id="api-keys" style={CARD}>
            <div style={TITLE}>API Keys</div>
            <div style={{ color: "#484f58", fontSize: 12, marginTop: -10, marginBottom: 16 }}>
                Configura las API keys de tus servicios. Los cambios se aplican inmediatamente sin reiniciar.
            </div>

            {msg && (
                <div style={{
                    padding: "8px 12px", borderRadius: 6, marginBottom: 16, fontSize: 13,
                    background: msg.type === "success" ? "#23863620" : "#f8514920",
                    color: msg.type === "success" ? "#3fb950" : "#f85149",
                }}>
                    {msg.text}
                </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {groups.map(group => {
                    const isExpanded = expandedCat === group.category;
                    const setCount = group.keys.filter(k => k.isSet).length;
                    const allSet = setCount === group.keys.length;
                    const icon = CATEGORY_ICONS[group.category] || "\u2699\uFE0F";

                    return (
                        <div key={group.category} style={{
                            background: "#0d1117", border: "1px solid #21262d", borderRadius: 8,
                            overflow: "hidden", borderColor: isExpanded ? "#30363d" : "#21262d",
                        }}>
                            {/* Category header */}
                            <div
                                onClick={() => setExpandedCat(isExpanded ? null : group.category)}
                                style={{
                                    display: "flex", justifyContent: "space-between", alignItems: "center",
                                    padding: "14px 16px", cursor: "pointer",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                    <span style={{ fontSize: 18 }}>{icon}</span>
                                    <span style={{ color: "#e6edf3", fontSize: 14, fontWeight: 500 }}>{group.label}</span>
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span style={{
                                        padding: "2px 10px", borderRadius: 12, fontSize: 11,
                                        background: allSet ? "#23863622" : setCount > 0 ? "#d2992222" : "#f8514915",
                                        color: allSet ? "#3fb950" : setCount > 0 ? "#d29922" : "#8b949e",
                                    }}>
                                        {setCount}/{group.keys.length}
                                    </span>
                                    <span style={{
                                        color: "#484f58", fontSize: 10,
                                        transform: isExpanded ? "rotate(180deg)" : "rotate(0)",
                                        transition: "transform 0.2s",
                                    }}>{"\u25BC"}</span>
                                </div>
                            </div>

                            {/* Expanded keys */}
                            {isExpanded && (
                                <div style={{ borderTop: "1px solid #21262d", padding: "8px 16px 14px" }}>
                                    {group.keys.map(k => {
                                        const isEditing = editingKey === k.key;

                                        return (
                                            <div key={k.key} style={{
                                                padding: "10px 0",
                                                borderBottom: "1px solid #161b2280",
                                            }}>
                                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                            <span style={{ color: "#e6edf3", fontSize: 13, fontWeight: 500 }}>{k.label}</span>
                                                            {k.isSet && (
                                                                <span style={{
                                                                    padding: "1px 8px", borderRadius: 4, fontSize: 10,
                                                                    background: "#23863622", color: "#3fb950",
                                                                }}>
                                                                    {k.source === "db" ? "Guardado" : "En .env"}
                                                                </span>
                                                            )}
                                                        </div>
                                                        {k.isSet && !isEditing && (
                                                            <div style={{ color: "#484f58", fontSize: 12, marginTop: 4, fontFamily: "monospace" }}>
                                                                {k.maskedValue}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                                                        {k.helpUrl && (
                                                            <a
                                                                href={k.helpUrl}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                style={{
                                                                    padding: "4px 8px", fontSize: 11, color: "#00e5cc",
                                                                    textDecoration: "none", border: "1px solid #21262d",
                                                                    borderRadius: 4, background: "transparent",
                                                                }}
                                                            >
                                                                Obtener
                                                            </a>
                                                        )}
                                                        {!isEditing ? (
                                                            <button
                                                                onClick={() => { setEditingKey(k.key); setNewValue(""); setMsg(null); }}
                                                                style={{
                                                                    padding: "4px 10px", fontSize: 11,
                                                                    background: "transparent", color: "#8b949e",
                                                                    border: "1px solid #30363d", borderRadius: 4, cursor: "pointer",
                                                                }}
                                                            >
                                                                {k.isSet ? "Cambiar" : "Configurar"}
                                                            </button>
                                                        ) : (
                                                            <button
                                                                onClick={() => { setEditingKey(null); setNewValue(""); }}
                                                                style={{
                                                                    padding: "4px 10px", fontSize: 11,
                                                                    background: "transparent", color: "#8b949e",
                                                                    border: "1px solid #30363d", borderRadius: 4, cursor: "pointer",
                                                                }}
                                                            >
                                                                Cancelar
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Edit form */}
                                                {isEditing && (
                                                    <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center" }}>
                                                        <input
                                                            type="password"
                                                            value={newValue}
                                                            onChange={e => setNewValue(e.target.value)}
                                                            placeholder={k.placeholder}
                                                            autoFocus
                                                            onKeyDown={e => { if (e.key === "Enter") saveKey(k.key); }}
                                                            style={{ ...INPUT, fontSize: 12, fontFamily: "monospace", flex: 1 }}
                                                        />
                                                        <button
                                                            onClick={() => saveKey(k.key)}
                                                            disabled={saving || !newValue.trim()}
                                                            style={{
                                                                padding: "8px 14px", fontSize: 12,
                                                                background: saving || !newValue.trim() ? "#21262d" : "#238636",
                                                                color: "#fff", border: "none", borderRadius: 6,
                                                                cursor: saving ? "default" : "pointer", flexShrink: 0,
                                                            }}
                                                        >
                                                            {saving ? "..." : "Guardar"}
                                                        </button>
                                                        {k.isSet && k.source === "db" && (
                                                            <button
                                                                onClick={() => deleteKey(k.key)}
                                                                disabled={saving}
                                                                style={{
                                                                    padding: "8px 10px", fontSize: 12,
                                                                    background: "transparent", color: "#f85149",
                                                                    border: "1px solid #f8514940", borderRadius: 6,
                                                                    cursor: "pointer", flexShrink: 0,
                                                                }}
                                                            >
                                                                Eliminar
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Dev tips */}
            <div style={{ marginTop: 16 }}>
                <div
                    onClick={() => setShowDevTips(!showDevTips)}
                    style={{ color: "#484f58", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
                >
                    <span style={{ transform: showDevTips ? "rotate(90deg)" : "rotate(0)", transition: "transform 0.2s" }}>{"\u25B6"}</span>
                    Para desarrolladores (CLI)
                </div>
                {showDevTips && (
                    <div style={{
                        marginTop: 8, padding: "12px 16px", background: "#0d1117",
                        border: "1px solid #21262d", borderRadius: 6, fontSize: 12, color: "#8b949e",
                        lineHeight: 1.8,
                    }}>
                        Tambi&eacute;n puedes configurar estas keys en el archivo <code style={{ color: "#79c0ff" }}>.env</code> en la ra&iacute;z del proyecto:
                        <div style={{ marginTop: 8, fontFamily: "monospace", color: "#79c0ff", fontSize: 11 }}>
                            echo 'ANTHROPIC_API_KEY=sk-...' &gt;&gt; .env<br />
                            echo 'ELEVENLABS_API_KEY=xi-...' &gt;&gt; .env<br />
                            # Reinicia el servidor despu&eacute;s de modificar .env
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

// ─── Perfil ─────────────────────────────────────────────

function ProfileSection() {
    const [profile, setProfile] = useState<UserProfile | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        apiFetch<UserProfile>("/api/auth/me").then(setProfile).catch(() => {}).finally(() => setLoading(false));
    }, []);

    if (loading) return <div style={CARD}><div style={TITLE}>Perfil</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;
    if (!profile) return <div style={CARD}><div style={TITLE}>Perfil</div><div style={{ color: "#f85149" }}>Error al cargar.</div></div>;

    return (
        <div style={CARD}>
            <div style={TITLE}>Perfil</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div>
                    <label style={LBL}>Nombre</label>
                    <div style={{ ...INPUT, opacity: 0.7, cursor: "default" }}>{profile.name || "Sin nombre"}</div>
                </div>
                <div>
                    <label style={LBL}>Email</label>
                    <div style={{ ...INPUT, opacity: 0.7, cursor: "default" }}>{profile.email}</div>
                </div>
            </div>
            <div style={{ marginTop: 12, color: "#484f58", fontSize: 12 }}>
                Para cambiar nombre/email: <code style={{ color: "#8b949e" }}>npx tsx scripts/onboard.ts</code>
            </div>
        </div>
    );
}

// ─── Agente ─────────────────────────────────────────────

const LANGUAGES = [
    { code: "es", label: "Espa\u00f1ol", flag: "\uD83C\uDDEA\uD83C\uDDF8" },
    { code: "en", label: "English", flag: "\uD83C\uDDFA\uD83C\uDDF8" },
    { code: "pt", label: "Portugu\u00eas", flag: "\uD83C\uDDE7\uD83C\uDDF7" },
    { code: "fr", label: "Fran\u00e7ais", flag: "\uD83C\uDDEB\uD83C\uDDF7" },
    { code: "de", label: "Deutsch", flag: "\uD83C\uDDE9\uD83C\uDDEA" },
    { code: "it", label: "Italiano", flag: "\uD83C\uDDEE\uD83C\uDDF9" },
    { code: "zh", label: "\u4E2D\u6587", flag: "\uD83C\uDDE8\uD83C\uDDF3" },
    { code: "ja", label: "\u65E5\u672C\u8A9E", flag: "\uD83C\uDDEF\uD83C\uDDF5" },
];

function AgentSection() {
    const [agentName, setAgentName] = useState("");
    const [tone, setTone] = useState("casual");
    const [language, setLanguage] = useState("es");
    const [customInstructions, setCustomInstructions] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<Feedback>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const p = await apiFetch<PromptPreferences>("/api/preferences/prompt");
            setAgentName(p.agentName || ""); setTone(p.tone || "casual");
            setLanguage(p.language || "es"); setCustomInstructions(p.customInstructions || "");
        } catch { /* ignore */ }
        setLoading(false);
    }, []);
    useEffect(() => { load(); }, [load]);

    const save = useCallback(async () => {
        setSaving(true); setMsg(null);
        try {
            await apiFetch("/api/preferences/prompt", {
                method: "PUT",
                body: { agentName: agentName || undefined, tone, language: language || undefined, customInstructions: customInstructions || undefined },
            });
            setMsg({ type: "success", text: "Preferencias guardadas." });
        } catch { setMsg({ type: "error", text: "Error al guardar." }); }
        setSaving(false);
    }, [agentName, tone, language, customInstructions]);

    if (loading) return <div style={CARD}><div style={TITLE}>Agente</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    return (
        <div style={CARD}>
            <div style={TITLE}>Agente</div>

            {/* Nombre */}
            <div style={{ marginBottom: 16 }}>
                <label style={LBL}>Nombre del agente</label>
                <input value={agentName} onChange={e => setAgentName(e.target.value)} placeholder="Orbis" style={INPUT} />
            </div>

            {/* Idioma — grid visual */}
            <div style={{ marginBottom: 16 }}>
                <label style={LBL}>Idioma de respuesta</label>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                    {LANGUAGES.map(l => (
                        <button key={l.code} onClick={() => setLanguage(l.code)} style={{
                            padding: "8px 4px", background: language === l.code ? "#1f6feb" : "#21262d",
                            color: language === l.code ? "#fff" : "#8b949e",
                            border: language === l.code ? "1px solid #00e5cc" : "1px solid transparent",
                            borderRadius: 6, cursor: "pointer", fontSize: 12, textAlign: "center" as const,
                        }}>
                            <span style={{ fontSize: 16, display: "block" }}>{l.flag}</span>
                            {l.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Tono */}
            <div style={{ marginBottom: 16 }}>
                <label style={LBL}>Tono de comunicaci\u00f3n</label>
                <div style={{ display: "flex", gap: 8 }}>
                    {[
                        { v: "casual", l: "Casual", d: "Amigable y relajado" },
                        { v: "formal", l: "Formal", d: "Profesional y serio" },
                        { v: "technical", l: "T\u00e9cnico", d: "Preciso y detallado" },
                    ].map(t => (
                        <button key={t.v} onClick={() => setTone(t.v)} style={{
                            flex: 1, padding: "10px 8px", background: tone === t.v ? "#1f6feb22" : "#0d1117",
                            color: tone === t.v ? "#00e5cc" : "#8b949e",
                            border: tone === t.v ? "1px solid #00e5cc" : "1px solid #30363d",
                            borderRadius: 8, cursor: "pointer", textAlign: "center" as const,
                        }}>
                            <div style={{ fontSize: 14, fontWeight: 500 }}>{t.l}</div>
                            <div style={{ fontSize: 11, marginTop: 2, opacity: 0.7 }}>{t.d}</div>
                        </button>
                    ))}
                </div>
            </div>

            {/* Instrucciones */}
            <div style={{ marginBottom: 16 }}>
                <label style={LBL}>Instrucciones personalizadas ({customInstructions.length}/500)</label>
                <textarea value={customInstructions} onChange={e => { if (e.target.value.length <= 500) setCustomInstructions(e.target.value); }}
                    placeholder="Ej: Siempre responde en espa\u00f1ol. Usa formato markdown..."
                    rows={3} style={{ ...INPUT, resize: "vertical" as const, fontFamily: "inherit" }} />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <SaveBtn saving={saving} onClick={save} />
                <Msg msg={msg} />
            </div>
        </div>
    );
}

// ─── Voz ────────────────────────────────────────────────

const VOICE_LANGS = [
    { code: "es-ES", label: "Espa\u00f1ol (ES)" }, { code: "es-MX", label: "Espa\u00f1ol (MX)" },
    { code: "en-US", label: "English (US)" }, { code: "en-GB", label: "English (UK)" },
    { code: "pt-BR", label: "Portugu\u00eas" }, { code: "fr-FR", label: "Fran\u00e7ais" },
    { code: "de-DE", label: "Deutsch" }, { code: "it-IT", label: "Italiano" },
    { code: "ja-JP", label: "\u65E5\u672C\u8A9E" }, { code: "zh-CN", label: "\u4E2D\u6587" },
];

function VoiceSection() {
    const [lang, setLang] = useState("es-ES");
    const [rate, setRate] = useState(1.05);
    const [pitch, setPitch] = useState(1.0);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<Feedback>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        apiFetch<VoicePrefs>("/api/preferences/voice")
            .then(p => { setLang(p.language || "es-ES"); setRate(p.ttsRate ?? 1.05); setPitch(p.ttsPitch ?? 1.0); })
            .catch(() => {}).finally(() => setLoading(false));
    }, []);

    const save = useCallback(async () => {
        setSaving(true); setMsg(null);
        try {
            await apiFetch("/api/preferences/voice", { method: "PUT", body: { language: lang, ttsRate: rate, ttsPitch: pitch } });
            setMsg({ type: "success", text: "Configuraci\u00f3n de voz guardada. Recarga para aplicar." });
        } catch { setMsg({ type: "error", text: "Error al guardar." }); }
        setSaving(false);
    }, [lang, rate, pitch]);

    if (loading) return <div style={CARD}><div style={TITLE}>Voz</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    return (
        <div style={CARD}>
            <div style={TITLE}>Voz</div>
            <div style={{ color: "#484f58", fontSize: 12, marginTop: -10, marginBottom: 16 }}>
                Configuraci\u00f3n del reconocimiento de voz y s\u00edntesis de habla (Web Speech API).
            </div>

            <div style={{ marginBottom: 16 }}>
                <label style={LBL}>Idioma de reconocimiento</label>
                <select value={lang} onChange={e => setLang(e.target.value)} style={{ ...INPUT, cursor: "pointer" }}>
                    {VOICE_LANGS.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
                <Slider label="Velocidad de habla" value={rate} min={0.5} max={2.0} step={0.05} unit="x" onChange={setRate} />
                <Slider label="Tono de voz" value={pitch} min={0.5} max={1.5} step={0.1} unit="" onChange={setPitch} />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <SaveBtn saving={saving} onClick={save} />
                <Msg msg={msg} />
            </div>
        </div>
    );
}

// ─── Vision ─────────────────────────────────────────────

function VisionSection() {
    const [interval, setInterval_] = useState(4000);
    const [quality, setQuality] = useState(0.7);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<Feedback>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        apiFetch<VisionPrefs>("/api/preferences/vision")
            .then(p => { setInterval_(p.frameIntervalMs ?? 4000); setQuality(p.jpegQuality ?? 0.7); })
            .catch(() => {}).finally(() => setLoading(false));
    }, []);

    const save = useCallback(async () => {
        setSaving(true); setMsg(null);
        try {
            await apiFetch("/api/preferences/vision", { method: "PUT", body: { frameIntervalMs: interval, jpegQuality: quality } });
            setMsg({ type: "success", text: "Configuraci\u00f3n de visi\u00f3n guardada." });
        } catch { setMsg({ type: "error", text: "Error al guardar." }); }
        setSaving(false);
    }, [interval, quality]);

    if (loading) return <div style={CARD}><div style={TITLE}>C\u00e1mara / Visi\u00f3n</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    return (
        <div style={CARD}>
            <div style={TITLE}>C\u00e1mara / Visi\u00f3n</div>
            <div style={{ color: "#484f58", fontSize: 12, marginTop: -10, marginBottom: 16 }}>
                Controla la frecuencia y calidad de las capturas de c\u00e1mara enviadas al agente.
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
                <Slider label="Intervalo de captura" value={interval / 1000} min={1} max={10} step={0.5} unit="s"
                    onChange={v => setInterval_(v * 1000)} />
                <Slider label="Calidad JPEG" value={Math.round(quality * 100)} min={30} max={100} step={5} unit="%"
                    onChange={v => setQuality(v / 100)} />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <SaveBtn saving={saving} onClick={save} />
                <Msg msg={msg} />
            </div>
        </div>
    );
}

// ─── Cognicion ──────────────────────────────────────────

const COG_MODULES: { key: keyof CognitionPrefs; label: string; desc: string }[] = [
    { key: "enableThinking", label: "Razonamiento", desc: "Cadena de pensamiento antes de responder" },
    { key: "enableReflection", label: "Reflexi\u00f3n", desc: "Aprende de conversaciones pasadas" },
    { key: "enableEvaluation", label: "Autoevaluaci\u00f3n", desc: "Se eval\u00faa despu\u00e9s de usar herramientas" },
    { key: "enableKnowledgeGraph", label: "Grafo de conocimiento", desc: "Construye relaciones entre entidades" },
    { key: "enablePlanning", label: "Planificaci\u00f3n", desc: "Descompone tareas complejas autom\u00e1ticamente" },
    { key: "enableMetaCognition", label: "Metacognici\u00f3n", desc: "Se auto-mejora analizando su rendimiento" },
    { key: "enableProactive", label: "Proactividad", desc: "Detecta patrones y sugiere oportunidades" },
];

function CognitionSection() {
    const [prefs, setPrefs] = useState<CognitionPrefs>({});
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<Feedback>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        apiFetch<CognitionPrefs>("/api/preferences/cognition").then(setPrefs).catch(() => {}).finally(() => setLoading(false));
    }, []);

    const toggle = (key: keyof CognitionPrefs) => {
        setPrefs(p => ({ ...p, [key]: !p[key] }));
    };

    const save = useCallback(async () => {
        setSaving(true); setMsg(null);
        try {
            await apiFetch("/api/preferences/cognition", { method: "PUT", body: prefs });
            setMsg({ type: "success", text: "M\u00f3dulos cognitivos actualizados." });
        } catch (err) {
            const detail = err instanceof Error ? err.message : "Error desconocido";
            setMsg({ type: "error", text: `Error al guardar: ${detail}` });
        }
        setSaving(false);
    }, [prefs]);

    if (loading) return <div style={CARD}><div style={TITLE}>Cognici\u00f3n</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    return (
        <div style={CARD}>
            <div style={TITLE}>Cognici\u00f3n</div>
            <div style={{ color: "#484f58", fontSize: 12, marginTop: -10, marginBottom: 16 }}>
                Activa o desactiva las capas cognitivas del agente para ajustar su inteligencia.
            </div>

            <div style={{ display: "flex", flexDirection: "column" as const, gap: 8, marginBottom: 16 }}>
                {COG_MODULES.map(m => (
                    <Toggle key={m.key} label={m.label} desc={m.desc}
                        value={!!prefs[m.key]} onChange={() => toggle(m.key)} />
                ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <SaveBtn saving={saving} onClick={save} />
                <Msg msg={msg} />
            </div>
        </div>
    );
}

// ─── Email / SMTP ───────────────────────────────────────

function EmailSection() {
    const [providers, setProviders] = useState<EmailProvider[]>([]);
    const [isConfigured, setIsConfigured] = useState(false);
    const [currentProvider, setCurrentProvider] = useState("");
    const [provider, setProvider] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [smtpHost, setSmtpHost] = useState("");
    const [smtpPort, setSmtpPort] = useState("");
    const [fromName, setFromName] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [verifying, setVerifying] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [msg, setMsg] = useState<Feedback>(null);

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const [pl, cfg] = await Promise.all([
                apiFetch<EmailProvider[]>("/api/email/providers"),
                apiFetch<EmailConfig>("/api/email/config"),
            ]);
            setProviders(pl);
            if (cfg && cfg.configured !== false && cfg.provider) {
                setIsConfigured(true); setCurrentProvider(cfg.provider);
                setProvider(cfg.provider); setEmail(cfg.email || ""); setFromName(cfg.fromName || "");
            }
        } catch { /* ignore */ }
        setLoading(false);
    }, []);
    useEffect(() => { loadData(); }, [loadData]);

    const pInfo = providers.find(p => p.name === provider);
    const canSave = provider && email && password;

    const handleSave = useCallback(async () => {
        setSaving(true); setMsg(null);
        try {
            const body: Record<string, unknown> = { provider, email, password };
            if (fromName) body.fromName = fromName;
            if (provider === "custom") { body.smtpHost = smtpHost; body.smtpPort = smtpPort ? parseInt(smtpPort, 10) : undefined; }
            await apiFetch("/api/email/config", { method: "POST", body });
            setMsg({ type: "success", text: "Email guardado." }); setIsConfigured(true); setCurrentProvider(provider); setPassword("");
        } catch { setMsg({ type: "error", text: "Error al guardar." }); }
        setSaving(false);
    }, [provider, email, password, smtpHost, smtpPort, fromName]);

    const handleVerify = useCallback(async () => {
        setVerifying(true); setMsg(null);
        try {
            const r = await apiFetch<{ success: boolean; message: string }>("/api/email/config/verify", { method: "POST" });
            setMsg({ type: r.success ? "success" : "error", text: r.success ? "Conexi\u00f3n SMTP verificada." : (r.message || "Error.") });
        } catch { setMsg({ type: "error", text: "Error de verificaci\u00f3n." }); }
        setVerifying(false);
    }, []);

    const handleDelete = useCallback(async () => {
        if (!window.confirm("\u00bfEliminar configuraci\u00f3n de email?")) return;
        setDeleting(true); setMsg(null);
        try {
            await apiFetch("/api/email/config", { method: "DELETE" });
            setIsConfigured(false); setCurrentProvider(""); setProvider(""); setEmail("");
            setPassword(""); setSmtpHost(""); setSmtpPort(""); setFromName("");
            setMsg({ type: "success", text: "Eliminado." });
        } catch { setMsg({ type: "error", text: "Error al eliminar." }); }
        setDeleting(false);
    }, []);

    if (loading) return <div style={CARD}><div style={TITLE}>Email / SMTP</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    return (
        <div style={CARD}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <div style={TITLE}>Email / SMTP</div>
                {isConfigured && (
                    <span style={{ padding: "2px 10px", borderRadius: 12, fontSize: 11, background: "#23863633", color: "#3fb950" }}>
                        Configurado ({currentProvider})
                    </span>
                )}
            </div>

            <div style={{ marginBottom: 16 }}>
                <label style={LBL}>Proveedor</label>
                <select value={provider} onChange={e => setProvider(e.target.value)} style={{ ...INPUT, cursor: "pointer" }}>
                    <option value="">Seleccionar...</option>
                    {providers.map(p => <option key={p.name} value={p.name}>{p.displayName}</option>)}
                </select>
                {pInfo?.note && <div style={{ marginTop: 6, color: "#d29922", fontSize: 12 }}>{pInfo.note}</div>}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
                <div>
                    <label style={LBL}>Email</label>
                    <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="tu@email.com" style={INPUT} />
                </div>
                <div>
                    <label style={LBL}>Contrase\u00f1a / App Password</label>
                    <input type="password" value={password} onChange={e => setPassword(e.target.value)}
                        placeholder={isConfigured ? "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022" : "Contrase\u00f1a"} style={INPUT} />
                </div>
            </div>

            {provider === "custom" && (
                <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16, marginBottom: 16 }}>
                    <div><label style={LBL}>SMTP Host</label><input value={smtpHost} onChange={e => setSmtpHost(e.target.value)} placeholder="smtp.tuservidor.com" style={INPUT} /></div>
                    <div><label style={LBL}>Puerto</label><input type="number" value={smtpPort} onChange={e => setSmtpPort(e.target.value)} placeholder="587" style={INPUT} /></div>
                </div>
            )}

            <div style={{ marginBottom: 16 }}>
                <label style={LBL}>Nombre remitente</label>
                <input value={fromName} onChange={e => setFromName(e.target.value)} placeholder="Mi Empresa" style={{ ...INPUT, maxWidth: 300 }} />
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" as const }}>
                <SaveBtn saving={saving} onClick={handleSave} disabled={!canSave} />
                {isConfigured && (
                    <>
                        <button onClick={handleVerify} disabled={verifying} style={{
                            padding: "8px 20px", background: "#1f6feb", color: "#fff", border: "none",
                            borderRadius: 6, cursor: verifying ? "default" : "pointer", fontSize: 14, opacity: verifying ? 0.7 : 1,
                        }}>{verifying ? "Verificando..." : "Verificar"}</button>
                        <button onClick={handleDelete} disabled={deleting} style={{
                            padding: "8px 20px", background: "transparent", color: "#f85149",
                            border: "1px solid #f8514933", borderRadius: 6, cursor: deleting ? "default" : "pointer", fontSize: 14,
                        }}>{deleting ? "..." : "Eliminar"}</button>
                    </>
                )}
                <Msg msg={msg} />
            </div>
        </div>
    );
}

// ─── Herramientas ───────────────────────────────────────

const CATEGORY_COLORS: Record<string, string> = {
    browser: "#f0883e", search: "#00e5cc", email: "#d2a8ff", automation: "#3fb950",
    reporting: "#f778ba", files: "#79c0ff", canvas: "#d29922", utility: "#8b949e",
    scraping: "#f85149", crm: "#a371f7",
};

function ToolsSection() {
    const [tools, setTools] = useState<ToolDef[]>([]);
    const [loading, setLoading] = useState(true);
    const [expanded, setExpanded] = useState(false);

    useEffect(() => {
        apiFetch<ToolDef[]>("/api/tools").then(setTools).catch(() => {}).finally(() => setLoading(false));
    }, []);

    if (loading) return <div style={CARD}><div style={TITLE}>Herramientas</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    const categories = [...new Set(tools.map(t => t.category))].sort();
    const shown = expanded ? tools : tools.slice(0, 8);

    return (
        <div style={CARD}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <div style={TITLE}>Herramientas ({tools.length})</div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" as const }}>
                    {categories.map(c => (
                        <span key={c} style={{
                            padding: "1px 8px", borderRadius: 10, fontSize: 10,
                            background: (CATEGORY_COLORS[c] || "#484f58") + "22",
                            color: CATEGORY_COLORS[c] || "#484f58",
                        }}>{c}</span>
                    ))}
                </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {shown.map(t => (
                    <div key={t.name} style={{
                        padding: "8px 12px", background: "#0d1117", border: "1px solid #21262d",
                        borderRadius: 6, display: "flex", justifyContent: "space-between", alignItems: "center",
                    }}>
                        <div>
                            <div style={{ color: "#e6edf3", fontSize: 13 }}>{t.name}</div>
                            <div style={{ color: "#484f58", fontSize: 11, marginTop: 1 }}>{t.description.slice(0, 60)}{t.description.length > 60 ? "..." : ""}</div>
                        </div>
                        <span style={{
                            padding: "1px 6px", borderRadius: 4, fontSize: 10, flexShrink: 0, marginLeft: 8,
                            background: t.riskLevel === "low" ? "#23863622" : t.riskLevel === "medium" ? "#d2992222" : "#f8514922",
                            color: t.riskLevel === "low" ? "#3fb950" : t.riskLevel === "medium" ? "#d29922" : "#f85149",
                        }}>{t.riskLevel}</span>
                    </div>
                ))}
            </div>

            {tools.length > 8 && (
                <button onClick={() => setExpanded(!expanded)} style={{
                    marginTop: 12, padding: "6px 16px", background: "transparent", color: "#00e5cc",
                    border: "1px solid #30363d", borderRadius: 6, cursor: "pointer", fontSize: 12, width: "100%",
                }}>
                    {expanded ? "Mostrar menos" : `Ver todas (${tools.length})`}
                </button>
            )}
        </div>
    );
}

// ─── MCP Servers ────────────────────────────────────────

interface MCPServer {
    id: string; name: string; transport: "stdio" | "http";
    command?: string; args?: string[]; url?: string;
    enabled: boolean; connected: boolean;
    tool_count: number; last_error?: string;
    last_connected_at?: string; created_at: string;
}

interface MCPTool { name: string; description: string; }

function MCPSection() {
    const [servers, setServers] = useState<MCPServer[]>([]);
    const [loading, setLoading] = useState(true);
    const [showAdd, setShowAdd] = useState(false);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [serverTools, setServerTools] = useState<Record<string, MCPTool[]>>({});
    const [msg, setMsg] = useState<Feedback>(null);

    // Add form state
    const [newName, setNewName] = useState("");
    const [newTransport, setNewTransport] = useState<"stdio" | "http">("stdio");
    const [newCommand, setNewCommand] = useState("");
    const [newArgs, setNewArgs] = useState("");
    const [newUrl, setNewUrl] = useState("");
    const [adding, setAdding] = useState(false);

    const loadServers = useCallback(async () => {
        try {
            const data = await apiFetch<MCPServer[]>("/api/mcp/servers");
            setServers(data);
        } catch { /* ignore */ }
        setLoading(false);
    }, []);

    useEffect(() => { loadServers(); }, [loadServers]);

    const addServer = async () => {
        if (!newName.trim()) return;
        setAdding(true); setMsg(null);
        try {
            const body: Record<string, unknown> = { name: newName.trim(), transport: newTransport };
            if (newTransport === "stdio") {
                body.command = newCommand;
                body.args = newArgs ? newArgs.split(" ").filter(Boolean) : [];
            } else {
                body.url = newUrl;
            }
            const result = await apiFetch<MCPServer & { connectError?: string; tools?: MCPTool[] }>("/api/mcp/servers", { method: "POST", body });
            if (result.connectError) {
                setMsg({ type: "error", text: `Servidor creado pero no se pudo conectar: ${result.connectError}` });
            } else {
                setMsg({ type: "success", text: `Servidor "${newName}" conectado. ${(result as any).tools?.length || 0} herramientas descubiertas.` });
            }
            setShowAdd(false); setNewName(""); setNewCommand(""); setNewArgs(""); setNewUrl("");
            loadServers();
        } catch (err) {
            setMsg({ type: "error", text: err instanceof Error ? err.message : "Error al crear servidor" });
        }
        setAdding(false);
    };

    const connectServer = async (id: string) => {
        setMsg(null);
        try {
            const result = await apiFetch<{ connected: boolean; toolCount: number; tools: MCPTool[] }>(`/api/mcp/servers/${id}/connect`, { method: "POST" });
            setMsg({ type: "success", text: `Conectado. ${result.toolCount} herramientas descubiertas.` });
            setServerTools(prev => ({ ...prev, [id]: result.tools }));
            loadServers();
        } catch (err) {
            setMsg({ type: "error", text: err instanceof Error ? err.message : "Error de conexion" });
        }
    };

    const disconnectServer = async (id: string) => {
        setMsg(null);
        try {
            await apiFetch(`/api/mcp/servers/${id}/disconnect`, { method: "POST" });
            setMsg({ type: "success", text: "Servidor desconectado." });
            loadServers();
        } catch (err) {
            setMsg({ type: "error", text: err instanceof Error ? err.message : "Error" });
        }
    };

    const deleteServer = async (id: string) => {
        if (!window.confirm("Eliminar este servidor MCP?")) return;
        setMsg(null);
        try {
            await apiFetch(`/api/mcp/servers/${id}`, { method: "DELETE" });
            setMsg({ type: "success", text: "Servidor eliminado." });
            loadServers();
        } catch (err) {
            setMsg({ type: "error", text: err instanceof Error ? err.message : "Error" });
        }
    };

    const loadTools = async (id: string) => {
        if (serverTools[id]) return;
        try {
            const tools = await apiFetch<MCPTool[]>("/api/mcp/tools");
            setServerTools(prev => ({ ...prev, [id]: tools }));
        } catch { /* ignore */ }
    };

    if (loading) return <div style={CARD}><div style={TITLE}>MCP Servers</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    return (
        <div style={CARD}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <div>
                    <div style={TITLE}>MCP Servers</div>
                    <div style={{ color: "#484f58", fontSize: 12, marginTop: -10 }}>
                        Conecta servidores MCP externos para agregar herramientas al agente (AutoCAD, redes sociales, APIs, etc.)
                    </div>
                </div>
                <button
                    onClick={() => setShowAdd(!showAdd)}
                    style={{
                        padding: "6px 14px", background: showAdd ? "#21262d" : "#238636", color: "#fff",
                        border: "none", borderRadius: 6, cursor: "pointer", fontSize: 13, flexShrink: 0,
                    }}
                >
                    {showAdd ? "Cancelar" : "+ Agregar"}
                </button>
            </div>

            {msg && (
                <div style={{
                    padding: "8px 12px", borderRadius: 6, marginBottom: 12, fontSize: 13,
                    background: msg.type === "success" ? "#23863620" : "#f8514920",
                    color: msg.type === "success" ? "#3fb950" : "#f85149",
                }}>
                    {msg.text}
                </div>
            )}

            {/* Add Server Form */}
            {showAdd && (
                <div style={{
                    background: "#0d1117", border: "1px solid #30363d", borderRadius: 8,
                    padding: 16, marginBottom: 16,
                }}>
                    <div style={{ marginBottom: 12 }}>
                        <label style={LBL}>Nombre del servidor</label>
                        <input value={newName} onChange={e => setNewName(e.target.value)}
                            placeholder="ej: filesystem, autocad, twitter" style={INPUT} />
                    </div>

                    <div style={{ marginBottom: 12 }}>
                        <label style={LBL}>Transporte</label>
                        <div style={{ display: "flex", gap: 8 }}>
                            {(["stdio", "http"] as const).map(t => (
                                <button key={t} onClick={() => setNewTransport(t)} style={{
                                    flex: 1, padding: "8px", textAlign: "center" as const,
                                    background: newTransport === t ? "#1f6feb22" : "#161b22",
                                    color: newTransport === t ? "#00e5cc" : "#8b949e",
                                    border: newTransport === t ? "1px solid #00e5cc" : "1px solid #30363d",
                                    borderRadius: 6, cursor: "pointer", fontSize: 13,
                                }}>
                                    {t === "stdio" ? "Stdio (proceso local)" : "HTTP (servidor remoto)"}
                                </button>
                            ))}
                        </div>
                    </div>

                    {newTransport === "stdio" ? (
                        <>
                            <div style={{ marginBottom: 12 }}>
                                <label style={LBL}>Comando</label>
                                <input value={newCommand} onChange={e => setNewCommand(e.target.value)}
                                    placeholder="ej: npx, node, python" style={{ ...INPUT, fontFamily: "monospace" }} />
                            </div>
                            <div style={{ marginBottom: 12 }}>
                                <label style={LBL}>Argumentos (separados por espacio)</label>
                                <input value={newArgs} onChange={e => setNewArgs(e.target.value)}
                                    placeholder="ej: -y @modelcontextprotocol/server-filesystem /path/to/dir"
                                    style={{ ...INPUT, fontFamily: "monospace" }} />
                            </div>
                        </>
                    ) : (
                        <div style={{ marginBottom: 12 }}>
                            <label style={LBL}>URL del servidor</label>
                            <input value={newUrl} onChange={e => setNewUrl(e.target.value)}
                                placeholder="http://localhost:8080/mcp" style={{ ...INPUT, fontFamily: "monospace" }} />
                        </div>
                    )}

                    <button onClick={addServer} disabled={adding || !newName.trim() || (newTransport === "stdio" ? !newCommand : !newUrl)}
                        style={{
                            padding: "8px 20px", fontSize: 14,
                            background: adding ? "#21262d" : "#238636", color: "#fff",
                            border: "none", borderRadius: 6,
                            cursor: adding ? "default" : "pointer",
                        }}
                    >
                        {adding ? "Conectando..." : "Conectar servidor"}
                    </button>
                </div>
            )}

            {/* Server List */}
            {servers.length === 0 && !showAdd && (
                <div style={{
                    padding: "24px", textAlign: "center" as const, color: "#484f58", fontSize: 13,
                    background: "#0d1117", borderRadius: 8, border: "1px solid #21262d",
                }}>
                    No hay servidores MCP configurados. Haz clic en "+ Agregar" para conectar uno.
                </div>
            )}

            <div style={{ display: "flex", flexDirection: "column" as const, gap: 8 }}>
                {servers.map(srv => {
                    const isExpanded = expandedId === srv.id;
                    const tools = serverTools[srv.id] || [];

                    return (
                        <div key={srv.id} style={{
                            background: "#0d1117", border: "1px solid #21262d", borderRadius: 8,
                            overflow: "hidden",
                        }}>
                            {/* Header */}
                            <div
                                onClick={() => { setExpandedId(isExpanded ? null : srv.id); if (!isExpanded) loadTools(srv.id); }}
                                style={{
                                    display: "flex", justifyContent: "space-between", alignItems: "center",
                                    padding: "12px 16px", cursor: "pointer",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                    <div style={{
                                        width: 8, height: 8, borderRadius: "50%",
                                        background: srv.connected ? "#3fb950" : "#484f58",
                                    }} />
                                    <div>
                                        <div style={{ color: "#e6edf3", fontSize: 14, fontWeight: 500 }}>{srv.name}</div>
                                        <div style={{ color: "#484f58", fontSize: 11 }}>
                                            {srv.transport} | {srv.tool_count} herramientas
                                            {srv.last_error && <span style={{ color: "#f85149", marginLeft: 8 }}>Error: {srv.last_error.substring(0, 50)}</span>}
                                        </div>
                                    </div>
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span style={{
                                        padding: "2px 8px", borderRadius: 10, fontSize: 10,
                                        background: srv.connected ? "#23863622" : "#f8514915",
                                        color: srv.connected ? "#3fb950" : "#8b949e",
                                    }}>
                                        {srv.connected ? "Conectado" : "Desconectado"}
                                    </span>
                                    <span style={{ color: "#484f58", fontSize: 10, transform: isExpanded ? "rotate(180deg)" : "rotate(0)", transition: "transform 0.2s" }}>
                                        {"\u25BC"}
                                    </span>
                                </div>
                            </div>

                            {/* Expanded */}
                            {isExpanded && (
                                <div style={{ borderTop: "1px solid #21262d", padding: "12px 16px" }}>
                                    {/* Server details */}
                                    <div style={{ marginBottom: 12, fontSize: 12, color: "#8b949e" }}>
                                        {srv.transport === "stdio" && srv.command && (
                                            <div><span style={{ color: "#484f58" }}>Comando:</span> <code style={{ color: "#79c0ff" }}>{srv.command} {(srv.args || []).join(" ")}</code></div>
                                        )}
                                        {srv.transport === "http" && srv.url && (
                                            <div><span style={{ color: "#484f58" }}>URL:</span> <code style={{ color: "#79c0ff" }}>{srv.url}</code></div>
                                        )}
                                        {srv.last_connected_at && (
                                            <div style={{ marginTop: 4 }}><span style={{ color: "#484f58" }}>Ultima conexion:</span> {new Date(srv.last_connected_at).toLocaleString()}</div>
                                        )}
                                    </div>

                                    {/* Tools list */}
                                    {tools.length > 0 && (
                                        <div style={{ marginBottom: 12 }}>
                                            <div style={{ ...LBL, marginBottom: 6 }}>Herramientas descubiertas ({tools.length})</div>
                                            <div style={{ display: "flex", flexWrap: "wrap" as const, gap: 4 }}>
                                                {tools.map(t => (
                                                    <span key={t.name} title={t.description} style={{
                                                        padding: "2px 8px", borderRadius: 4, fontSize: 11,
                                                        background: "#1f6feb15", color: "#79c0ff",
                                                        border: "1px solid #1f6feb30",
                                                    }}>
                                                        {t.name}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {/* Actions */}
                                    <div style={{ display: "flex", gap: 8 }}>
                                        {srv.connected ? (
                                            <button onClick={() => disconnectServer(srv.id)} style={{
                                                padding: "6px 14px", fontSize: 12, background: "transparent",
                                                color: "#d29922", border: "1px solid #d2992240", borderRadius: 6, cursor: "pointer",
                                            }}>Desconectar</button>
                                        ) : (
                                            <button onClick={() => connectServer(srv.id)} style={{
                                                padding: "6px 14px", fontSize: 12, background: "#238636",
                                                color: "#fff", border: "none", borderRadius: 6, cursor: "pointer",
                                            }}>Conectar</button>
                                        )}
                                        <button onClick={() => deleteServer(srv.id)} style={{
                                            padding: "6px 14px", fontSize: 12, background: "transparent",
                                            color: "#f85149", border: "1px solid #f8514930", borderRadius: 6, cursor: "pointer",
                                        }}>Eliminar</button>
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

// ─── Integraciones ──────────────────────────────────────

interface IntegrationEnvVar { key: string; set: boolean; required: boolean; }
interface Integration {
    id: string; name: string; package: string; startCmd: string;
    configured: boolean; envVars: IntegrationEnvVar[];
    setupSteps: string[]; features: string[];
}

const INTEGRATION_ICONS: Record<string, string> = {
    whatsapp: "\uD83D\uDCAC", discord: "\uD83C\uDFAE", slack: "\uD83D\uDCE2", telegram: "\u2708\uFE0F",
};

// ─── Token fields per integration ───────────────────────

interface TokenField { key: string; label: string; required: boolean; placeholder: string; }

const INTEGRATION_TOKEN_FIELDS: Record<string, TokenField[]> = {
    whatsapp: [],
    discord: [
        { key: "DISCORD_BOT_TOKEN", label: "Bot Token", required: true, placeholder: "MTIzNDU2Nzg5MDEyMzQ1Njc4OQ..." },
        { key: "DISCORD_CLIENT_ID", label: "Client ID (opcional)", required: false, placeholder: "123456789012345678" },
    ],
    slack: [
        { key: "SLACK_BOT_TOKEN", label: "Bot User OAuth Token", required: true, placeholder: "xoxb-1234567890-..." },
        { key: "SLACK_APP_TOKEN", label: "App-Level Token", required: false, placeholder: "xapp-1-A1234567890-..." },
        { key: "SLACK_SIGNING_SECRET", label: "Signing Secret (opcional)", required: false, placeholder: "a1b2c3d4e5f6..." },
    ],
    telegram: [
        { key: "TELEGRAM_BOT_TOKEN", label: "Bot Token", required: true, placeholder: "7123456789:AAH..." },
    ],
};

// ─── Rich setup guides per integration ──────────────────

interface GuideStep { title: string; detail: string; link?: string; linkLabel?: string; }

const INTEGRATION_GUIDES: Record<string, { description: string; steps: GuideStep[]; noTokenNeeded?: boolean }> = {
    whatsapp: {
        description: "WhatsApp usa el protocolo Web multi-dispositivo via Baileys. No necesitas API key ni cuenta de negocio.",
        noTokenNeeded: true,
        steps: [
            { title: "Inicia el bot", detail: "Ejecuta el comando de inicio en tu terminal. Al arrancar, se mostrara un codigo QR en la consola." },
            { title: "Escanea el QR", detail: "Abre WhatsApp en tu telefono > Menu (tres puntos) > Dispositivos vinculados > Vincular dispositivo. Escanea el QR." },
            { title: "Listo", detail: "La sesion se guarda automaticamente en ./whatsapp-auth/. No necesitas escanear de nuevo a menos que cierres sesion manualmente." },
        ],
    },
    discord: {
        description: "Necesitas crear una aplicacion de bot en el portal de desarrolladores de Discord y obtener un token.",
        steps: [
            { title: "Crea la aplicacion", detail: "Ve al portal de desarrolladores, haz clic en 'New Application', dale un nombre (ej: 'Orbis Agent').", link: "https://discord.com/developers/applications", linkLabel: "Portal de Desarrolladores de Discord" },
            { title: "Obtener el Bot Token", detail: "En tu aplicacion, ve a la seccion 'Bot' en el menu izquierdo. Haz clic en 'Reset Token' y copia el token generado." },
            { title: "Activar Message Content Intent", detail: "En la misma seccion 'Bot', baja a 'Privileged Gateway Intents' y activa 'Message Content Intent'. Esto permite que el bot lea mensajes." },
            { title: "Invitar el bot a tu servidor", detail: "Ve a 'OAuth2' > 'URL Generator'. Selecciona scopes: 'bot' y 'applications.commands'. En permisos de bot, marca 'Send Messages' y 'Read Message History'. Copia la URL y abrela en tu navegador para invitar el bot.", link: "https://discord.com/developers/applications", linkLabel: "OAuth2 URL Generator" },
            { title: "Pega el token abajo", detail: "Copia el Bot Token del paso 2 y pegalo en el campo de abajo. Luego ejecuta el comando de inicio." },
        ],
    },
    slack: {
        description: "Necesitas crear una app de Slack, activar Socket Mode y obtener los tokens de autenticacion.",
        steps: [
            { title: "Crea la app", detail: "Ve al portal de Slack Apps, haz clic en 'Create New App' > 'From scratch'. Dale nombre (ej: 'Orbis') y selecciona tu workspace.", link: "https://api.slack.com/apps", linkLabel: "Slack Apps Portal" },
            { title: "Activa Socket Mode", detail: "En el menu izquierdo, ve a 'Socket Mode' y activalo. Genera un 'App-Level Token' con scope 'connections:write'. Copia este token." },
            { title: "Configura permisos", detail: "Ve a 'OAuth & Permissions'. En 'Bot Token Scopes', agrega: chat:write, app_mentions:read, im:history, im:read, im:write. Luego haz clic en 'Install to Workspace'." },
            { title: "Copia el Bot Token", detail: "Despues de instalar, copia el 'Bot User OAuth Token' que empieza con xoxb-..." },
            { title: "Suscribete a eventos", detail: "Ve a 'Event Subscriptions' > activar. En 'Subscribe to bot events', agrega: message.im y app_mention." },
            { title: "Pega los tokens abajo", detail: "Copia ambos tokens (Bot Token y App Token) y pegalos en los campos de abajo. Luego ejecuta el comando de inicio." },
        ],
    },
    telegram: {
        description: "Telegram usa BotFather para crear bots. Es el proceso mas rapido de todos los canales.",
        steps: [
            { title: "Habla con BotFather", detail: "Abre Telegram y busca '@BotFather'. Inicia una conversacion y envia /newbot.", link: "https://t.me/BotFather", linkLabel: "Abrir BotFather en Telegram" },
            { title: "Crea tu bot", detail: "BotFather te pedira un nombre para el bot (ej: 'Orbis Agent') y un username (debe terminar en 'bot', ej: 'orbis_agent_bot')." },
            { title: "Copia el token", detail: "BotFather te dara un token como: 7123456789:AAH... Copialo y pegalo en el campo de abajo." },
        ],
    },
};

const FALLBACK_INTEGRATIONS: Integration[] = [
    { id: "whatsapp", name: "WhatsApp", package: "@orbis/whatsapp", startCmd: "npm run whatsapp",
      configured: false, envVars: [{ key: "WHATSAPP_AUTH_DIR", set: false, required: false }],
      setupSteps: ["Ejecuta: npm run whatsapp", "Escanea el codigo QR con WhatsApp"], features: ["Mensajes de texto", "Mensajes de voz"] },
    { id: "discord", name: "Discord", package: "@orbis/discord", startCmd: "npm run discord",
      configured: false, envVars: [{ key: "DISCORD_BOT_TOKEN", set: false, required: true }],
      setupSteps: ["Crea una app en discord.com/developers", "Pega el token abajo y ejecuta npm run discord"], features: ["DMs y menciones", "Slash commands"] },
    { id: "slack", name: "Slack", package: "@orbis/slack", startCmd: "npm run slack",
      configured: false, envVars: [{ key: "SLACK_BOT_TOKEN", set: false, required: true }],
      setupSteps: ["Crea una app en api.slack.com/apps", "Pega los tokens abajo y ejecuta npm run slack"], features: ["DMs y @menciones", "Socket Mode"] },
    { id: "telegram", name: "Telegram", package: "@orbis/voice", startCmd: "npm run voice",
      configured: false, envVars: [{ key: "TELEGRAM_BOT_TOKEN", set: false, required: true }],
      setupSteps: ["Habla con @BotFather en Telegram", "Pega el token abajo y ejecuta npm run voice"], features: ["Mensajes de texto", "Mensajes de voz"] },
];

function IntegrationsSection() {
    const [integrations, setIntegrations] = useState<Integration[]>([]);
    const [loading, setLoading] = useState(true);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [tokenValues, setTokenValues] = useState<Record<string, Record<string, string>>>({});
    const [savedTokens, setSavedTokens] = useState<Record<string, Record<string, string>>>({});
    const [savingId, setSavingId] = useState<string | null>(null);
    const [tokenMsg, setTokenMsg] = useState<Record<string, Feedback>>({});

    useEffect(() => {
        Promise.all([
            apiFetch<Integration[]>("/api/integrations/status").catch((err) => {
                setFetchError(err instanceof Error ? err.message : "No se pudo conectar al servidor");
                return FALLBACK_INTEGRATIONS;
            }),
            apiFetch<Record<string, Record<string, string>>>("/api/integrations/config").catch(() => ({})),
        ]).then(([intgs, tokens]) => {
            setIntegrations(intgs);
            setSavedTokens(tokens);
        }).finally(() => setLoading(false));
    }, []);

    const copyCmd = (cmd: string, id: string) => {
        navigator.clipboard.writeText(cmd).then(() => {
            setCopied(id);
            setTimeout(() => setCopied(null), 2000);
        });
    };

    const setTokenField = (intgId: string, key: string, value: string) => {
        setTokenValues(prev => ({
            ...prev,
            [intgId]: { ...prev[intgId], [key]: value },
        }));
    };

    const saveTokens = async (intgId: string) => {
        setSavingId(intgId);
        setTokenMsg(prev => ({ ...prev, [intgId]: null }));
        try {
            const values = tokenValues[intgId] || {};
            await apiFetch(`/api/integrations/config/${intgId}`, { method: "PUT", body: values });
            // Refresh status
            const updated = await apiFetch<Integration[]>("/api/integrations/status").catch(() => integrations);
            setIntegrations(updated);
            const tokens = await apiFetch<Record<string, Record<string, string>>>("/api/integrations/config").catch(() => savedTokens);
            setSavedTokens(tokens);
            setTokenValues(prev => ({ ...prev, [intgId]: {} }));
            setTokenMsg(prev => ({ ...prev, [intgId]: { type: "success", text: "Tokens guardados." } }));
        } catch {
            setTokenMsg(prev => ({ ...prev, [intgId]: { type: "error", text: "Error al guardar." } }));
        }
        setSavingId(null);
    };

    if (loading) return <div style={CARD}><div style={TITLE}>Integraciones</div><div style={{ color: "#8b949e" }}>Cargando...</div></div>;

    const configuredCount = integrations.filter(i => i.configured).length;

    return (
        <div style={CARD}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <div style={TITLE}>Integraciones ({configuredCount}/{integrations.length})</div>
            </div>
            {fetchError && (
                <div style={{ background: "#f8514920", border: "1px solid #f8514940", borderRadius: 6, padding: "8px 12px", marginBottom: 12, fontSize: 12, color: "#f85149" }}>
                    No se pudo obtener el estado en tiempo real: {fetchError}. Mostrando datos por defecto.
                </div>
            )}
            <div style={{ color: "#484f58", fontSize: 12, marginTop: -10, marginBottom: 16 }}>
                Conecta tu agente a WhatsApp, Discord, Slack y Telegram. Configura los tokens aqui y luego ejecuta el comando de inicio.
            </div>

            <div style={{ display: "flex", flexDirection: "column" as const, gap: 10 }}>
                {integrations.map(intg => {
                    const isExpanded = expandedId === intg.id;
                    const icon = INTEGRATION_ICONS[intg.id] || "\u26A1";
                    const guide = INTEGRATION_GUIDES[intg.id];
                    const tokenFields = INTEGRATION_TOKEN_FIELDS[intg.id] || [];
                    const currentTokens = tokenValues[intg.id] || {};
                    const saved = savedTokens[intg.id] || {};
                    const msg = tokenMsg[intg.id];
                    const isSaving = savingId === intg.id;

                    return (
                        <div key={intg.id} style={{
                            background: "#0d1117", border: "1px solid #21262d", borderRadius: 8,
                            overflow: "hidden", transition: "border-color 0.15s",
                            borderColor: isExpanded ? "#30363d" : "#21262d",
                        }}>
                            {/* Header row */}
                            <div
                                onClick={() => setExpandedId(isExpanded ? null : intg.id)}
                                style={{
                                    display: "flex", justifyContent: "space-between", alignItems: "center",
                                    padding: "14px 16px", cursor: "pointer",
                                }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                                    <span style={{ fontSize: 20 }}>{icon}</span>
                                    <div>
                                        <div style={{ color: "#e6edf3", fontSize: 14, fontWeight: 500 }}>{intg.name}</div>
                                        <div style={{ color: "#484f58", fontSize: 11, fontFamily: "monospace" }}>{intg.package}</div>
                                    </div>
                                </div>
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span style={{
                                        padding: "2px 10px", borderRadius: 12, fontSize: 11,
                                        background: intg.configured ? "#23863633" : "#f8514922",
                                        color: intg.configured ? "#3fb950" : "#f85149",
                                    }}>
                                        {intg.configured ? "Configurado" : "No configurado"}
                                    </span>
                                    <span style={{ color: "#484f58", fontSize: 12, transition: "transform 0.2s", transform: isExpanded ? "rotate(180deg)" : "rotate(0)" }}>
                                        \u25BC
                                    </span>
                                </div>
                            </div>

                            {/* Expanded details */}
                            {isExpanded && (
                                <div style={{ padding: "0 16px 16px", borderTop: "1px solid #21262d" }}>
                                    {/* Features */}
                                    <div style={{ marginTop: 12, marginBottom: 14 }}>
                                        <div style={{ display: "flex", flexWrap: "wrap" as const, gap: 6 }}>
                                            {intg.features.map(f => (
                                                <span key={f} style={{
                                                    padding: "2px 10px", borderRadius: 10, fontSize: 11,
                                                    background: "#1f6feb22", color: "#00e5cc",
                                                }}>{f}</span>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Rich Guide Panel */}
                                    {guide && (
                                        <div style={{
                                            background: "#161b2280", border: "1px solid #30363d", borderRadius: 8,
                                            padding: 16, marginBottom: 16,
                                        }}>
                                            <div style={{ ...LBL, marginBottom: 10, color: "#00e5cc", fontSize: 11 }}>
                                                GUIA DE CONFIGURACION
                                            </div>
                                            <div style={{ color: "#8b949e", fontSize: 13, marginBottom: 14, lineHeight: 1.5 }}>
                                                {guide.description}
                                            </div>
                                            <div style={{ display: "flex", flexDirection: "column" as const, gap: 12 }}>
                                                {guide.steps.map((step, i) => (
                                                    <div key={i} style={{ display: "flex", gap: 12 }}>
                                                        <div style={{
                                                            width: 24, height: 24, borderRadius: "50%", flexShrink: 0,
                                                            background: "#1f6feb33", color: "#00e5cc",
                                                            display: "flex", alignItems: "center", justifyContent: "center",
                                                            fontSize: 12, fontWeight: 600, marginTop: 1,
                                                        }}>
                                                            {i + 1}
                                                        </div>
                                                        <div style={{ flex: 1 }}>
                                                            <div style={{ color: "#e6edf3", fontSize: 13, fontWeight: 500, marginBottom: 2 }}>
                                                                {step.title}
                                                            </div>
                                                            <div style={{ color: "#8b949e", fontSize: 12, lineHeight: 1.5 }}>
                                                                {step.detail}
                                                            </div>
                                                            {step.link && (
                                                                <a
                                                                    href={step.link}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    style={{
                                                                        display: "inline-block", marginTop: 4,
                                                                        color: "#00e5cc", fontSize: 12, textDecoration: "none",
                                                                    }}
                                                                >
                                                                    {step.linkLabel || step.link} &rarr;
                                                                </a>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {/* Token Configuration */}
                                    {tokenFields.length > 0 && (
                                        <div style={{
                                            background: "#161b2280", border: "1px solid #30363d", borderRadius: 8,
                                            padding: 16, marginBottom: 16,
                                        }}>
                                            <div style={{ ...LBL, marginBottom: 10, color: "#d29922", fontSize: 11 }}>
                                                TOKENS DE ACCESO
                                            </div>
                                            <div style={{ display: "flex", flexDirection: "column" as const, gap: 12 }}>
                                                {tokenFields.map(field => (
                                                    <div key={field.key}>
                                                        <label style={{ ...LBL, marginBottom: 4, fontSize: 11 }}>
                                                            {field.label}
                                                            {field.required && <span style={{ color: "#f85149", marginLeft: 4 }}>*</span>}
                                                        </label>
                                                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                            <input
                                                                type="password"
                                                                value={currentTokens[field.key] || ""}
                                                                onChange={e => setTokenField(intg.id, field.key, e.target.value)}
                                                                placeholder={saved[field.key] ? `Guardado (${saved[field.key]})` : field.placeholder}
                                                                style={{ ...INPUT, fontSize: 12, fontFamily: "monospace" }}
                                                            />
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                            {msg && (
                                                <div style={{
                                                    marginTop: 10, padding: "6px 10px", borderRadius: 4, fontSize: 12,
                                                    background: msg.type === "success" ? "#23863620" : "#f8514920",
                                                    color: msg.type === "success" ? "#3fb950" : "#f85149",
                                                }}>
                                                    {msg.text}
                                                </div>
                                            )}
                                            <button
                                                onClick={() => saveTokens(intg.id)}
                                                disabled={isSaving || !Object.values(currentTokens).some(v => v.trim())}
                                                style={{
                                                    marginTop: 12, padding: "6px 16px", fontSize: 13,
                                                    background: isSaving || !Object.values(currentTokens).some(v => v.trim()) ? "#21262d" : "#238636",
                                                    color: "#fff", border: "none", borderRadius: 6,
                                                    cursor: isSaving ? "default" : "pointer",
                                                }}
                                            >
                                                {isSaving ? "Guardando..." : "Guardar tokens"}
                                            </button>
                                        </div>
                                    )}

                                    {/* No-token info for WhatsApp */}
                                    {guide?.noTokenNeeded && (
                                        <div style={{
                                            background: "#23863615", border: "1px solid #23863640", borderRadius: 8,
                                            padding: "10px 14px", marginBottom: 16, fontSize: 12, color: "#3fb950",
                                        }}>
                                            Este canal no necesita tokens ni API keys. Solo ejecuta el comando y escanea el QR.
                                        </div>
                                    )}

                                    {/* Start command */}
                                    <div>
                                        <div style={{ ...LBL, marginBottom: 6 }}>Comando para iniciar</div>
                                        <div style={{
                                            display: "flex", alignItems: "center", gap: 8,
                                            padding: "8px 12px", background: "#161b22", borderRadius: 6,
                                            border: "1px solid #21262d",
                                        }}>
                                            <code style={{ flex: 1, color: "#79c0ff", fontSize: 13 }}>{intg.startCmd}</code>
                                            <button
                                                onClick={() => copyCmd(intg.startCmd, intg.id)}
                                                style={{
                                                    padding: "4px 10px", background: "transparent",
                                                    color: copied === intg.id ? "#3fb950" : "#8b949e",
                                                    border: "1px solid #30363d", borderRadius: 4,
                                                    cursor: "pointer", fontSize: 11, flexShrink: 0,
                                                }}
                                            >
                                                {copied === intg.id ? "Copiado!" : "Copiar"}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
