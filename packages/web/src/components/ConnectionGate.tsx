/**
 * ConnectionGate — Blocks the entire app until the backend is reachable.
 *
 * Wraps AuthProvider in main.tsx so no API calls fire against a dead server.
 *
 * States:
 * - "connecting" → Full-screen "Connecting to Orbis..." (blocks everything)
 * - "connected"  → Renders children normally
 * - "disconnected" → Renders children + ConnectionStatusBanner overlay
 */

import React from "react";
import { useConnectionHealth } from "../hooks/useConnectionHealth.js";
import { ConnectionStatusBanner } from "./ConnectionStatusBanner.js";

interface ConnectionGateProps {
    children: React.ReactNode;
}

export function ConnectionGate({ children }: ConnectionGateProps) {
    const { status, retry } = useConnectionHealth();

    // Backend reachable — render app normally
    if (status === "connected") {
        return <>{children}</>;
    }

    // Was connected, now lost — show app + reconnection banner
    if (status === "disconnected") {
        return (
            <>
                <ConnectionStatusBanner onRetry={retry} />
                {children}
            </>
        );
    }

    // Never connected yet — full-screen blocking gate
    return (
        <div style={styles.container}>
            <div style={styles.card}>
                {/* Animated orb */}
                <div style={styles.orb} />

                <h1 style={styles.title}>Connecting to Orbis</h1>
                <p style={styles.subtitle}>
                    Waiting for the server to start...
                </p>

                <button onClick={retry} style={styles.retryButton}>
                    Retry now
                </button>
            </div>

            <style>{`
                @keyframes orbis-gate-pulse {
                    0%, 100% {
                        box-shadow: 0 0 20px rgba(0, 229, 204, 0.3);
                        transform: scale(1);
                    }
                    50% {
                        box-shadow: 0 0 40px rgba(0, 229, 204, 0.6);
                        transform: scale(1.05);
                    }
                }
            `}</style>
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
        textAlign: "center",
        padding: 40,
    },
    orb: {
        width: 56,
        height: 56,
        borderRadius: "50%",
        background: "radial-gradient(circle, #00e5cc, #1f6feb)",
        margin: "0 auto 24px",
        animation: "orbis-gate-pulse 2s ease-in-out infinite",
    },
    title: {
        fontSize: 22,
        fontWeight: 600,
        color: "#e6edf3",
        margin: "0 0 8px",
        letterSpacing: "-0.02em",
    },
    subtitle: {
        fontSize: 14,
        color: "#8b949e",
        margin: "0 0 24px",
    },
    retryButton: {
        background: "rgba(0, 229, 204, 0.1)",
        border: "1px solid rgba(0, 229, 204, 0.3)",
        borderRadius: 8,
        color: "#00e5cc",
        fontSize: 13,
        fontWeight: 500,
        padding: "8px 20px",
        cursor: "pointer",
    },
};
