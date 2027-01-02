import type { ClientDiscovery, GrantType, SchemaClient } from "@better-auth/oauth-provider";
import { WALLET_SCOPE } from "@aastar/better-auth-airaccount";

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

export const PILOTHOUSE_CLOUD_CONSOLE_CLIENT_ID = "pilothouse-cloud-console";
/** Default web callback of the Pilothouse Cloud console; override with PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS (comma separated). */
export const PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URI = "https://cloud-console.idoris.ai/auth/callback";
/**
 * RP-Initiated Logout target. Registered as `postLogoutRedirectUris`.
 * Not a code callback, so it is not passed through {@link resolveWebRedirectUris}.
 */
export const PILOTHOUSE_CLOUD_CONSOLE_POST_LOGOUT_REDIRECT_URI = "https://cloud-console.idoris.ai/";
/**
 * The iDoris member center (my.idoris.ai) is another Pilothouse web site and
 * signs in through this same client: one web client for the Pilothouse web
 * sites, so its callback is a second default redirect URI and its home page
 * a second logout target.
 */
export const PILOTHOUSE_MY_REDIRECT_URI = "https://my.idoris.ai/auth/callback";
export const PILOTHOUSE_MY_POST_LOGOUT_REDIRECT_URI = "https://my.idoris.ai/";

export const AIRACCOUNT_DEMO_CLIENT_ID = "airaccount-demo-web";
/** Default web callback of the AirAccount demo client; override with AIRACCOUNT_DEMO_REDIRECT_URIS (comma separated). */
export const AIRACCOUNT_DEMO_REDIRECT_URI = "https://demo.aastar.io/api/auth/callback/airaccount";
const WEB_CALLBACK_PATH = "/auth/callback";
/**
 * Where a site's own Better Auth receives the code when it signs in through
 * Passport with genericOAuth (provider id "airaccount"): the core
 * `callback/:id` route under the default basePath.
 */
export const BETTER_AUTH_AIRACCOUNT_CALLBACK_PATH = "/api/auth/callback/airaccount";

const DISCOVERY_ID = "idoris-first-party";

/** Env vars the first-party client table reads its redirect URIs from. */
export type FirstPartyEnv = Partial<Record<
  "PILOTHOUSE_REDIRECT_URI" | "COMMUNITY_TOWN_REDIRECT_URIS" | "PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS" | "AIRACCOUNT_DEMO_REDIRECT_URIS" | "AIRACCOUNT" | "ENVIRONMENT",
  string
