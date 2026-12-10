import { beforeEach, describe, expect, it } from "vitest";
import { registerAndVerify, req, setUp } from "./helpers/multi-user";

describe("run notification email preference", () => {
  beforeEach(setUp);

  it("is private to the signed-in account and can be turned off and on", async () => {
    const user = await registerAndVerify({
      email: "run-email-preference@bitig.test",
      username: "runemailpreference",
      displayName: "Run Email Preference",
    });
    const path = "/api/me/run-notification-email";

    const initial = await req(path, { cookie: user.cookie });
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({ enabled: true });

    const disabled = await req(path, { method: "PUT", cookie: user.cookie, bodyJson: { enabled: false } });
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toEqual({ enabled: false });
    expect(await (await req(path, { cookie: user.cookie })).json()).toEqual({ enabled: false });

    const enabled = await req(path, { method: "PUT", cookie: user.cookie, bodyJson: { enabled: true } });
    expect(await enabled.json()).toEqual({ enabled: true });
    expect((await req(path)).status).toBe(401);
  });
});
