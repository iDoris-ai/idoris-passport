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

const DISCOVERY_ID = "idoris-first-party";

/**
 * Validates a Pilothouse callback URI and returns it. Only native-app
 * callbacks are accepted: a reverse-domain scheme (e.g.
 * `dev.pilothouse.passport`) followed by exactly `:/callback` with no host,
 * credentials, query or fragment. Anything else throws, so a bad
 * PILOTHOUSE_REDIRECT_URI fails at startup instead of silently registering
 * an unusable or attacker-controlled callback.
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

function pilothouseClient(redirectUri: string): AnySchemaClient {
  return {
    clientId: PILOTHOUSE_CLIENT_ID,
    // Public client: no secret, PKCE S256 enforced, consent required.
    clientSecret: undefined,
    name: "Pilothouse (macOS)",
    redirectUris: [redirectUri],
    scopes: ["openid", "offline_access"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    applicationType: "native",
    tokenEndpointAuthMethod: "none",
    subjectType: "public",
    requirePKCE: true,
    skipConsent: false,
    disabled: false,
  };
}

export function createFirstPartyClientDiscovery(redirectUri: string): ClientDiscovery {
  return {
    id: DISCOVERY_ID,
    matches: (clientId) => clientId === PILOTHOUSE_CLIENT_ID,
    async resolve(ctx: ResolveCtx, clientId: string, existing: AnySchemaClient | null) {
      const record = pilothouseClient(redirectUri);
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

/** Discovery with the default Pilothouse callback; prefer {@link createFirstPartyClientDiscovery}. */
export const firstPartyClientDiscovery: ClientDiscovery = createFirstPartyClientDiscovery(PILOTHOUSE_REDIRECT_URI);
