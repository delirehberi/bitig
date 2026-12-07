import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  MCP_TOKEN_LIST_LIMIT,
  type CreatedMcpToken,
  type CreateMcpTokenInput,
  type McpTokenMetadata,
} from "@bitig/core";
import { trackEvent } from "../services/analytics";
import { createMcpToken, listMcpTokens, revokeMcpToken } from "../services/mcp-tokens";

const STATUS_REFRESH_MS = 30_000;

function abortActive(mutation: RefObject<AbortController | null>): void {
  mutation.current?.abort();
}

function useMcpTokenLifecycle(mutation: RefObject<AbortController | null>) {
  const [now, setNow] = useState(Date.now);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, STATUS_REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      mounted.current = false;
      abortActive(mutation);
    };
  }, [mutation]);

  return { now, mounted };
}

function useMcpTokenList(
  setError: Dispatch<SetStateAction<string | null>>,
  mutation: RefObject<AbortController | null>,
) {
  const [tokens, setTokens] = useState<McpTokenMetadata[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listMcpTokens(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setTokens(result);
        setIsLoading(false);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "Could not load MCP tokens.");
        setIsLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [revision, setError]);

  const refresh = useCallback(() => {
    if (mutation.current !== null) return;
    setError(null);
    setIsLoading(true);
    setRevision((current) => current + 1);
  }, [mutation, setError]);

  return { tokens, setTokens, isLoading, refresh };
}

interface MutationContext {
  readonly mutation: RefObject<AbortController | null>;
  readonly setIsPending: Dispatch<SetStateAction<boolean>>;
  readonly setError: Dispatch<SetStateAction<string | null>>;
  readonly setNotice: Dispatch<SetStateAction<string | null>>;
}

async function runTokenMutation(
  ctx: MutationContext,
  fallbackMessage: string,
  action: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  if (ctx.mutation.current !== null) return;
  const controller = new AbortController();
  ctx.mutation.current = controller;
  ctx.setIsPending(true);
  ctx.setError(null);
  ctx.setNotice(null);
  try {
    await action(controller.signal);
  } catch (reason) {
    if (!controller.signal.aborted) {
      ctx.setError(reason instanceof Error ? reason.message : fallbackMessage);
    }
  } finally {
    if (!controller.signal.aborted) ctx.setIsPending(false);
    ctx.mutation.current = null;
  }
}

function useTokenMutations(
  ctx: MutationContext & {
    readonly setTokens: Dispatch<SetStateAction<McpTokenMetadata[]>>;
    readonly setCreated: Dispatch<SetStateAction<CreatedMcpToken | null>>;
  },
) {
  const { mutation, setIsPending, setError, setNotice, setTokens, setCreated } = ctx;

  const create = useCallback(
    async (input: CreateMcpTokenInput) => {
      if (mutation.current !== null) return;
      setCreated(null);
      await runTokenMutation(
        { mutation, setIsPending, setError, setNotice },
        "Could not create token. Reload the list before retrying.",
        async (signal) => {
          const result = await createMcpToken(input, signal);
          if (signal.aborted) return;
          trackEvent("mcp_token_created");
          setCreated(result);
          setTokens((current) => [result.credential, ...current].slice(0, MCP_TOKEN_LIST_LIMIT));
        },
      );
    },
    [mutation, setCreated, setError, setIsPending, setNotice, setTokens],
  );

  const revoke = useCallback(
    async (id: string) => {
      await runTokenMutation(
        { mutation, setIsPending, setError, setNotice },
        "Could not revoke token. Reload the list to verify its status.",
        async (signal) => {
          const result = await revokeMcpToken(id, signal);
          if (signal.aborted) return;
          setTokens((current) => current.map((token) => (token.id === id ? result : token)));
          setCreated((current) => (current?.credential.id === id ? null : current));
          setNotice(`Revoked token for ${result.label}. Other clients are unchanged.`);
        },
      );
    },
    [mutation, setCreated, setError, setIsPending, setNotice, setTokens],
  );

  return { create, revoke };
}

export function useMcpTokens() {
  const [created, setCreated] = useState<CreatedMcpToken | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const { now, mounted } = useMcpTokenLifecycle(mutation);
  const { tokens, setTokens, isLoading, refresh } = useMcpTokenList(setError, mutation);
  const { create, revoke } = useTokenMutations({ mutation, setIsPending, setError, setNotice, setTokens, setCreated });

  const copy = useCallback(async () => {
    if (created === null) return;
    try {
      await navigator.clipboard.writeText(created.token);
      if (mounted.current) setNotice("Token copied. Store it securely; it cannot be shown again.");
    } catch {
      if (mounted.current) setError("Clipboard access failed. Select the revealed token and copy it manually.");
    }
  }, [created, mounted]);

  const dismiss = useCallback(() => {
    setCreated(null);
    setNotice(null);
  }, []);
  return { tokens, created, isLoading, isPending, error, notice, now, refresh, create, revoke, copy, dismiss };
}
