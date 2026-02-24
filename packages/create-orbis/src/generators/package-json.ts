/**
 * Generate package.json for the scaffolded project.
 */

import type { OrbisConfig } from "../types.js";

export function generatePackageJson(config: OrbisConfig): string {
    const deps: Record<string, string> = {
        "@orbis/core": "^0.1.0",
    };

    if (config.channels.includes("voice")) deps["@orbis/voice"] = "^0.1.0";
    if (config.channels.includes("web")) deps["@orbis/web"] = "^0.1.0";
    if (config.channels.includes("telegram")) deps["@orbis/telegram"] = "^0.1.0";

    const pkg = {
        name: config.projectName,
        version: "0.1.0",
        private: true,
        type: "module",
        description: `Orbis AI agent — ${config.projectName}`,
        scripts: {
            start: "node start.js",
            "docker:up": "docker compose up -d",
            "docker:down": "docker compose down",
            "docker:logs": "docker compose logs -f",
        },
        dependencies: deps,
        engines: {
            node: ">=20.0.0",
        },
    };

    return JSON.stringify(pkg, null, 2) + "\n";
}
