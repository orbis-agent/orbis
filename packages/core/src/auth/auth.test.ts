import { describe, it, expect, vi, beforeEach } from "vitest";
import { verifyAccessToken, requireAuth } from "./auth.js";
import type { Response, NextFunction } from "express";
import type { AuthenticatedRequest } from "./auth.js";

// Note: signJwt/verifyJwt use process.env.JWT_SECRET at module load.
// We test the exported public API (verifyAccessToken, requireAuth).

describe("verifyAccessToken", () => {
    it("returns null for empty string", () => {
        expect(verifyAccessToken("")).toBeNull();
    });

    it("returns null for malformed token", () => {
        expect(verifyAccessToken("not.a.valid.jwt")).toBeNull();
    });

    it("returns null for random garbage", () => {
        expect(verifyAccessToken("abc123")).toBeNull();
    });
});

describe("requireAuth middleware", () => {
    let mockReq: Partial<AuthenticatedRequest>;
    let mockRes: Partial<Response>;
    let mockNext: NextFunction;
    let statusFn: ReturnType<typeof vi.fn>;
    let jsonFn: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        jsonFn = vi.fn();
        statusFn = vi.fn().mockReturnValue({ json: jsonFn });
        mockReq = { headers: {} };
        mockRes = { status: statusFn } as unknown as Partial<Response>;
        mockNext = vi.fn();
    });

    it("rejects request without Authorization header", () => {
        requireAuth(mockReq as AuthenticatedRequest, mockRes as Response, mockNext);
        expect(statusFn).toHaveBeenCalledWith(401);
        expect(jsonFn).toHaveBeenCalledWith(
            expect.objectContaining({ error: expect.stringContaining("Missing") }),
        );
        expect(mockNext).not.toHaveBeenCalled();
    });

    it("rejects request with non-Bearer header", () => {
        mockReq.headers = { authorization: "Basic abc123" };
        requireAuth(mockReq as AuthenticatedRequest, mockRes as Response, mockNext);
        expect(statusFn).toHaveBeenCalledWith(401);
        expect(mockNext).not.toHaveBeenCalled();
    });

    it("rejects request with invalid Bearer token", () => {
        mockReq.headers = { authorization: "Bearer invalid-token-here" };
        requireAuth(mockReq as AuthenticatedRequest, mockRes as Response, mockNext);
        expect(statusFn).toHaveBeenCalledWith(401);
        expect(mockNext).not.toHaveBeenCalled();
    });
});
