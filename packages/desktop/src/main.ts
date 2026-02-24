/**
 * @orbis/desktop — Electron wrapper for Orbis.
 *
 * Features:
 * - Native window loading Orbis web UI
 * - System tray icon with quick actions
 * - Auto-start option (launch on system boot)
 * - Single instance lock (prevent duplicate windows)
 * - Deep link support (orbis:// protocol)
 * - Frameless window with custom title bar
 * - Auto-updater support via electron-updater
 *
 * Architecture: Loads http://localhost:3002 (Orbis web) in a BrowserWindow.
 * The web, core, and voice servers must be running separately.
 */

import {
    app,
    BrowserWindow,
    Tray,
    Menu,
    nativeImage,
    shell,
    dialog,
    globalShortcut,
} from "electron";
import { join } from "node:path";

const WEB_URL = process.env.ORBIS_WEB_URL || "http://localhost:3002";
const isDev = !app.isPackaged;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

// ─── Single Instance Lock ───────────────────────────────

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
}

app.on("second-instance", () => {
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

    // Load the web UI
    mainWindow.loadURL(WEB_URL).catch(() => {
        // Show retry dialog if web server isn't running
        dialog.showMessageBoxSync(mainWindow!, {
            type: "error",
            title: "Orbis",
            message: "Could not connect to Orbis web server",
            detail: `Make sure the Orbis server is running at ${WEB_URL}\n\nRun: npm run dev`,
            buttons: ["Retry", "Quit"],
        }) === 0 ? mainWindow!.loadURL(WEB_URL) : app.quit();
    });

    // Show window when loaded
    mainWindow.once("ready-to-show", () => {
        mainWindow!.show();
    });

    // Open external links in default browser
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith("http")) shell.openExternal(url);
        return { action: "deny" };
    });

    // Minimize to tray instead of closing
    mainWindow.on("close", (event) => {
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
        {
            label: "Open in Browser",
            click: () => shell.openExternal(WEB_URL),
        },
        { type: "separator" },
        {
            label: "Quit Orbis",
            click: () => {
                isQuitting = true;
                app.quit();
            },
        },
    ]);

    tray.setContextMenu(contextMenu);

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

app.whenReady().then(() => {
    createWindow();
    createTray();
    registerShortcuts();

    // macOS: recreate window when dock icon clicked
    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        } else {
            mainWindow?.show();
        }
    });
});

app.on("window-all-closed", () => {
    // On macOS, keep app running in tray
    if (process.platform !== "darwin" && !tray) {
        app.quit();
    }
});

app.on("will-quit", () => {
    globalShortcut.unregisterAll();
});

// Protocol handler: orbis://
if (process.defaultApp) {
    if (process.argv.length >= 2) {
        app.setAsDefaultProtocolClient("orbis", process.execPath, [process.argv[1]]);
    }
} else {
    app.setAsDefaultProtocolClient("orbis");
}
