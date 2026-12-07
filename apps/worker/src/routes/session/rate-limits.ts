const EMAIL_RATE_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_RATE_MAX = 10;
const NOSTR_REGISTER_RATE_WINDOW_MS = 60 * 60 * 1000;
export const NOSTR_REGISTER_RATE_MAX = 10;

export async function checkEmailAndIpRateLimit(env: Env, ip: string, email: string): Promise<number | null> {
  try {
    const ipStub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`auth-code-ip:${ip}`));
    const ipHit = await ipStub.hit(EMAIL_RATE_MAX, EMAIL_RATE_WINDOW_MS);
    if (ipHit.limited) return ipHit.resetSeconds;

    const emailStub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`auth-code-email:${email}`));
    const emailHit = await emailStub.hit(EMAIL_RATE_MAX, EMAIL_RATE_WINDOW_MS);
    if (emailHit.limited) return emailHit.resetSeconds;
  } catch (error) {
    console.error("auth code rate limiter unavailable, allowing request", { error });
  }
  return null;
}

/** Caps how many new Nostr accounts one IP can create, since any valid key may now register. */
export async function checkNostrRegisterRateLimit(env: Env, ip: string): Promise<number | null> {
  try {
    const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`nostr-register-ip:${ip}`));
    const hit = await stub.hit(NOSTR_REGISTER_RATE_MAX, NOSTR_REGISTER_RATE_WINDOW_MS);
    if (hit.limited) return hit.resetSeconds;
  } catch (error) {
    console.error("nostr registration rate limiter unavailable, allowing request", { error });
  }
  return null;
}
