import { AUTH_PATH, createAuth, type Env } from "./auth.ts";
import { consentPage, signInPage } from "./pages.ts";

let cached: { env: Env; auth: ReturnType<typeof createAuth> } | null = null;

function authFor(env: Env, ctx: ExecutionContext) {
  if (!cached || cached.env !== env) {
    cached = { env, auth: createAuth(env, ctx) };
  }
  return cached.auth;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/sign-in") return signInPage(request);
    if (url.pathname === "/consent") return consentPage(request);
    // The oauth-provider plugin serves the issuer metadata from its onRequest
    // hook at the issuer root (issuer has no path), not under basePath.
    if (url.pathname === "/.well-known/openid-configuration" ||
        url.pathname === "/.well-known/oauth-authorization-server") {
      return authFor(env, ctx).handler(request);
    }
    if (url.pathname === AUTH_PATH || url.pathname.startsWith(`${AUTH_PATH}/`)) {
      return authFor(env, ctx).handler(request);
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
