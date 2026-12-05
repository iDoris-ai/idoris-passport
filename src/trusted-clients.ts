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
export const PILOTHOUSE_REDIRECT_URI = "dev.pilothouse.passport:/callback";

const DISCOVERY_ID = "idoris-first-party";

function pilothouseClient(): AnySchemaClient {
  return {
    clientId: PILOTHOUSE_CLIENT_ID,
    // Public client: no secret, PKCE S256 enforced, consent required.
    clientSecret: undefined,
    name: "Pilothouse (macOS)",
    redirectUris: [PILOTHOUSE_REDIRECT_URI],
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

export const firstPartyClientDiscovery: ClientDiscovery = {
  id: DISCOVERY_ID,
  matches: (clientId) => clientId === PILOTHOUSE_CLIENT_ID,
  async resolve(ctx: ResolveCtx, clientId: string, existing: AnySchemaClient | null) {
    const record = pilothouseClient();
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
    } catch {
      // Lost a creation race: the row exists now, which is all we need.
    }
    return row;
  },
};
