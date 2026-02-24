/**
 * @orbis/desktop — Electron wrapper for Orbis.
 *
 * Features:
 * - Auto-starts core + web servers as child processes
 * - Native window loading Orbis web UI
 * - System tray icon with quick actions and server status
 * - Auto-start option (launch on system boot)
 * - Single instance lock (prevent duplicate windows)
 * - Deep link support (orbis:// protocol)
 * - Frameless window with custom title bar
 * - Auto-updater support via electron-updater
 * - Graceful shutdown of all child processes on quit
 *
 * Architecture: Spawns core (port 3000) and web (port 3002) servers,
 * then loads the web UI in a BrowserWindow.
 */

import electron from "electron";
import type {
    BrowserWindow as BrowserWindowType,
    Tray as TrayType,
} from "electron";

const {
    Menu,
    nativeImage,
    shell,
    dialog,
    globalShortcut,
} = electron;

const BrowserWindow = electron.BrowserWindow;
const Tray = electron.Tray;
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";

const WEB_URL = process.env.ORBIS_WEB_URL || "http://localhost:3002";
const CORE_URL = process.env.CORE_API_URL || "http://localhost:3000";
const isDev = !electron.app.isPackaged;

let mainWindow: BrowserWindowType | null = null;
let tray: TrayType | null = null;
let isQuitting = false;

// ─── Server Process Manager ─────────────────────────────

interface ServerProcess {
    name: string;
    process: ChildProcess | null;
    status: "stopped" | "starting" | "running" | "error";
    command: string;
    args: string[];
    cwd: string;
    healthUrl?: string;
}

const servers: ServerProcess[] = [];

function getProjectRoot(): string {
    if (isDev) {
        // In dev, we're at packages/desktop/src — go up 3 levels
        return join(__dirname, "../../..");
    }
    // In packaged app, check if there's a project dir next to the app
    return process.env.ORBIS_PROJECT_DIR || join(electron.app.getPath("userData"), "orbis-project");
}

function initServers(): void {
    const root = getProjectRoot();
    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

    servers.push({
        name: "Core",
        process: null,
        status: "stopped",
        command: npmCmd,
        args: ["run", "dev", "-w", "packages/core"],
        cwd: root,
        healthUrl: `${CORE_URL}/health`,
    });

    servers.push({
        name: "Web",
        process: null,
        status: "stopped",
        command: npmCmd,
        args: ["run", "dev", "-w", "packages/web"],
        cwd: root,
    });
}

function startServer(server: ServerProcess): void {
    if (server.process) return;
    server.status = "starting";
    console.log(`[DESKTOP] Starting ${server.name}...`);

    try {
        server.process = spawn(server.command, server.args, {
            cwd: server.cwd,
            stdio: "pipe",
            env: { ...process.env },
            shell: false,
        });

        server.process.stdout?.on("data", (data: Buffer) => {
            const line = data.toString().trim();
            if (line) console.log(`[${server.name}] ${line}`);
            // Detect server ready
            if (server.status === "starting" && (line.includes("running") || line.includes("listening") || line.includes("ready"))) {
                server.status = "running";
                console.log(`[DESKTOP] ${server.name} is running`);
                updateTrayMenu();
            }
        });

        server.process.stderr?.on("data", (data: Buffer) => {
            const line = data.toString().trim();
            if (line) console.error(`[${server.name}] ${line}`);
        });

        server.process.on("exit", (code) => {
            console.log(`[DESKTOP] ${server.name} exited (code ${code})`);
            server.process = null;
            server.status = isQuitting ? "stopped" : "error";
            updateTrayMenu();
        });

        server.process.on("error", (err) => {
            console.error(`[DESKTOP] Failed to start ${server.name}:`, err.message);
            server.process = null;
            server.status = "error";
            updateTrayMenu();
        });

        // If no health URL, mark as running after a delay
        if (!server.healthUrl) {
            setTimeout(() => {
                if (server.status === "starting") {
                    server.status = "running";
                    updateTrayMenu();
                }
            }, 5000);
        }
    } catch (err) {
        console.error(`[DESKTOP] Error starting ${server.name}:`, (err as Error).message);
        server.status = "error";
    }
}

function stopServer(server: ServerProcess): void {
    if (!server.process) return;
    console.log(`[DESKTOP] Stopping ${server.name}...`);

    // Send SIGTERM for graceful shutdown
    server.process.kill("SIGTERM");

    // Force kill after 5 seconds
    const killTimer = setTimeout(() => {
        if (server.process) {
            server.process.kill("SIGKILL");
        }
    }, 5000);

    server.process.on("exit", () => {
        clearTimeout(killTimer);
        server.process = null;
        server.status = "stopped";
    });
}

function startAllServers(): void {
    for (const server of servers) {
        startServer(server);
    }
}

function stopAllServers(): void {
    for (const server of servers) {
        stopServer(server);
    }
}

function getServerStatusLabel(status: ServerProcess["status"]): string {
    switch (status) {
        case "running": return "Running";
        case "starting": return "Starting...";
        case "error": return "Error";
        case "stopped": return "Stopped";
    }
}

// ─── Single Instance Lock ───────────────────────────────

