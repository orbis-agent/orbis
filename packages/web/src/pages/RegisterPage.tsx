/**
 * RegisterPage — Secure registration form.
 *
 * Security:
 * - Client-side validation (password length, match)
 * - autocomplete attributes for password managers
 * - Auto-login after successful registration
 * - Handles duplicate email (409)
 */

import React, { useState } from "react";
import { useAuth } from "../auth/AuthContext.js";
import { ApiError } from "../auth/api.js";

interface RegisterPageProps {
    onNavigateToLogin: () => void;
}

export function RegisterPage({ onNavigateToLogin }: RegisterPageProps) {
    const { register } = useAuth();
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [error, setError] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");

        // Client-side validation
        if (!name || !email || !password) {
            setError("All fields are required");
            return;
        }

        if (password.length < 8) {
            setError("Password must be at least 8 characters");
            return;
        }

        if (password !== confirmPassword) {
            setError("Passwords do not match");
            return;
        }

        setIsSubmitting(true);
        try {
            await register(email, password, name);
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 409) {
                    setError("An account with this email already exists");
                } else if (err.status === 429) {
                    setError("Too many attempts. Please wait a moment.");
                } else {
                    setError(err.message || "Registration failed. Please try again.");
                }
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
                {/* Header */}
                <div style={styles.header}>
                    <img
                        src="/logo.jpg"
                        alt="Orbis"
                        style={{ width: 64, height: 64, borderRadius: 16, margin: "0 auto 16px", display: "block" }}
                    />
                    <h1 style={styles.title}>Orbis</h1>
                    <p style={styles.subtitle}>Create your account</p>
                </div>

                {/* Error */}
                {error && (
                    <div style={styles.error}>{error}</div>
                )}

                {/* Form */}
                <form onSubmit={handleSubmit} style={styles.form}>
                    <div style={styles.field}>
                        <label htmlFor="name" style={styles.label}>Name</label>
                        <input
                            id="name"
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            autoComplete="name"
                            autoFocus
                            disabled={isSubmitting}
                            style={styles.input}
                            placeholder="Your name"
                        />
                    </div>

                    <div style={styles.field}>
                        <label htmlFor="reg-email" style={styles.label}>Email</label>
                        <input
                            id="reg-email"
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            autoComplete="email"
                            disabled={isSubmitting}
                            style={styles.input}
                            placeholder="you@example.com"
                        />
                    </div>

                    <div style={styles.field}>
                        <label htmlFor="reg-password" style={styles.label}>
                            Password
                            <span style={{ color: "#8b949e", fontWeight: 400 }}> (min 8 characters)</span>
                        </label>
                        <input
                            id="reg-password"
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            autoComplete="new-password"
                            disabled={isSubmitting}
                            style={styles.input}
                            placeholder="Create a password"
                        />
                    </div>

                    <div style={styles.field}>
                        <label htmlFor="reg-confirm" style={styles.label}>Confirm password</label>
                        <input
                            id="reg-confirm"
                            type="password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            autoComplete="new-password"
                            disabled={isSubmitting}
                            style={styles.input}
                            placeholder="Repeat your password"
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
                        {isSubmitting ? "Creating account..." : "Create account"}
                    </button>
                </form>

                {/* Login link */}
                <p style={styles.footer}>
                    Already have an account?{" "}
                    <button
                        onClick={onNavigateToLogin}
                        style={styles.link}
                        type="button"
                    >
                        Sign in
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
