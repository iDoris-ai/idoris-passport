// When to offer passkey setup after a sign-in (PASSKEY_SIGN_IN=on), and the
// cookie that remembers which users this browser no longer needs to ask.
import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint, createAuthMiddleware, isAPIError, sessionMiddleware } from "better-auth/api";
import { getOAuthProviderState } from "@better-auth/oauth-provider";

export const PASSKEY_SIGN_IN_PATH = "/airaccount/sign-in/verify";
const PASSKEY_REGISTER_PATH = "/airaccount/register/verify";
/** Only a sign-in this recent is followed by the setup page. */
const JUST_SIGNED_IN_MS = 2 * 60 * 1000;

/**
 * Short hashes of the users already asked in this browser, newest first. It
 * only suppresses a prompt, so it is not a security control.
 */
export const PROMPT_COOKIE = "idoris_passkey_asked";
const MAX_USERS = 5;

async function userMark(userId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId)));
  return [...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readMarks(headers: Headers | undefined): string[] {
  const value = headers?.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${PROMPT_COOKIE}=`))?.slice(PROMPT_COOKIE.length + 1) ?? "";
  return value.split(".").filter((mark) => /^[0-9a-f]{16}$/.test(mark));
}

/** oauth-provider's postLogin.shouldRedirect: true puts /passkey-setup before the app. */
export async function shouldOfferPasskey(
  { headers, user, session, isContinuation }: {
    headers: Headers; user: { id: string }; session: { createdAt: Date }; isContinuation: boolean;
  },
  requestPath: string,
): Promise<boolean> {
  if (isContinuation || requestPath.endsWith(PASSKEY_SIGN_IN_PATH)) return false;
  if (!(Date.now() - new Date(session.createdAt).getTime() < JUST_SIGNED_IN_MS)) return false;
  // A redirect here would turn prompt=none into interaction_required. The
  // provider's own state covers GET and form POST authorization requests.
  const prompt = new URLSearchParams((await getOAuthProviderState())?.query).get("prompt");
  if (prompt?.split(" ").includes("none")) return false;
  return !readMarks(headers).includes(await userMark(user.id));
}

/** Sets the cookie after a passkey was added or used, and when the user skips. */
export function passkeyPrompt(secure: boolean): BetterAuthPlugin {
  type CookieContext = {
    headers?: Headers;
    setCookie: (name: string, value: string, options: {
      httpOnly: boolean; sameSite: "lax"; secure: boolean; path: string; maxAge: number;
    }) => unknown;
  };
  async function remember(ctx: CookieContext, userId: string) {
    const mark = await userMark(userId);
    const marks = [mark, ...readMarks(ctx.headers).filter((other) => other !== mark)].slice(0, MAX_USERS);
    ctx.setCookie(PROMPT_COOKIE, marks.join("."), {
      httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 365 * 24 * 60 * 60,
    });
  }
  return {
    id: "passkey-prompt",
    endpoints: {
      // Better Auth's origin check covers this POST: it always carries a cookie.
      skipPasskeySetup: createAuthEndpoint("/passkey-setup/skip", { method: "POST", use: [sessionMiddleware] }, async (ctx) => {
        await remember(ctx, ctx.context.session.user.id);
        return ctx.json({ status: true });
      }),
    },
    hooks: {
      after: [{
        matcher: (ctx) => ctx.path === PASSKEY_SIGN_IN_PATH || ctx.path === PASSKEY_REGISTER_PATH,
        handler: createAuthMiddleware(async (ctx) => {
          if (isAPIError(ctx.context.returned)) return;
          const session = ctx.path === PASSKEY_SIGN_IN_PATH ? ctx.context.newSession : ctx.context.session;
          if (session) await remember(ctx, session.user.id);
        }),
      }],
    },
  };
}
