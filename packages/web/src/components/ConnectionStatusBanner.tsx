/**
 * ConnectionStatusBanner — Non-blocking banner for mid-session disconnection.
 *
 * Fixed at top of screen. Auto-dismisses when parent stops rendering it
 * (i.e., when ConnectionGate detects reconnection).
 */

import React from "react";

interface ConnectionStatusBannerProps {
    onRetry: () => void;
}

export function ConnectionStatusBanner({ onRetry }: ConnectionStatusBannerProps) {
    return (
        <div style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            zIndex: 10000,
            background: "rgba(210, 153, 34, 0.15)",
            borderBottom: "1px solid #d29922",
            padding: "8px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            backdropFilter: "blur(8px)",
        }}>
            <span style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: "#d29922",
                animation: "orbis-pulse 1.5s ease-in-out infinite",
            }} />
            <span style={{ color: "#e6edf3", fontSize: 13 }}>
                Connection lost. Reconnecting...
            </span>
            <button
                onClick={onRetry}
                style={{
                    background: "rgba(210, 153, 34, 0.2)",
                    border: "1px solid #d29922",
                    borderRadius: 6,
                    color: "#e6edf3",
                    fontSize: 12,
                    padding: "4px 12px",
                    cursor: "pointer",
                }}
            >
                Retry
            </button>
            <style>{`
                @keyframes orbis-pulse {
                    0%, 100% { opacity: 0.5; }
                    50% { opacity: 1; }
                }
            `}</style>
        </div>
    );
}
