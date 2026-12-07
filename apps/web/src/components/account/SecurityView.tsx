import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../../auth/useAuth";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import {
  listMySessions,
  listMyTokens,
  revokeMySession,
  revokeMyToken,
  revokeOtherSessions,
  type AccessTokenItem,
  type SessionDeviceInfo,
} from "../../services/multi-user";
import { ActiveSessionsSection } from "./ActiveSessionsSection";
import { PersonalAccessTokensSection } from "./PersonalAccessTokensSection";

function useLoadedSecurityData() {
  const [sessions, setSessions] = useState<SessionDeviceInfo[]>([]);
  const [tokens, setTokens] = useState<AccessTokenItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [sessList, tokList] = await Promise.all([listMySessions(), listMyTokens()]);
      setSessions(sessList);
      setTokens(tokList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load sessions and tokens");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([listMySessions(), listMyTokens()]).then(
      ([sessList, tokList]) => {
        if (!active) return;
        setSessions(sessList);
        setTokens(tokList);
        setLoading(false);
      },
      (err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load sessions and tokens");
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  return { sessions, setSessions, tokens, setTokens, loading, error, setError, loadData };
}

function useSecurityActions(data: ReturnType<typeof useLoadedSecurityData>) {
  async function revokeToken(id: string) {
    try {
      await revokeMyToken(id);
      data.setTokens((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      data.setError(err instanceof Error ? err.message : "Could not revoke token");
    }
  }

  async function revokeSession(id: string) {
    try {
      await revokeMySession(id);
      data.setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      data.setError(err instanceof Error ? err.message : "Could not revoke session");
    }
  }

  async function signOutOthers() {
    try {
      await revokeOtherSessions();
      await data.loadData();
    } catch (err) {
      data.setError(err instanceof Error ? err.message : "Could not sign out other sessions");
    }
  }

  return { revokeToken, revokeSession, signOutOthers };
}

export function SecurityView() {
  const { memberships, currentOrg } = useAuth();
  const data = useLoadedSecurityData();
  const actions = useSecurityActions(data);
  const defaultOrgId = currentOrg?.id ?? memberships[0]?.organisation.id ?? "";

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="m-0 font-display text-2xl font-bold text-ink">Sessions & API Tokens</h1>
          <p className="m-0 mt-1 text-sm text-ink-3">
            Manage active browser sessions and personal access tokens for MCP and REST API clients.
          </p>
        </div>
        <Link
          href={hrefFor({ name: "profile" })}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
        >
          Back to profile
        </Link>
      </div>
      {data.error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {data.error}
        </div>
      )}
      <PersonalAccessTokensSection
        memberships={memberships}
        defaultOrgId={defaultOrgId}
        tokens={data.tokens}
        loading={data.loading}
        onTokenCreated={(credential) => {
          data.setTokens((prev) => [credential, ...prev]);
        }}
        onRevokeToken={(id) => void actions.revokeToken(id)}
        onError={data.setError}
      />
      <ActiveSessionsSection
        sessions={data.sessions}
        loading={data.loading}
        onRevokeSession={(id) => void actions.revokeSession(id)}
        onRevokeOtherSessions={() => void actions.signOutOthers()}
      />
    </div>
  );
}
