import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
    plugins: [react()],
    server: {
        port: 3002,
        proxy: {
            "/api": "http://localhost:3000",
            "/ws": { target: "ws://localhost:3000", ws: true },
            "/voice": { target: "ws://localhost:3001", ws: true },
        },
    },
    build: {
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes("node_modules/react-dom") || id.includes("node_modules/react/")) {
                        return "vendor-react";
                    }
                    if (id.includes("node_modules/three") || id.includes("node_modules/@react-three")) {
                        return "vendor-three";
                    }
                },
            },
        },
    },
});
