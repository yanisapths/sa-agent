import { clearAllConnections } from "@/features/connections/store";
import { clearGateway } from "@/features/gateway/credential-store";
import { supabase } from "@/lib/supabase";

export const AGENT_API =
  process.env.NEXT_PUBLIC_AGENT_API ?? "http://localhost:5001";

const EXPIRED = "Your session expired. Sign in again.";
const NOT_INVITED = "Your email is not on the invite list.";

/** Local `next dev` only. Production builds drop this branch, so the token is not in the bundle. */
export function devTokenBypass(): boolean {
  return process.env.NODE_ENV === "development" && Boolean(process.env.NEXT_PUBLIC_VAULT_TOKEN);
}

async function devVaultToken(): Promise<string | null> {
  if (process.env.NODE_ENV !== "development") return null;
  return process.env.NEXT_PUBLIC_VAULT_TOKEN || null;
}

export async function authHeaders(init?: HeadersInit): Promise<Headers> {
  const headers = new Headers(init);
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token ?? (await devVaultToken());
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

export function userFacingApiError(err: unknown, fallback: string): string {
  if (err instanceof Error && isTerminalApiMessage(err.message)) return err.message;
  if (err instanceof Error) return `${fallback}: ${err.message}`;
  return fallback;
}

function isTerminalApiMessage(message: string): boolean {
  return (
    message === EXPIRED ||
    message === NOT_INVITED ||
    message.startsWith("Too many requests, try again in ")
  );
}

export async function revokeAndSignOut(): Promise<void> {
  try {
    const headers = await authHeaders();
    await fetch(`${AGENT_API}/v1/auth/revoke`, { method: "POST", headers });
  } catch {
    // Revocation is best effort. This browser still drops the session.
  }
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Continue clearing credentials held in this browser.
  }
  try {
    await clearAllConnections();
    await clearGateway();
  } catch {
    // Storage may already be empty.
  }
  if (typeof window !== "undefined") window.location.assign("/login");
}

let signingOut = false;

/** Local sign-out only. Connections stay so a shared machine is not the concern here. */
export async function signOutLocal(reason: "expired" | "invited"): Promise<void> {
  if (signingOut || typeof window === "undefined") return;
  signingOut = true;
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // The browser session is cleared on the next navigation anyway.
  }
  const query = reason === "expired" ? "reason=expired" : "reason=invited";
  window.location.assign(`/login?${query}`);
}

async function errorText(res: Response): Promise<string> {
  try {
    const json = (await res.clone().json()) as { error?: unknown };
    return typeof json.error === "string" ? json.error : "";
  } catch {
    return "";
  }
}

/**
 * One place for 401, 403, and 429. A 401 without a re-auth header refreshes
 * the Supabase session once. 429 is never retried.
 */
export async function authorizedFetch(
  url: string,
  init: RequestInit = {},
  retried = false,
): Promise<Response> {
  const headers = await authHeaders(init.headers);
  const res = await fetch(url, {
    ...init,
    headers,
    cache: init.cache ?? "no-store",
  });

  if (res.status === 429) {
    const retry = Number(res.headers.get("Retry-After"));
    const seconds = Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : 1;
    throw new Error(`Too many requests, try again in ${seconds} s`);
  }

  if (res.status === 403 && /not invited/i.test(await errorText(res))) {
    await signOutLocal("invited");
    throw new Error(NOT_INVITED);
  }

  const reauth = res.headers.get("X-Reauth-Required") === "true";
  const { data } = await supabase.auth.getSession();
  const signedIn = Boolean(data.session);

  if (res.status === 401 && signedIn && !reauth && !retried) {
    const refreshed = await supabase.auth.refreshSession();
    if (!refreshed.error && refreshed.data.session) {
      return authorizedFetch(url, init, true);
    }
    await signOutLocal("expired");
    throw new Error(EXPIRED);
  }

  if (res.status === 401 && (reauth || (signedIn && retried))) {
    await signOutLocal("expired");
    throw new Error(EXPIRED);
  }

  return res;
}
