/**
 * ProtectedRoute — Guards authenticated routes.
 *
 * - Shows loading spinner while auth state is being resolved
 * - Redirects to login if not authenticated
 * - Renders children if authenticated
 */

import React from "react";
import { useAuth } from "../auth/AuthContext.js";

interface ProtectedRouteProps {
    children: React.ReactNode;
    onRedirectToLogin: () => void;
}

export function ProtectedRoute({ children, onRedirectToLogin }: ProtectedRouteProps) {
    const { isAuthenticated, isLoading } = useAuth();

    if (isLoading) {
        return (
            <div style={{
                width: "100vw",
                height: "100vh",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "radial-gradient(ellipse at center, #0d1117 0%, #010409 100%)",
            }}>
                <div style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 16,
                }}>
                    <div style={{
                        width: 48,
                        height: 48,
                        borderRadius: "50%",
                        background: "radial-gradient(circle, #00e5cc, #1f6feb)",
                        boxShadow: "0 0 20px rgba(88, 166, 255, 0.3)",
                        animation: "pulse 1.5s ease-in-out infinite",
                    }} />
                    <span style={{ color: "#8b949e", fontSize: 14 }}>Loading...</span>
                    <style>{`
                        @keyframes pulse {
                            0%, 100% { opacity: 0.5; transform: scale(1); }
                            50% { opacity: 1; transform: scale(1.05); }
                        }
                    `}</style>
                </div>
            </div>
        );
    }

    if (!isAuthenticated) {
        // Use a microtask to avoid render-during-render
        Promise.resolve().then(onRedirectToLogin);
        return null;
    }

    return <>{children}</>;
}
