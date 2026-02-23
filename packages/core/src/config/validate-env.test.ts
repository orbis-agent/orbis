import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { validateEnv } from "./validate-env.js";

describe("validateEnv", () => {
    const originalEnv = process.env;
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    beforeEach(() => {
        process.env = { ...originalEnv };
        exitSpy.mockClear();
        consoleErrorSpy.mockClear();
        consoleWarnSpy.mockClear();
        consoleLogSpy.mockClear();
    });

    afterEach(() => {
        process.env = originalEnv;
    });

    it("exits with code 1 when LLM_PROVIDER is missing", () => {
        delete process.env.LLM_PROVIDER;
        validateEnv();
        expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it("exits with code 1 for invalid LLM_PROVIDER value", () => {
        process.env.LLM_PROVIDER = "invalid-provider";
        validateEnv();
        expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it("exits with code 1 when anthropic provider lacks API key", () => {
        process.env.LLM_PROVIDER = "anthropic";
        delete process.env.ANTHROPIC_API_KEY;
        validateEnv();
        expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it("exits with code 1 when openai provider lacks API key", () => {
        process.env.LLM_PROVIDER = "openai";
        delete process.env.OPENAI_API_KEY;
        validateEnv();
        expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it("passes validation with valid anthropic config", () => {
        process.env.LLM_PROVIDER = "anthropic";
        process.env.ANTHROPIC_API_KEY = "sk-test-123";
        process.env.JWT_SECRET = "test-secret";
        process.env.DATABASE_URL = "postgres://localhost:5432/orbis";
        process.env.NODE_ENV = "test";
        validateEnv();
        expect(exitSpy).not.toHaveBeenCalled();
    });

    it("does not require API key for ollama provider", () => {
        process.env.LLM_PROVIDER = "ollama";
        process.env.JWT_SECRET = "test-secret";
        process.env.DATABASE_URL = "postgres://localhost:5432/orbis";
        process.env.NODE_ENV = "test";
        validateEnv();
        expect(exitSpy).not.toHaveBeenCalled();
    });

    it("warns when JWT_SECRET is not set", () => {
        process.env.LLM_PROVIDER = "ollama";
        delete process.env.JWT_SECRET;
        process.env.DATABASE_URL = "postgres://localhost:5432/orbis";
        process.env.NODE_ENV = "test";
        validateEnv();
        expect(exitSpy).not.toHaveBeenCalled();
        expect(consoleWarnSpy).toHaveBeenCalled();
    });

    it("warns when DATABASE_URL is not set", () => {
        process.env.LLM_PROVIDER = "ollama";
        process.env.JWT_SECRET = "test-secret";
        delete process.env.DATABASE_URL;
        process.env.NODE_ENV = "test";
        validateEnv();
        expect(exitSpy).not.toHaveBeenCalled();
        expect(consoleWarnSpy).toHaveBeenCalled();
    });
});
