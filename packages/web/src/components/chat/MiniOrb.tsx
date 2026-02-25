/**
 * MiniOrb — Animated owl logo as Orbis visual identity.
 *
 * Living Orb State System:
 * - Glow color shifts with confidence (warm cyan when confident, cool blue when uncertain)
 * - Glow intensity scales with cognitive load and phase
 * - Security alerts produce amber/red pulse overlays
 * - All transitions are organic (lerp'd at 60fps)
 *
 * Accepts either simple state string (backward compat) or full OrbState.
 */

import React, { useEffect, useRef } from "react";
import type { OrbState } from "../../hooks/useOrbState.js";

interface MiniOrbProps {
    size?: number;
    /** Simple state for backward compatibility */
    state?: "idle" | "listening" | "processing" | "speaking";
    /** Rich state from useOrbState (takes precedence over state) */
    orbState?: OrbState;
}

/** Lerp a value toward target */
function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

export function MiniOrb({ size = 32, state = "idle", orbState }: MiniOrbProps) {
    const ref = useRef<HTMLDivElement>(null);
    const frameRef = useRef(0);

    // Internal lerp'd values for smooth animation
    const anim = useRef({
        glow: 0.3,
        scale: 1,
        glowR: 0, glowG: 229, glowB: 204,
        securityPulse: 0,
    });

    useEffect(() => {
        const el = ref.current;
        if (!el) return;

        let running = true;
        const animate = () => {
            if (!running) return;
            const t = Date.now() / 1000;
            const a = anim.current;

            let targetScale = 1;
            let targetGlow = 0.3;

            // Use rich orbState if available, otherwise fall back to simple state
            const phase = orbState?.phase || state;
            const confidence = orbState?.confidence ?? 0.7;
            const cognitiveLoad = orbState?.cognitiveLoad ?? 0;
            const securityAlert = orbState?.securityAlert ?? "none";
            const securityIntensity = orbState?.securityIntensity ?? 0;

            // ─── Phase-based animation ────────────────────
            switch (phase) {
                case "idle":
                    targetScale = 1 + Math.sin(t * 1.5) * 0.03;
                    targetGlow = 0.3 + Math.sin(t * 1.5) * 0.1;
                    break;
                case "listening":
                    targetScale = 1 + Math.sin(t * 3) * 0.06;
                    targetGlow = 0.5 + Math.sin(t * 3) * 0.2;
                    break;
                case "processing":
                    targetScale = 1 + Math.sin(t * 4) * 0.04;
                    targetGlow = 0.4 + Math.sin(t * 6) * 0.3;
                    break;
                case "speaking":
                    targetScale = 1 + Math.sin(t * 5) * 0.08;
                    targetGlow = 0.6 + Math.sin(t * 5) * 0.3;
                    break;
            }

            // ─── Confidence modulates glow color ──────────
            // High confidence → warm cyan (0, 229, 204)
            // Low confidence  → cool blue (68, 102, 204)
            const targetR = lerp(68, 0, confidence);
            const targetG = lerp(102, 229, confidence);
            const targetB = 204; // stays constant

            // ─── Cognitive load amplifies glow ────────────
            targetGlow += cognitiveLoad * 0.2;

            // ─── Security alert pulse ─────────────────────
            let secPulse = 0;
            if (securityIntensity > 0.01) {
                secPulse = securityIntensity * (Math.sin(t * 6) * 0.5 + 0.5);
            }

            // ─── Smooth lerp all values ───────────────────
            a.scale = lerp(a.scale, targetScale, 0.15);
            a.glow = lerp(a.glow, targetGlow, 0.08);
            a.glowR = lerp(a.glowR, targetR, 0.06);
            a.glowG = lerp(a.glowG, targetG, 0.06);
            a.glowB = lerp(a.glowB, targetB, 0.06);
            a.securityPulse = lerp(a.securityPulse, secPulse, 0.12);

            // ─── Compute final glow color ─────────────────
            let finalR = a.glowR;
            let finalG = a.glowG;
            let finalB = a.glowB;

            if (a.securityPulse > 0.01) {
                const sec = securityAlert === "blocked"
                    ? { r: 255, g: 40, b: 30 }
                    : securityAlert === "approval_required"
                        ? { r: 255, g: 180, b: 30 }
                        : { r: 30, g: 230, b: 150 };
                const blend = a.securityPulse * 0.6;
                finalR = lerp(finalR, sec.r, blend);
                finalG = lerp(finalG, sec.g, blend);
                finalB = lerp(finalB, sec.b, blend);
            }

            // ─── Apply to DOM ─────────────────────────────
            const glowColor = `rgba(${Math.round(finalR)}, ${Math.round(finalG)}, ${Math.round(finalB)}, ${a.glow})`;
            el.style.transform = `scale(${a.scale})`;
            el.style.filter = `drop-shadow(0 0 ${a.glow * 12}px ${glowColor})`;

            frameRef.current = requestAnimationFrame(animate);
        };

        frameRef.current = requestAnimationFrame(animate);
        return () => {
            running = false;
            cancelAnimationFrame(frameRef.current);
        };
    }, [state, orbState]);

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
