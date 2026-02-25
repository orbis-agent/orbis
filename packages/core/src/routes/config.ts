/**
 * Config API — Manage API keys from the Settings UI.
 *
 * GET  /api/config/keys       → List all keys (masked) grouped by category
 * PUT  /api/config/keys/:key  → Save or update a key
 * DELETE /api/config/keys/:key → Delete a key
 *
 * Only whitelisted keys can be set (see config-store.ts).
 * Values are encrypted at rest with pgp_sym_encrypt.
 */

import { Router } from "express";
import type { Request, Response } from "express";
import type { ConfigStore } from "../config/config-store.js";

export function createConfigRouter(configStore: ConfigStore): Router {
    const router = Router();

    /** GET /keys — List all configurable keys with masked values */
    router.get("/keys", (_req: Request, res: Response) => {
        try {
            const groups = configStore.list();
            res.json({ groups });
        } catch (err) {
            res.status(500).json({ error: (err as Error).message });
        }
    });

    /** PUT /keys/:key — Save or update an API key */
    router.put("/keys/:key", async (req: Request, res: Response) => {
        try {
            const key = req.params.key as string;
            const { value } = req.body;

            if (!value || typeof value !== "string") {
                res.status(400).json({ error: "Missing or invalid 'value' in request body" });
                return;
            }

            await configStore.set(key, value);

            // Return updated list so UI can refresh
            const groups = configStore.list();
            res.json({ ok: true, groups });
        } catch (err) {
            const message = (err as Error).message;
            const status = message.includes("not in the allowed list") ? 400 : 500;
            res.status(status).json({ error: message });
        }
    });

    /** DELETE /keys/:key — Remove an API key */
    router.delete("/keys/:key", async (req: Request, res: Response) => {
        try {
            const key = req.params.key as string;

            await configStore.delete(key);

            const groups = configStore.list();
            res.json({ ok: true, groups });
        } catch (err) {
            const message = (err as Error).message;
            const status = message.includes("not in the allowed list") ? 400 : 500;
            res.status(status).json({ error: message });
        }
    });

    return router;
}
