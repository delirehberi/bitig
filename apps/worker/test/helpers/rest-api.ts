import { exports } from "cloudflare:workers";
import { TEST_AUTH_HEADER } from "../constants";

export const BASE_URL = "https://bitig.test";

export function apiRequest(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Authorization")) {
    headers.set("Authorization", TEST_AUTH_HEADER);
  }
  return exports.default.fetch(new Request(`${BASE_URL}${path}`, { ...init, headers }));
}
