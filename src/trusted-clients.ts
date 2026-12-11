import type { ClientDiscovery, SchemaClient } from "@better-auth/oauth-provider";

type ResolveCtx = Parameters<ClientDiscovery["resolve"]>[0];
type AnySchemaClient = SchemaClient<any>;

/**
 * First-party OAuth clients of iDoris, declared in code instead of the
 * dynamic-registration endpoint. Better Auth resolves them through the
 * official `clientDiscovery` extension of the oauth-provider plugin: the
 * host asks each discovery in order and uses the first record returned.
 *
 * On first resolution the record is persisted into the `oauthClient` table
 * through Better Auth's own database adapter, so the client is visible in D1
 * and every later lookup finds the stored row (which this discovery then
 * owns and refreshes in memory).
 */

export const PILOTHOUSE_CLIENT_ID = "pilothouse-macos";
/** Default native callback of the Pilothouse macOS app; override with PILOTHOUSE_REDIRECT_URI. */
export const PILOTHOUSE_REDIRECT_URI = "dev.pilothouse.passport:/callback";

export const COMMUNITY_TOWN_CLIENT_ID = "community-town-web";
/** Default web callback of Community Town; override with COMMUNITY_TOWN_REDIRECT_URIS (comma separated). */
export const COMMUNITY_TOWN_REDIRECT_URI = "https://town.aastar.io/auth/callback";
const WEB_CALLBACK_PATH = "/auth/callback";

const DISCOVERY_ID = "idoris-first-party";

/** Env vars the first-party client table reads its redirect URIs from. */
export type FirstPartyEnv = Partial<Record<"PILOTHOUSE_REDIRECT_URI" | "COMMUNITY_TOWN_REDIRECT_URIS", string>>;

/**
 * Validates a native-app callback URI and returns it. Only native callbacks
 * are accepted: a reverse-domain scheme (e.g. `dev.pilothouse.passport`)
 * followed by exactly `:/callback` with no host, credentials, query or
 * fragment. Anything else throws, so a bad PILOTHOUSE_REDIRECT_URI fails at
 * startup instead of silently registering an unusable or attacker-controlled
 * callback.
 */
export function resolvePilothouseRedirectUri(raw?: string): string {
  const value = raw?.trim() || PILOTHOUSE_REDIRECT_URI;
  const fail = (): never => {
    throw new Error(
      `PILOTHOUSE_REDIRECT_URI must be a native callback of the form <reverse-domain scheme>:/callback (e.g. ${PILOTHOUSE_REDIRECT_URI}), got: ${raw ?? "(empty)"}`,
    );
  };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    fail();
  }
  const scheme = url!.protocol.replace(/:$/, "");
  // Reverse-domain scheme: starts with a letter, contains at least one dot.
  if (!/^[a-z][a-z0-9+.-]*\.[a-z0-9+.-]+$/i.test(scheme)) fail();
  if (url!.host || url!.username || url!.password) fail();
  if (url!.pathname !== "/callback" || url!.search || url!.hash) fail();
  if (url!.href !== value) fail();
  return value;
}

/**
 * Validates the web callbacks (comma separated) of a web client and returns
 * them. Each entry must be `https://<host>/auth/callback`; plain `http:` is
 * accepted only for the loopback hosts `127.0.0.1` and `localhost` (local
 * development). No credentials, query or fragment, and the entry must equal
 * its normalized form. Any invalid entry throws at startup.
 */
export function resolveWebRedirectUris(raw: string | undefined, fallback: string, name: string): string[] {
  const list = raw?.trim() ? raw.split(",").map((item) => item.trim()) : [fallback];
  const fail = (item: string): never => {
    throw new Error(
      `${name} must be comma-separated https://<host>${WEB_CALLBACK_PATH} URLs (http only for 127.0.0.1/localhost), got entry: ${item || "(empty)"}`,
    );
  };
  for (const item of list) {
    let url: URL;
    try {
      url = new URL(item);
    } catch {
      return fail(item);
    }
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) fail(item);
    if (url.pathname !== WEB_CALLBACK_PATH) fail(item);
    // includes(): a bare trailing "?" or "#" leaves search/hash empty but stays in href
    if (url.username || url.password || url.search || url.hash || item.includes("?") || item.includes("#")) fail(item);
    if (url.href !== item) fail(item);
  }
  return [...new Set(list)];
}

