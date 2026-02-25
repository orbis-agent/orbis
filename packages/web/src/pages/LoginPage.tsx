/**
 * LoginPage — Secure login form.
 *
 * Security:
 * - autocomplete attributes for password managers
 * - No credentials in URL
 * - Rate limiting feedback (429)
 * - Generic error messages (no user enumeration)
 */

import React, { useState } from "react";
import { useAuth } from "../auth/AuthContext.js";
import { ApiError } from "../auth/api.js";

interface LoginPageProps {
    onNavigateToRegister: () => void;
}

export function LoginPage({ onNavigateToRegister }: LoginPageProps) {
    const { login } = useAuth();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");

        if (!email || !password) {
            setError("Email and password are required");
            return;
        }

        setIsSubmitting(true);
        try {
            await login(email, password);
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 429) {
                    setError("Too many attempts. Please wait a moment.");
                } else if (err.status === 401) {
                    setError("Invalid email or password");
                } else {
                    setError("Unable to connect. Please try again.");
                }
            } else if (err instanceof TypeError && String(err.message).includes("fetch")) {
                setError("Cannot reach the Orbis server. Please check that it is running.");
            } else {
                setError("Unable to connect. Please try again.");
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div style={styles.container}>
            <div style={styles.card}>
                {/* Logo / Title */}
                <div style={styles.header}>
                    <img
                        src="/logo.jpg"
                        alt="Orbis"
                        style={{ width: 64, height: 64, borderRadius: 16, margin: "0 auto 16px", display: "block" }}
                    />
                    <h1 style={styles.title}>Orbis</h1>
                    <p style={styles.subtitle}>Sign in to your account</p>
                </div>

                {/* Error */}
                {error && (
                    <div style={styles.error}>{error}</div>
                )}

                {/* Form */}
                <form onSubmit={handleSubmit} style={styles.form}>
                    <div style={styles.field}>
                        <label htmlFor="email" style={styles.label}>Email</label>
                        <input
                            id="email"
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            autoComplete="email"
                            autoFocus
                            disabled={isSubmitting}
                            style={styles.input}
                            placeholder="you@example.com"
                        />
                    </div>

                    <div style={styles.field}>
                        <label htmlFor="password" style={styles.label}>Password</label>
                        <input
                            id="password"
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            autoComplete="current-password"
                            disabled={isSubmitting}
                            style={styles.input}
                            placeholder="Enter your password"
                        />
                    </div>

                    <button
                        type="submit"
                        disabled={isSubmitting}
                        style={{
                            ...styles.button,
                            opacity: isSubmitting ? 0.6 : 1,
                            cursor: isSubmitting ? "not-allowed" : "pointer",
                        }}
                    >
                        {isSubmitting ? "Signing in..." : "Sign in"}
                    </button>
                </form>

                {/* Register link */}
                <p style={styles.footer}>
                    Don't have an account?{" "}
                    <button
                        onClick={onNavigateToRegister}
                        style={styles.link}
                        type="button"
                    >
                        Create one
                    </button>
                </p>
            </div>
        </div>
    );
}

// ─── Styles ─────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
    container: {
        width: "100vw",
        height: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "radial-gradient(ellipse at center, #0d1117 0%, #010409 100%)",
    },
    card: {
        width: "100%",
        maxWidth: 400,
        padding: 32,
        background: "rgba(13, 17, 23, 0.9)",
        border: "1px solid #21262d",
        borderRadius: 16,
        backdropFilter: "blur(10px)",
    },
    header: {
        textAlign: "center" as const,
        marginBottom: 24,
    },
    orbIcon: {
        width: 48,
        height: 48,
        borderRadius: "50%",
        background: "radial-gradient(circle, #00e5cc, #1f6feb)",
        boxShadow: "0 0 20px rgba(88, 166, 255, 0.3)",
        margin: "0 auto 16px",
    },
    title: {
        fontSize: 28,
        fontWeight: 700,
        color: "#e6edf3",
        margin: 0,
        letterSpacing: "-0.02em",
    },
    subtitle: {
        fontSize: 14,
        color: "#8b949e",
        margin: "8px 0 0",
    },
    error: {
        padding: "10px 14px",
        background: "rgba(248, 81, 73, 0.1)",
        border: "1px solid rgba(248, 81, 73, 0.3)",
        borderRadius: 8,
        color: "#f85149",
        fontSize: 13,
        marginBottom: 16,
    },
    form: {
        display: "flex",
        flexDirection: "column" as const,
        gap: 16,
    },
    field: {
        display: "flex",
        flexDirection: "column" as const,
        gap: 6,
    },
    label: {
        fontSize: 13,
        fontWeight: 500,
        color: "#c9d1d9",
    },
    input: {
        padding: "10px 14px",
        background: "#0d1117",
        border: "1px solid #30363d",
        borderRadius: 8,
        color: "#e6edf3",
        fontSize: 14,
        outline: "none",
        transition: "border-color 0.15s",
    },
    button: {
        padding: "12px 20px",
        background: "#00e5cc",
        color: "#010409",
        border: "none",
        borderRadius: 8,
        fontSize: 15,
        fontWeight: 600,
        marginTop: 8,
    },
    footer: {
        textAlign: "center" as const,
        fontSize: 13,
        color: "#8b949e",
        marginTop: 20,
    },
    link: {
        background: "none",
        border: "none",
        color: "#00e5cc",
        cursor: "pointer",
        fontSize: 13,
        padding: 0,
        textDecoration: "underline",
    },
};
