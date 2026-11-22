import { describe, expect, it, vi } from "vitest";
import { BUILD_INFO_PATH, BuildInfoError, fetchBuildInfo } from "./build-info";

const VALID_BODY = {
  version: "0.1.0+8a3e339988.build-1",
  commit: "8a3e3399885dd2c46376e8046bcf1cd3d86c1850",
  dirty: false,
  buildId: "build-1",
  builtAt: "2026-11-20T18:00:00.000Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("fetchBuildInfo", () => {
  it("returns the build identity from the version endpoint", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(VALID_BODY));

    await expect(fetchBuildInfo(new AbortController().signal, fetchImpl)).resolves.toEqual(VALID_BODY);
    expect(fetchImpl).toHaveBeenCalledWith(BUILD_INFO_PATH, expect.anything());
  });

  it("rejects a non-2xx response", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({}, 500));

    await expect(fetchBuildInfo(new AbortController().signal, fetchImpl)).rejects.toThrow(
      new BuildInfoError("worker answered 500"),
    );
  });

  it("rejects a body with the wrong shape", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ version: "0.1.0" }));

    await expect(fetchBuildInfo(new AbortController().signal, fetchImpl)).rejects.toBeInstanceOf(BuildInfoError);
  });

  it("rejects a dirty flag that is not a boolean", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ...VALID_BODY, dirty: "no" }));

    await expect(fetchBuildInfo(new AbortController().signal, fetchImpl)).rejects.toBeInstanceOf(BuildInfoError);
  });

  it("rejects an unreadable body", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("not json", { status: 200 }));

    await expect(fetchBuildInfo(new AbortController().signal, fetchImpl)).rejects.toBeInstanceOf(BuildInfoError);
  });

  it("wraps a network failure in BuildInfoError", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(fetchBuildInfo(new AbortController().signal, fetchImpl)).rejects.toBeInstanceOf(BuildInfoError);
  });

  it("lets the caller's own cancellation propagate untouched", async () => {
    const controller = new AbortController();
    const abortError = new DOMException("aborted", "AbortError");
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(() => {
      controller.abort();
      return Promise.reject(abortError);
    });

    await expect(fetchBuildInfo(controller.signal, fetchImpl)).rejects.toBe(abortError);
  });
});
