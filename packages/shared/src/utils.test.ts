import { describe, it, expect } from "vitest";
import { generateId, truncate, sanitizeFilename, parseDuration } from "./utils.js";

describe("generateId", () => {
    it("generates a 12-char hex string without prefix", () => {
        const id = generateId();
        expect(id).toHaveLength(12);
        expect(id).toMatch(/^[a-f0-9]{12}$/);
    });

    it("prepends the prefix with underscore separator", () => {
        const id = generateId("usr");
        expect(id).toMatch(/^usr_[a-f0-9]{12}$/);
    });

    it("generates unique ids", () => {
        const ids = new Set(Array.from({ length: 100 }, () => generateId()));
        expect(ids.size).toBe(100);
    });
});

describe("truncate", () => {
    it("returns the original string when shorter than max", () => {
        expect(truncate("hello", 10)).toBe("hello");
    });

    it("returns the original string when equal to max", () => {
        expect(truncate("hello", 5)).toBe("hello");
    });

    it("truncates and adds ellipsis when longer than max", () => {
        expect(truncate("hello world", 8)).toBe("hello...");
    });
});

describe("sanitizeFilename", () => {
    it("replaces special characters with underscores", () => {
        expect(sanitizeFilename("my file!@#.txt")).toBe("my_file___.txt");
    });

    it("preserves allowed characters", () => {
        expect(sanitizeFilename("valid-name_01.txt")).toBe("valid-name_01.txt");
    });

    it("limits length to 200 characters", () => {
        const long = "a".repeat(300);
        expect(sanitizeFilename(long)).toHaveLength(200);
    });
});

describe("parseDuration", () => {
    it("parses milliseconds", () => {
        expect(parseDuration("500ms")).toBe(500);
    });

    it("parses seconds", () => {
        expect(parseDuration("30s")).toBe(30_000);
    });

    it("parses minutes", () => {
        expect(parseDuration("5m")).toBe(300_000);
    });

    it("parses hours", () => {
        expect(parseDuration("2h")).toBe(7_200_000);
    });

    it("throws on invalid format", () => {
        expect(() => parseDuration("abc")).toThrow("Invalid duration");
        expect(() => parseDuration("10x")).toThrow("Invalid duration");
    });
});
