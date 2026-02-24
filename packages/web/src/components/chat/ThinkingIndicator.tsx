/**
 * ThinkingIndicator — Animated dots shown while the agent is processing.
 */

import React, { useEffect, useState } from "react";

export function ThinkingIndicator() {
    const [frame, setFrame] = useState(0);

    useEffect(() => {
        const interval = setInterval(() => setFrame(f => f + 1), 400);
        return () => clearInterval(interval);
    }, []);

    return (
        <div style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "20px 24px",
            maxWidth: 720,
            margin: "0 auto",
        }}>
            {/* Avatar */}
            <div style={{
                width: 28,
                height: 28,
                borderRadius: "50%",
                background: "linear-gradient(135deg, #58a6ff, #7c3aed)",
                flexShrink: 0,
            }} />
            {/* Dots */}
            <div style={{ display: "flex", gap: 4 }}>
                {[0, 1, 2].map(i => (
                    <div
                        key={i}
                        style={{
                            width: 8,
                            height: 8,
                            borderRadius: "50%",
                            background: "#58a6ff",
                            opacity: (frame % 3) === i ? 1 : 0.3,
                            transition: "opacity 0.2s",
                        }}
                    />
                ))}
            </div>
        </div>
    );
}
