import { AUTH_PATH, createAuth, type Env } from "./auth.ts";
import { consentPage, signInPage } from "./pages.ts";

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    // A fresh auth instance per request: a module-level cache would bind the
    // first request's ExecutionContext (and env object) for the worker's
    // whole lifetime.
    const auth = createAuth(env);
    const url = new URL(request.url);
    if (url.pathname === "/sign-in") return signInPage(request);
    if (url.pathname === "/consent") return consentPage(request);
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