>>;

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
export function resolveWebRedirectUris(
  raw: string | undefined,
  fallback: string | readonly string[],
  name: string,
  paths: readonly string[] = [WEB_CALLBACK_PATH],
): string[] {
  const list = raw?.trim() ? raw.split(",").map((item) => item.trim()) : typeof fallback === "string" ? [fallback] : [...fallback];
  const fail = (item: string): never => {
    throw new Error(
      `${name} must be comma-separated https://<host>{${paths.join("|")}} URLs (http only for 127.0.0.1/localhost), got entry: ${item || "(empty)"}`,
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
    if (!paths.includes(url.pathname)) fail(item);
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

export function resolvePilothouseCloudConsoleRedirectUris(raw?: string): string[] {
  return resolveWebRedirectUris(
    raw,
    [PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URI, PILOTHOUSE_MY_REDIRECT_URI],
    "PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS",
  );
}

export function resolveAirAccountDemoRedirectUris(raw?: string): string[] {
  // The demo client is a site that runs Better Auth itself, so its callback is
  // Better Auth's genericOAuth route; /auth/callback stays valid for sites that
  // handle the code themselves.
  return resolveWebRedirectUris(raw, AIRACCOUNT_DEMO_REDIRECT_URI, "AIRACCOUNT_DEMO_REDIRECT_URIS", [
    WEB_CALLBACK_PATH,
    BETTER_AUTH_AIRACCOUNT_CALLBACK_PATH,
  ]);
}

/** One row of the first-party client table. Add a new client by adding a row. */
export interface FirstPartyClientSpec {
  clientId: string;
  name: string;
  /** `native` = custom-scheme app callback, `web` = https browser callback. */
  kind: "native" | "web";
  /** Reads and validates this client's redirect URIs from the environment (throws if invalid). */
  redirectUris: (env: FirstPartyEnv) => string[];
  /** Scopes used for both client discovery and registration checks. */
  scopes: string[];
  /**
   * Defaults to authorization_code + refresh_token. oauth-provider still
   * treats a client that lists authorization_code as allowed to use the
   * refresh_token grant; omitting offline_access is what stops issuance.
   */
  grantTypes?: GrantType[];
  /** Exact RP-Initiated Logout targets (`postLogoutRedirectUris`). */
  postLogoutRedirectUris?: string[];
  /** Required for `/oauth2/end-session` to accept this client. */
  enableEndSession?: boolean;
  /** Where the app starts a sign-in; defaults to the origin of its callback. */
  signInUrl?: string;
  /** When true the row is only registered while AIRACCOUNT=on (AirAccount-gated clients). */
  requiresAirAccount?: boolean;
}

export const FIRST_PARTY_CLIENTS: readonly FirstPartyClientSpec[] = [
  {
    clientId: PILOTHOUSE_CLIENT_ID,
    name: "Pilothouse (macOS)",
    kind: "native",
    scopes: ["openid", "offline_access"],
    redirectUris: (env) => [resolvePilothouseRedirectUri(env.PILOTHOUSE_REDIRECT_URI)],
  },
  {
    clientId: COMMUNITY_TOWN_CLIENT_ID,
    name: "Community Town",
    kind: "web",
    scopes: ["openid", "offline_access"],
    redirectUris: (env) => resolveCommunityTownRedirectUris(env.COMMUNITY_TOWN_REDIRECT_URIS),
  },
  {
    clientId: "nextstop-web",
    name: "NextStop",
    kind: "web",
    scopes: ["openid", "email"],
    grantTypes: ["authorization_code"],
    redirectUris: (env) => env.ENVIRONMENT === "local"
      ? ["http://127.0.0.1:8801/auth/callback"]
      : ["https://nextstop.im/auth/callback"],
  },
  {
    clientId: "eduai-web",
    name: "EDUAI",
    kind: "web",
    scopes: ["openid", "email"],
    grantTypes: ["authorization_code"],
    postLogoutRedirectUris: ["https://edu.idoris.ai/saas/"],
    enableEndSession: true,
    signInUrl: "https://edu.idoris.ai/api/auth/passport/start?return=%2Fsaas%2Fteacher",
    redirectUris: (env) => env.ENVIRONMENT === "local"
      ? ["https://edu.idoris.ai/auth/callback", "http://127.0.0.1:3088/auth/callback"]
      : ["https://edu.idoris.ai/auth/callback"],
  },
  {
    // The gate in front of the staff-only sites; each site checks the email domain itself.
    clientId: "idoris-subsites-web",
    name: "iDoris internal sites",
    kind: "web",
    scopes: ["openid", "email"],
    grantTypes: ["authorization_code"],
    redirectUris: () => [
      "https://e.idoris.ai/auth/callback",
      "https://cloud.idoris.ai/auth/callback",
      "https://agent24.idoris.ai/auth/callback",
    ],
  },
  {
    // The site's Worker serves its callback at /api/auth/callback, not /auth/callback.
    clientId: "life-mentor-web",
    name: "Life Mentor",
    kind: "web",
    scopes: ["openid", "offline_access", "email"],
    redirectUris: (env) => env.ENVIRONMENT === "local"
      ? ["https://mentor.idoris.ai/api/auth/callback", "http://localhost:3200/api/auth/callback", "http://127.0.0.1:3200/api/auth/callback"]
      : ["https://mentor.idoris.ai/api/auth/callback"],
  },
  {
    clientId: "life-mentor-macos",
    name: "Life Mentor (macOS)",
    kind: "native",
    scopes: ["openid", "offline_access", "email"],
    redirectUris: () => ["ai.idoris.lifementor:/callback"],
  },
  {
    clientId: PILOTHOUSE_CLOUD_CONSOLE_CLIENT_ID,
    name: "Pilothouse Cloud Console",
    kind: "web",
    // offline_access is what causes a refresh token to be minted.
    // profile stays unregistered. email is the OIDC email scope.
    scopes: ["openid", "email"],
    grantTypes: ["authorization_code"],
    postLogoutRedirectUris: [PILOTHOUSE_CLOUD_CONSOLE_POST_LOGOUT_REDIRECT_URI, PILOTHOUSE_MY_POST_LOGOUT_REDIRECT_URI],
    enableEndSession: true,
    redirectUris: (env) => resolvePilothouseCloudConsoleRedirectUris(env.PILOTHOUSE_CLOUD_CONSOLE_REDIRECT_URIS),
  },
  {
    clientId: AIRACCOUNT_DEMO_CLIENT_ID,
    name: "AirAccount Demo (web)",
    kind: "web",
    redirectUris: (env) => resolveAirAccountDemoRedirectUris(env.AIRACCOUNT_DEMO_REDIRECT_URIS),
    // Public client like every first-party web client (PKCE S256, no secret);
    // the wallet scope is what carries the AirAccount on-chain claims.
    scopes: ["openid", WALLET_SCOPE],
    requiresAirAccount: true,
  },
];

/** A table row with its redirect URIs resolved. */
export interface ResolvedFirstPartyClient {
  spec: FirstPartyClientSpec;
  redirectUris: string[];
}

/** Resolves (and validates) every row; throws at startup on any invalid configuration. */
export function resolveFirstPartyClients(env: FirstPartyEnv = {}): ResolvedFirstPartyClient[] {
  return FIRST_PARTY_CLIENTS
    .filter((spec) => !spec.requiresAirAccount || env.AIRACCOUNT === "on")
    .map((spec) => ({ spec, redirectUris: spec.redirectUris(env) }));
}

/**
 * Where an expired sign-in or consent page sends the user to start again. Its
 * query can no longer be trusted, so the address comes from the client table.
 * Null when the client is unknown or a native app.
 */
export function restartUrl(env: FirstPartyEnv, query: URLSearchParams): string | null {
  const client = resolveFirstPartyClients(env).find(({ spec }) => spec.clientId === query.get("client_id"));
  const redirectUri = query.get("redirect_uri");
  if (!client || client.spec.kind !== "web" || !redirectUri || !client.redirectUris.includes(redirectUri)) return null;
  return client.spec.signInUrl ?? `${new URL(redirectUri).origin}/`;
}

function schemaClient({ spec, redirectUris }: ResolvedFirstPartyClient): AnySchemaClient {
  return {
    clientId: spec.clientId,
    // Public clients: no secret, PKCE S256 enforced, consent required.
    clientSecret: undefined,
    name: spec.name,
    redirectUris,
    scopes: spec.scopes,
    grantTypes: spec.grantTypes ? [...spec.grantTypes] : ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    applicationType: spec.kind,
    tokenEndpointAuthMethod: "none",
    subjectType: "public",
    requirePKCE: true,
    skipConsent: false,
    disabled: false,
    ...(spec.postLogoutRedirectUris ? { postLogoutRedirectUris: [...spec.postLogoutRedirectUris] } : {}),
    ...(spec.enableEndSession ? { enableEndSession: true } : {}),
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

// The provider passes the stored client to its owning discovery, or rejects
// the client if that discovery is absent. Never synthesize or revive a client.
export const COMMUNITY_DISCOVERY_ID = "community-applications";

export function createCommunityClientDiscovery(db: D1Database): ClientDiscovery {
  return {
    id: COMMUNITY_DISCOVERY_ID,
    matches: (clientId) => clientId.startsWith("community-"),
    async resolve(_ctx, clientId, existing) {
      if (existing?.clientId !== clientId || existing.clientDiscoveryId !== COMMUNITY_DISCOVERY_ID) return null;
      // The adapter INSERT can commit before the reviewer finishes approval.
      const approved = await db.prepare(
        "SELECT 1 FROM communityApplication WHERE clientId = ?1 AND status = 'approved'",
      ).bind(clientId).first();
      return approved ? existing : null;
    },
  };
}
