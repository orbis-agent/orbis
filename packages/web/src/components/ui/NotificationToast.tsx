/**
 * NotificationToast — Real-time push notification display.
 *
 * Shows toast notifications that slide in from the top-right corner.
 * Auto-dismisses after 8 seconds. Click to dismiss immediately.
 */

import React, { useEffect, useRef } from "react";
import type { PushNotification } from "../../hooks/useAgent.js";

interface NotificationToastProps {
    notifications: PushNotification[];
    onDismiss: (id: string) => void;
}

const SEVERITY_COLORS: Record<string, { bg: string; border: string; icon: string }> = {
    info: { bg: "#0d1117", border: "#1f6feb", icon: "\u2139\ufe0f" },
    success: { bg: "#0d1117", border: "#238636", icon: "\u2705" },
    warning: { bg: "#0d1117", border: "#d29922", icon: "\u26a0\ufe0f" },
    critical: { bg: "#0d1117", border: "#f85149", icon: "\ud83d\udea8" },
};

export function NotificationToast({ notifications, onDismiss }: NotificationToastProps) {
    if (notifications.length === 0) return null;

    // Show max 5 at once
    const visible = notifications.slice(0, 5);

    return (
        <div style={{
            position: "fixed",
            top: 16,
            right: 16,
            zIndex: 9999,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxWidth: 380,
            pointerEvents: "none",
        }}>
            {visible.map((n, i) => (
                <ToastItem
                    key={n.id}
                    notification={n}
                    index={i}
                    onDismiss={onDismiss}
                />
            ))}
        </div>
    );
}

function ToastItem({
    notification,
    index,
    onDismiss,
}: {
    notification: PushNotification;
    index: number;
    onDismiss: (id: string) => void;
}) {
    const timerRef = useRef<ReturnType<typeof setTimeout>>();
    const colors = SEVERITY_COLORS[notification.severity] || SEVERITY_COLORS.info;

    // Auto-dismiss after 8 seconds
    useEffect(() => {
        timerRef.current = setTimeout(() => {
            onDismiss(notification.id);
        }, 8000);

        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, [notification.id, onDismiss]);

    return (
        <div
            onClick={() => onDismiss(notification.id)}
            style={{
                background: colors.bg,
                border: `1px solid ${colors.border}`,
                borderRadius: 10,
                padding: "12px 16px",
                cursor: "pointer",
                pointerEvents: "auto",
                animation: `slideIn 0.3s ease-out ${index * 0.05}s both`,
                boxShadow: `0 4px 20px rgba(0,0,0,0.4), 0 0 1px ${colors.border}`,
                backdropFilter: "blur(10px)",
            }}
        >
            <div style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
            }}>
                <span style={{ fontSize: 16, lineHeight: 1 }}>{colors.icon}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                        color: "#e6edf3",
                        fontSize: 13,
                        fontWeight: 600,
                        marginBottom: 2,
                    }}>
                        {notification.title}
                    </div>
                    <div style={{
                        color: "#8b949e",
                        fontSize: 12,
                        lineHeight: 1.4,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        display: "-webkit-box",
                        WebkitLineClamp: 3,
                        WebkitBoxOrient: "vertical",
                    }}>
                        {notification.body}
                    </div>
                </div>
                <span style={{
                    color: "#484f58",
                    fontSize: 14,
                    lineHeight: 1,
                    marginLeft: 4,
                }}>&times;</span>
            </div>

            <style>{`
                @keyframes slideIn {
                    from { transform: translateX(100%); opacity: 0; }
                    to { transform: translateX(0); opacity: 1; }
                }
            `}</style>
        </div>
    );
}