/**
 * Policy for oauth-provider's `allowInsecureRedirectUri`: plain http only on
 * the exact loopback hosts, for local development of web clients (the
 * provider otherwise rejects http and loopback for `web` clients). Registered
 * redirect URIs are still compared exactly, so this widens nothing by itself.
 */
export function isLoopbackHttpRedirect(url: URL): boolean {
  return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
}

export function resolveCommunityTownRedirectUris(raw?: string): string[] {
  return resolveWebRedirectUris(raw, COMMUNITY_TOWN_REDIRECT_URI, "COMMUNITY_TOWN_REDIRECT_URIS");
}

/** One row of the first-party client table. Add a new client by adding a row. */
export interface FirstPartyClientSpec {
  clientId: string;
  name: string;
  /** `native` = custom-scheme app callback, `web` = https browser callback. */
  kind: "native" | "web";
  /** Reads and validates this client's redirect URIs from the environment (throws if invalid). */
  redirectUris: (env: FirstPartyEnv) => string[];
}

export const FIRST_PARTY_CLIENTS: readonly FirstPartyClientSpec[] = [
  {
    clientId: PILOTHOUSE_CLIENT_ID,
    name: "Pilothouse (macOS)",
    kind: "native",
    redirectUris: (env) => [resolvePilothouseRedirectUri(env.PILOTHOUSE_REDIRECT_URI)],
  },
  {
    clientId: COMMUNITY_TOWN_CLIENT_ID,
    name: "Community Town",
    kind: "web",
    redirectUris: (env) => resolveCommunityTownRedirectUris(env.COMMUNITY_TOWN_REDIRECT_URIS),
  },
];

/** A table row with its redirect URIs resolved. */
export interface ResolvedFirstPartyClient {
  spec: FirstPartyClientSpec;
  redirectUris: string[];
}

/** Resolves (and validates) every row; throws at startup on any invalid configuration. */
export function resolveFirstPartyClients(env: FirstPartyEnv = {}): ResolvedFirstPartyClient[] {
  return FIRST_PARTY_CLIENTS.map((spec) => ({ spec, redirectUris: spec.redirectUris(env) }));
}

function schemaClient({ spec, redirectUris }: ResolvedFirstPartyClient): AnySchemaClient {
  return {
    clientId: spec.clientId,
    // Public clients: no secret, PKCE S256 enforced, consent required.
    clientSecret: undefined,
    name: spec.name,
    redirectUris,
    scopes: ["openid", "offline_access"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    applicationType: spec.kind,
    tokenEndpointAuthMethod: "none",
    subjectType: "public",
    requirePKCE: true,
    skipConsent: false,
    disabled: false,
  };
}

export function createFirstPartyClientDiscovery(clients: ResolvedFirstPartyClient[]): ClientDiscovery {
  const byId = new Map(clients.map((client) => [client.spec.clientId, client]));
  return {
    id: DISCOVERY_ID,
    matches: (clientId) => byId.has(clientId),
    async resolve(ctx: ResolveCtx, clientId: string, existing: AnySchemaClient | null) {
      const entry = byId.get(clientId);
      if (!entry) return null;
      const record = schemaClient(entry);
      if (existing) {
        // The stored row is owned by this discovery; keep the code definition
        // authoritative for the in-memory record without rewriting the row.
        return { ...existing, ...record, clientDiscoveryId: DISCOVERY_ID };
      }
      const now = new Date();
      const row = { ...record, clientDiscoveryId: DISCOVERY_ID, createdAt: now, updatedAt: now };
      try {
        await ctx.context.adapter.create({
          model: "oauthClient",
          data: row as unknown as Record<string, unknown>,
        });
      } catch (error) {
        // Lost a creation race: the row exists now, which is all we need.
        // Anything else is a real persistence failure and must be visible.
        console.error("first-party client discovery: failed to persist oauthClient row:", error);
      }
      return row;
    },
  };
}

/** Discovery with the default callbacks; prefer {@link createFirstPartyClientDiscovery}. */
export const firstPartyClientDiscovery: ClientDiscovery = createFirstPartyClientDiscovery(resolveFirstPartyClients());
