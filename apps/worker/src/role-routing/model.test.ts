import { describe, expect, it, vi } from "vitest";
import type { RoleCard } from "@bitig/core";
import { createRoleModelAsker } from "./model";

const ROLES: RoleCard[] = [
  { slug: "project-manager", name: "Project Manager", description: "Plans work.", capabilities: ["planning"] },
  {
    slug: "junior-web-developer",
    name: "Junior Web Developer",
    description: "Edits code.",
    capabilities: ["code-edit"],
  },
];

const TASK = { projectId: "BIT", labels: ["frontend"], title: "Fix the button", description: "Colour is wrong." };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** The JSON body the router received on its first request. */
function sentBody(fetchFn: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown {
  const init = fetchFn.mock.calls[0]?.[1] as { readonly body?: unknown } | undefined;
  if (typeof init?.body !== "string") throw new Error("the router request body was not a JSON string");
  return JSON.parse(init.body) as unknown;
}

function askerWith(
  fetchFn: typeof fetch,
  apiStyle: "cloudflare-run" | "openai" | "cloudflare-clef",
  model = "@cf/cloudflare/clef-flash",
) {
  return createRoleModelAsker({
    config: { baseUrl: "https://router.example.com/ai", model, apiToken: "token", apiStyle },
    task: TASK,
    fetchFn,
  });
}

describe("createRoleModelAsker", () => {
  it("reads a cloudflare-run answer and sends role cards with a JSON schema limited to the slugs", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        jsonResponse({ result: { response: { role: "junior-web-developer", confidence: 0.9, reason: "UI fix." } } }),
      ),
    );
    const outcome = await askerWith(fetchFn, "cloudflare-run", "@cf/meta/llama")(ROLES);

    expect(outcome).toEqual({
      ok: true,
      answer: { role: "junior-web-developer", confidence: 0.9, reason: "UI fix." },
    });
    const sent = sentBody(fetchFn);
    expect(sent).toMatchObject({
      response_format: { json_schema: { properties: { role: { enum: ["project-manager", "junior-web-developer"] } } } },
    });
    expect(JSON.stringify(sent)).toContain("Junior Web Developer");
    expect(JSON.stringify(sent)).not.toContain("systemPrompt");
  });

  it("reads an OpenAI-style answer whose content is a JSON string", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        jsonResponse({
          choices: [{ message: { content: '{"role":"project-manager","confidence":0.7,"reason":"Planning."}' } }],
        }),
      ),
    );
    const outcome = await askerWith(fetchFn, "openai", "gpt-router")(ROLES);
    expect(outcome).toEqual({ ok: true, answer: { role: "project-manager", confidence: 0.7, reason: "Planning." } });
  });

  it("sends one Clef choice question over the role slugs and reads its answer", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        jsonResponse({
          result: {
            answers: {
              role: {
                type: "choice",
                choice: "junior-web-developer",
                confidence: 0.82,
                probabilities: { "junior-web-developer": 0.82, "project-manager": 0.18 },
              },
            },
          },
        }),
      ),
    );
    const outcome = await askerWith(fetchFn, "cloudflare-clef")(ROLES);

    expect(outcome).toEqual({
      ok: true,
      answer: {
        role: "junior-web-developer",
        confidence: 0.82,
        reason: 'Clef chose "junior-web-developer" (82% probability).',
      },
    });
    expect(sentBody(fetchFn)).toMatchObject({
      model: "clef-flash",
      questions: {
        role: {
          criteria: {
            "project-manager": "Project Manager: Plans work.",
            "junior-web-developer": "Junior Web Developer: Edits code.",
          },
        },
      },
    });
  });

  it("refuses a Clef answer for a role that is not a card", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse({ answers: { role: { type: "choice", choice: "ghost", confidence: 0.99 } } })),
    );
    expect(await askerWith(fetchFn, "cloudflare-clef")(ROLES)).toEqual({ ok: false, reason: "invalid answer" });
  });

  it("reports the HTTP status without the response body", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response("secret echo", { status: 503 })));
    expect(await askerWith(fetchFn, "openai", "gpt-router")(ROLES)).toEqual({ ok: false, reason: "http 503" });
  });

  it("reports a timeout distinctly from a network error", async () => {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    const timedOut = askerWith(
      vi.fn<typeof fetch>(() => Promise.reject(timeout)),
      "openai",
      "gpt-router",
    );
    const broken = askerWith(
      vi.fn<typeof fetch>(() => Promise.reject(new TypeError("fetch failed"))),
      "openai",
      "gpt-router",
    );

    expect(await timedOut(ROLES)).toEqual({ ok: false, reason: "timeout" });
    expect(await broken(ROLES)).toEqual({ ok: false, reason: "network error" });
  });

  it("does not call the router when there are fewer roles than a Clef choice needs", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    expect(await askerWith(fetchFn, "cloudflare-clef")(ROLES.slice(0, 1))).toEqual({
      ok: false,
      reason: "not enough roles to choose from",
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
