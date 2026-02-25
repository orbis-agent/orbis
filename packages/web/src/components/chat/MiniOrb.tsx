/**
 * MiniOrb — Animated owl logo as Orbis visual identity.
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
            let glow = 0.3;

            switch (state) {
                case "idle":
                    scale = 1 + Math.sin(t * 1.5) * 0.03;
                    glow = 0.3 + Math.sin(t * 1.5) * 0.1;
                    break;
                case "listening":
                    scale = 1 + Math.sin(t * 3) * 0.06;
                    glow = 0.5 + Math.sin(t * 3) * 0.2;
                    break;
                case "processing":
                    scale = 1 + Math.sin(t * 4) * 0.04;
                    glow = 0.4 + Math.sin(t * 6) * 0.3;
                    break;
                case "speaking":
                    scale = 1 + Math.sin(t * 5) * 0.08;
                    glow = 0.6 + Math.sin(t * 5) * 0.3;
                    break;
            }

            el.style.transform = `scale(${scale})`;
            el.style.filter = `drop-shadow(0 0 ${glow * 12}px rgba(0, 229, 204, ${glow}))`;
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
                flexShrink: 0,
            }}
        >
            <img
                src="/logo.jpg"
                alt="Orbis"
                style={{
                    width: "100%",
                    height: "100%",
                    borderRadius: "50%",
                    objectFit: "cover",
                }}
            />
        </div>
    );
}
