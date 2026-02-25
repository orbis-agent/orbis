import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionGate } from "../components/ConnectionGate.js";
import { AuthProvider, useAuth } from "../auth/AuthContext.js";
import { LoginPage } from "../pages/LoginPage.js";
import { RegisterPage } from "../pages/RegisterPage.js";
import { ProtectedRoute } from "../components/ProtectedRoute.js";
import { App } from "./App.js";

type Page = "login" | "register" | "app";

function Router() {
    const [page, setPage] = useState<Page>("app");
    const { isAuthenticated, isLoading } = useAuth();

    // After auth resolves, redirect to login if needed
    if (page === "app" && !isLoading && !isAuthenticated) {
        return <LoginPage onNavigateToRegister={() => setPage("register")} />;
    }

    if (page === "login") {
        return <LoginPage onNavigateToRegister={() => setPage("register")} />;
    }

    if (page === "register") {
        return <RegisterPage onNavigateToLogin={() => setPage("login")} />;
    }

    return (
        <ProtectedRoute onRedirectToLogin={() => setPage("login")}>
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
