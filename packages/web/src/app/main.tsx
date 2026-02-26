import React from "react";
import { createRoot } from "react-dom/client";
import { ConnectionGate } from "../components/ConnectionGate.js";
import { AuthProvider, useAuth } from "../auth/AuthContext.js";
import { LoginPage } from "../pages/LoginPage.js";
import { ProtectedRoute } from "../components/ProtectedRoute.js";
import { App } from "./App.js";

function Router() {
    const { isAuthenticated, isLoading } = useAuth();

    // After auth resolves, show login if needed
    if (!isLoading && !isAuthenticated) {
        return <LoginPage />;
    }

    return (
        <ProtectedRoute onRedirectToLogin={() => {}}>
            <App />
        </ProtectedRoute>
    );
}

createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <ConnectionGate>
            <AuthProvider>
                <Router />
            </AuthProvider>
        </ConnectionGate>
    </React.StrictMode>,
);
