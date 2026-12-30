import { AUTH_PATH, airAccountEnabled, brandName, createAuth, enabledSocialProviders, passkeySignInEnabled, type Env } from "./auth.ts";
import { BRAND_LOGO_PATH, DORIS_MASCOT_PATH, brandLogo, logoResponse } from "./brand-assets.ts";
import { communities } from "./communities.ts";
import { connect } from "./connect.ts";
import { listedSites, verifiedClient } from "./community-applications.ts";
import { homePage } from "./home.ts";
import { airAccountPage, consentPage, languageOf, passkeySetupPage, passkeysPage, signInPage } from "./pages.ts";
import { restartUrl } from "./trusted-clients.ts";

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // Before createAuth: the connector relay must not depend on sign-in settings.
    if (url.pathname.startsWith("/connect/")) return connect(request, env);
    // A fresh auth instance per request: a module-level cache would bind the
    // first request's ExecutionContext (and env object) for the worker's
    // whole lifetime.
    const auth = createAuth(env, request);
    // The AirAccount surfaces exist only while AIRACCOUNT=on; with the switch
    // off (or unset) they 404 exactly as before.
    const airaccount = airAccountEnabled(env);
    // Fingerprint / Face ID sign-in and its two pages; off, they 404 too.
    const passkey = passkeySignInEnabled(env);
    const brand = brandName(env);
    if (url.pathname === "/sign-in") return signInPage(request, airaccount, brand, enabledSocialProviders(env), restartUrl(env, url.searchParams), passkey);
    if (request.method === "GET" && url.pathname === DORIS_MASCOT_PATH) {
      const doris = brandLogo("iDoris");
      if (!doris) return new Response("Not found", { status: 404 });
      return new Response(doris, {
        headers: { "Content-Type": "image/webp", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" },
      });
    }
    if (request.method === "GET" && url.pathname === BRAND_LOGO_PATH) {
      return logoResponse(brand) ?? new Response("Not found", { status: 404 });
    }
    if (url.pathname === "/airaccount" && airaccount) return airAccountPage(request, brand);
    if (url.pathname === "/consent") return consentPage(request, brand, airaccount, restartUrl(env, url.searchParams), passkey);
    if (url.pathname === "/passkey-setup" && passkey) return passkeySetupPage(request, brand, restartUrl(env, url.searchParams));
    if (url.pathname === "/passkeys" && passkey) return passkeysPage(request, brand);
    if (airaccount) {
      if (request.method === "GET" && url.pathname === "/") {
        const [sites, verified] = await Promise.all([
          listedSites(env, languageOf(request)), verifiedClient(env, url.searchParams.get("client_id")),
        ]);
        return homePage(request, brand, sites, brand === "AAStar" ? BRAND_LOGO_PATH : null, env.ENVIRONMENT, verified);
      }
      if (url.pathname === "/apply" || url.pathname.startsWith("/apply/") || url.pathname === "/admin/communities" || url.pathname.startsWith("/admin/communities/")) {
        return communities(request, env, auth);
      }
    }
    // The oauth-provider plugin serves the issuer metadata from its onRequest
    // hook at the issuer root (issuer has no path), not under basePath.
    if (url.pathname === "/.well-known/openid-configuration" ||
        url.pathname === "/.well-known/oauth-authorization-server") {
      return auth.handler(request);
    }
    if (url.pathname === AUTH_PATH || url.pathname.startsWith(`${AUTH_PATH}/`)) {
      return auth.handler(request);
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
