export interface T3CloudflareAccessCredentials {
  readonly clientId?: string | undefined;
  readonly clientSecret?: string | undefined;
}

/**
 * Wraps `fetch` to attach Cloudflare Access Service Token headers (`CF-Access-Client-Id`
 * and `CF-Access-Client-Secret`) when both credentials are configured on the Worker.
 */
export function createT3Fetch(
  baseFetch: typeof fetch = fetch,
  cfAccess?: T3CloudflareAccessCredentials,
): typeof fetch {
  const clientId = cfAccess?.clientId?.trim() ?? "";
  const clientSecret = cfAccess?.clientSecret?.trim() ?? "";
  if (!clientId || !clientSecret) {
    return baseFetch;
  }

  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    if (init?.headers) {
      const initHeaders = new Headers(init.headers);
      initHeaders.forEach((value, key) => {
        headers.set(key, value);
      });
    }
    headers.set("CF-Access-Client-Id", clientId);
    headers.set("CF-Access-Client-Secret", clientSecret);

    if (input instanceof Request) {
      return baseFetch(new Request(input, { ...init, headers }));
    }
    return baseFetch(input, { ...init, headers });
  };
}

export function isCloudflareAccessLoginRedirect(response: Response): boolean {
  const location = response.headers.get("location") ?? "";
  if (location.includes("/cdn-cgi/access/login")) {
    return true;
  }
  const wwwAuth = response.headers.get("www-authenticate") ?? "";
  if (wwwAuth.toLowerCase().includes("cloudflare-access")) {
    return true;
  }
  if (response.redirected && response.url.includes("/cdn-cgi/access/login")) {
    return true;
  }
  return false;
}
