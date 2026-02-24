import type { ToolDefinition } from "@orbis/shared";

// ─── Layer 1: AppleScript (FREE) ─────────────────────────────────────────────

const desktopOpenApp: ToolDefinition = {
    name: "desktop_open_app",
    description:
        "Open (launch) an application by name on the user's Mac. " +
        "Example: 'Safari', 'Visual Studio Code', 'Finder'. " +
        "The app will be brought to the foreground.",
    category: "automation",
    riskLevel: "high",
    cost: 0,
    parameters: [
        {
            name: "app_name",
            type: "string",
            description: "The application name exactly as it appears in /Applications (e.g. 'Safari', 'Visual Studio Code', 'Google Chrome')",
            required: true,
        },
    ],
};

const desktopCloseApp: ToolDefinition = {
    name: "desktop_close_app",
    description:
        "Quit/close an application by name. This sends a graceful quit signal. " +
        "Use desktop_list_windows first to see what's running.",
    category: "automation",
    riskLevel: "high",
    cost: 0,
    parameters: [
        {
            name: "app_name",
            type: "string",
            description: "The application name to quit",
            required: true,
        },
    ],
};

const desktopListWindows: ToolDefinition = {
    name: "desktop_list_windows",
    description:
        "List all currently open applications and their windows. " +
        "Returns app names, window titles, and positions. " +
        "This is read-only and does not require user approval.",
    category: "automation",
    riskLevel: "low",
    cost: 0,
    parameters: [],
};

const desktopRunApplescript: ToolDefinition = {
    name: "desktop_run_applescript",
    description:
        "Execute an arbitrary AppleScript command. This is a powerful escape hatch " +
        "for complex automation that other tools can't handle. " +
        "CRITICAL RISK: Requires explicit user approval. " +
        "Dangerous commands (rm, sudo, shutdown, etc.) are blocked.",
    category: "automation",
    riskLevel: "critical",
    cost: 0,
    parameters: [
        {
            name: "script",
            type: "string",
            description: "The AppleScript code to execute",
            required: true,
        },
    ],
};

const desktopKeystroke: ToolDefinition = {
    name: "desktop_keystroke",
    description:
        "Send a keystroke or key combination to the frontmost application. " +
        "Can type text or send shortcuts like Cmd+S, Cmd+N, Cmd+Tab. " +
        "Use modifiers: command, option, control, shift.",
    category: "automation",
    riskLevel: "high",
    cost: 0,
    parameters: [
        {
            name: "keys",
            type: "string",
            description: "The key(s) to press. Single character for typing, or key name: 'return', 'tab', 'escape', 'space', 'delete', 'up', 'down', 'left', 'right'",
            required: true,
        },
        {
            name: "modifiers",
            type: "string",
            description: "Comma-separated modifiers: 'command', 'option', 'control', 'shift'. Example: 'command,shift' for Cmd+Shift",
            required: false,
        },
        {
            name: "text",
            type: "string",
            description: "If provided, types this full text string instead of a single keystroke. Ignores 'keys' parameter when set.",
            required: false,
        },
    ],
};

// ─── Layer 2: Direct Input (FREE) ────────────────────────────────────────────

const desktopClick: ToolDefinition = {
    name: "desktop_click",
    description:
        "Click at specific screen coordinates (x, y). " +
        "Use desktop_find_element or desktop_screenshot first to determine coordinates. " +
        "Supports single click, double click, and right click.",
    category: "automation",
    riskLevel: "high",
    cost: 0,
    parameters: [
        {
            name: "x",
            type: "number",
            description: "X coordinate (pixels from left edge of screen)",
            required: true,
        },
        {
            name: "y",
            type: "number",
            description: "Y coordinate (pixels from top edge of screen)",
            required: true,
        },
        {
            name: "click_type",
            type: "string",
            description: "Type of click to perform",
            required: false,
            default: "single",
            enum: ["single", "double", "right"],
        },
    ],
};

const desktopTypeText: ToolDefinition = {
    name: "desktop_type_text",
    description:
        "Type text at the current cursor position using keyboard simulation. " +
        "This types character by character, useful for filling forms or code editors. " +
        "For faster text entry in specific apps, prefer desktop_keystroke with the 'text' parameter.",
    category: "automation",
    riskLevel: "high",
    cost: 0,
    parameters: [
        {
            name: "text",
            type: "string",
            description: "The text to type",
            required: true,
        },
    ],
};

// ─── Layer 3: Vision (COSTLY) ────────────────────────────────────────────────

const desktopScreenshot: ToolDefinition = {
    name: "desktop_screenshot",
    description:
        "Take a screenshot of the current screen. " +
        "Returns a JPEG image. Optionally capture only a specific region. " +
        "Use this to see what's on screen before interacting with elements.",
    category: "automation",
    riskLevel: "medium",
    cost: 3,
    parameters: [
        {
            name: "region",
            type: "object",
            description: "Optional region to capture: { x, y, width, height } in pixels. Omit for full screen.",
            required: false,
        },
    ],
};

const desktopFindElement: ToolDefinition = {
    name: "desktop_find_element",
    description:
        "Take a screenshot and use Claude Vision to find a specific UI element. " +
        "Returns the center coordinates (x, y) of the element. " +
        "Use this before desktop_click to locate buttons, fields, icons, etc. " +
        "COSTLY: Uses Claude Vision API. Prefer AppleScript methods when possible.",
    category: "automation",
    riskLevel: "medium",
    cost: 5,
    parameters: [
        {
            name: "description",
            type: "string",
            description: "Natural language description of the UI element to find. Be specific: 'the blue Submit button', 'the search bar at the top', 'the X close button on the dialog'",
            required: true,
        },
    ],
};

const desktopReadScreen: ToolDefinition = {
    name: "desktop_read_screen",
    description:
        "Take a screenshot and use Claude Vision to read/analyze screen content. " +
        "Returns a text description of what's on screen. " +
        "COSTLY: Uses Claude Vision API. Prefer desktop_list_windows for app info.",
    category: "automation",
    riskLevel: "medium",
    cost: 5,
    parameters: [
        {
            name: "prompt",
            type: "string",
            description: "What to look for or extract from the screen. Example: 'Read all the text in the dialog box', 'What tabs are open in the browser?', 'Describe the current state of the IDE'",
            required: true,
        },
        {
            name: "region",
            type: "object",
            description: "Optional region to capture: { x, y, width, height }. Narrows the screenshot area for better accuracy.",
            required: false,
        },
    ],
};

export const tools: ToolDefinition[] = [
    // Layer 1 — AppleScript (FREE)
    desktopOpenApp,
    desktopCloseApp,
    desktopListWindows,
    desktopRunApplescript,
    desktopKeystroke,
    // Layer 2 — Direct Input (FREE)
    desktopClick,
    desktopTypeText,
    // Layer 3 — Vision (COSTLY)
    desktopScreenshot,
    desktopFindElement,
    desktopReadScreen,
];
