/**
 * MiniOrb — Small CSS-only animated circle as Orbis visual identity.
 * Replaces the 3D Three.js Orb in the chat interface.
 */

import React, { useEffect, useRef } from "react";

interface MiniOrbProps {
    size?: number;
    state?: "idle" | "listening" | "processing" | "speaking";
}

export function MiniOrb({ size = 32, state = "idle" }: MiniOrbProps) {
    const ref = useRef<HTMLDivElement>(null);
    const frameRef = useRef(0);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;

        let running = true;
        const animate = () => {
            if (!running) return;
            const t = Date.now() / 1000;
            let scale = 1;
            let opacity = 0.7;

            switch (state) {
                case "idle":
                    scale = 1 + Math.sin(t * 1.5) * 0.05;
                    opacity = 0.7 + Math.sin(t * 1.5) * 0.1;
                    break;
                case "listening":
                    scale = 1 + Math.sin(t * 3) * 0.1;
                    opacity = 0.85 + Math.sin(t * 3) * 0.15;
                    break;
                case "processing":
                    scale = 1 + Math.sin(t * 4) * 0.08;
                    opacity = 0.6 + Math.sin(t * 6) * 0.2;
                    break;
                case "speaking":
                    scale = 1 + Math.sin(t * 5) * 0.12;
                    opacity = 0.8 + Math.sin(t * 5) * 0.2;
                    break;
            }

            el.style.transform = `scale(${scale})`;
            el.style.opacity = String(Math.min(1, Math.max(0.4, opacity)));
            frameRef.current = requestAnimationFrame(animate);
        };

        frameRef.current = requestAnimationFrame(animate);
        return () => {
            running = false;
            cancelAnimationFrame(frameRef.current);
        };
    }, [state]);

    return (
        <div
            ref={ref}
            style={{
                width: size,
                height: size,
                borderRadius: "50%",
                background: "linear-gradient(135deg, #58a6ff 0%, #7c3aed 50%, #06b6d4 100%)",
                boxShadow: state === "idle"
                    ? "0 0 8px rgba(88, 166, 255, 0.3)"
                    : "0 0 16px rgba(88, 166, 255, 0.5)",
                flexShrink: 0,
            }}
        />
    );
}
