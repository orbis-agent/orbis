/**
 * Structured logger for Orbis — powered by pino.
 *
 * Usage:
 *   import { logger } from "./logger.js";
 *   logger.info("Server started");
 *   logger.info({ port: 3000 }, "Server started");
 *   logger.error({ err }, "Failed to connect");
 *
 * Child loggers for subsystems:
 *   const log = logger.child({ module: "scheduler" });
 *   log.info("Heartbeat");
 */

import pino from "pino";

const isDev = process.env.NODE_ENV !== "production";

export const logger = pino({
    level: process.env.LOG_LEVEL || (isDev ? "debug" : "info"),
    transport: isDev
        ? {
              target: "pino/file",
              options: { destination: 1 }, // stdout
          }
        : undefined,
    formatters: {
        level(label) {
            return { level: label };
        },
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    base: { service: "orbis-core" },
});

export type Logger = pino.Logger;