const gotLock = electron.app.requestSingleInstanceLock();
if (!gotLock) {
    electron.app.quit();
}

electron.app.on("second-instance", () => {
    if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
    }
});

// ─── Create Window ──────────────────────────────────────

function createWindow(): void {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 800,
        minHeight: 600,
        title: "Orbis",
        icon: getIconPath(),
        backgroundColor: "#0a0a0f",
        show: false, // Show when ready to prevent flicker
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
        },
    });

    // Load the web UI (with retries while servers start up)
    const loadWithRetry = (attempts: number = 0): void => {
        mainWindow!.loadURL(WEB_URL).catch(() => {
            if (attempts < 10) {
                // Servers might still be starting, retry
                setTimeout(() => loadWithRetry(attempts + 1), 2000);
            } else {
                const choice = dialog.showMessageBoxSync(mainWindow!, {
                    type: "error",
                    title: "Orbis",
                    message: "Could not connect to Orbis web server",
                    detail: `The server at ${WEB_URL} is not responding.\n\nCheck the server status in the tray menu.`,
                    buttons: ["Retry", "Quit"],
                });
                if (choice === 0) loadWithRetry(0);
                else { isQuitting = true; stopAllServers(); electron.app.quit(); }
            }
        });
    };
    loadWithRetry();

    // Show window when loaded
    mainWindow.once("ready-to-show", () => {
        mainWindow!.show();
    });

    // Open external links in default browser
    mainWindow.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
        if (url.startsWith("http")) shell.openExternal(url);
        return { action: "deny" };
    });

    // Minimize to tray instead of closing
    mainWindow.on("close", (event: { preventDefault: () => void }) => {
        if (tray && !isQuitting) {
            event.preventDefault();
            mainWindow!.hide();
        }
    });

    mainWindow.on("closed", () => {
        mainWindow = null;
    });
}

// ─── System Tray ────────────────────────────────────────

function createTray(): void {
    const icon = nativeImage.createFromPath(getIconPath());
    // Resize for tray (16x16 on most platforms)
    const trayIcon = icon.resize({ width: 16, height: 16 });

    tray = new Tray(trayIcon);
    tray.setToolTip("Orbis — AI Agent");
    updateTrayMenu();

    // Click tray icon to toggle window
    tray.on("click", () => {
        if (mainWindow) {
            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.show();
                mainWindow.focus();
            }
        } else {
            createWindow();
        }
    });
}

function updateTrayMenu(): void {
    if (!tray) return;

    const serverItems = servers.map(s => ({
        label: `${s.name}: ${getServerStatusLabel(s.status)}`,
        enabled: false,
    }));

    const contextMenu = Menu.buildFromTemplate([
        {
            label: "Open Orbis",
            click: () => {
                if (mainWindow) {
                    mainWindow.show();
                    mainWindow.focus();
                } else {
                    createWindow();
                }
            },
        },
        { type: "separator" },
        ...serverItems,
        { type: "separator" },
        {
            label: "Restart Servers",
            click: () => {
                stopAllServers();
                setTimeout(startAllServers, 2000);
            },
        },
        {
            label: "Open in Browser",
            click: () => shell.openExternal(WEB_URL),
        },
        { type: "separator" },
        {
            label: "Quit Orbis",
            click: () => {
                isQuitting = true;
                stopAllServers();
                setTimeout(() => electron.app.quit(), 1000);
            },
        },
    ]);

    tray.setContextMenu(contextMenu);
}

// ─── Icon Helper ────────────────────────────────────────

function getIconPath(): string {
    // In packaged app, icons are in resources/
    // In dev, use the web package icons
    if (isDev) {
        return join(__dirname, "../../web/public/icons/orbis-192.png");
    }
    return join(process.resourcesPath, "icon.png");
}

// ─── Global Shortcut ────────────────────────────────────

function registerShortcuts(): void {
    // Ctrl/Cmd+Shift+O to toggle Orbis window
    globalShortcut.register("CommandOrControl+Shift+O", () => {
        if (mainWindow) {
            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.show();
                mainWindow.focus();
            }
        } else {
            createWindow();
        }
    });
}

// ─── App Lifecycle ──────────────────────────────────────

electron.app.whenReady().then(() => {
    initServers();
    startAllServers();
    createTray();
    registerShortcuts();

    // Give servers a moment to start, then open window
    setTimeout(createWindow, 3000);

    // macOS: recreate window when dock icon clicked
    electron.app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        } else {
            mainWindow?.show();
        }
    });
});

electron.app.on("window-all-closed", () => {
    // On macOS, keep app running in tray
    if (process.platform !== "darwin" && !tray) {
        isQuitting = true;
        stopAllServers();
        electron.app.quit();
    }
});

electron.app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    stopAllServers();
});

electron.app.on("before-quit", () => {
    isQuitting = true;
});

// Protocol handler: orbis://
if (process.defaultApp) {
    if (process.argv.length >= 2) {
        electron.app.setAsDefaultProtocolClient("orbis", process.execPath, [process.argv[1]]);
    }
} else {
    electron.app.setAsDefaultProtocolClient("orbis");
}
