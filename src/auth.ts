import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP, jwt } from "better-auth/plugins";
import { oauthProvider } from "@better-auth/oauth-provider";
import { sendResendEmail } from "./email/resend.ts";
import { createFirstPartyClientDiscovery, isLoopbackHttpRedirect, resolveFirstPartyClients } from "./trusted-clients.ts";

export const AUTH_PATH = "/api/auth";
export const SEND_OTP_PATH = "/email-otp/send-verification-otp";
export const SIGN_IN_OTP_PATH = "/sign-in/email-otp";

export interface Env {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  MAIL_FROM: string;
  ENVIRONMENT: string;
  RESEND_API_KEY?: string;
  /** Local testing only: a loopback URL that captures mail instead of Resend. */
  RESEND_API_URL?: string;
  /** Native-app callback of the Pilothouse client; defaults to dev.pilothouse.passport:/callback. */
  PILOTHOUSE_REDIRECT_URI?: string;
  /** Comma-separated web callbacks of Community Town; defaults to https://town.aastar.io/auth/callback. */
  COMMUNITY_TOWN_REDIRECT_URIS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
}

/**
 * Social providers are configured purely from env vars; with none set the
 * object is empty and no social button is offered. Add a provider here when
 * its credentials arrive.
 */
export function socialProviders(env: Env) {
  const providers: NonNullable<BetterAuthOptions["socialProviders"]> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    providers.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    providers.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  }
  return providers;
}

/**
 * The Better Auth options for this service. `database` is attached by
 * {@link createAuth}; the migration generator calls this without one so the
 * plan compiles as a fresh SQLite/D1 schema.
 */
export function authOptions(env: Pick<Env, "BETTER_AUTH_URL" | "BETTER_AUTH_SECRET" | "MAIL_FROM" | "RESEND_API_KEY" | "RESEND_API_URL"> & Partial<Env>): BetterAuthOptions {
  const issuer = env.BETTER_AUTH_URL.replace(/\/+$/, "");
  return {
    secret: env.BETTER_AUTH_SECRET,
    baseURL: issuer,
    basePath: AUTH_PATH,
    // Warn and above only: debug/info would log request details (OTP codes,
    // tokens, cookies must never be logged).
    logger: { level: "warn" },
    emailAndPassword: { enabled: false },
    socialProviders: socialProviders(env as Env),
    rateLimit: {
      enabled: true,
      storage: "database",
      // Local e2e runs drive many OTP sign-ins through one server; relax the
      // strict default windows only in the local environment. Production
      // keeps the email-otp plugin's own rules, which override these paths:
      // /email-otp/send-verification-otp and /sign-in/email-otp are both
      // limited to 3 requests per 60 seconds.
      ...(env.ENVIRONMENT === "local" ? {
        customRules: {
          "/email-otp/send-verification-otp": { window: 60, max: 100 },
          "/sign-in/email-otp": { window: 10, max: 100 },
        },
      } : {}),
    },
    hooks: {
      before: createAuthMiddleware(async (request) => {
        // The only OTP purpose this service offers is signing in.
        if (request.path !== SEND_OTP_PATH) return;
        const email = normalizeEmail(request.body?.email);
        if (!email) throw new APIError("BAD_REQUEST", { code: "INVALID_EMAIL", message: "Invalid email" });
        if (request.body?.type !== "sign-in") {
          throw new APIError("BAD_REQUEST", { code: "UNSUPPORTED_OTP_TYPE", message: "Only sign-in codes are supported" });
        }
        return { context: { body: { ...request.body, email } } };
      }),
    },
    plugins: [
      jwt({
        // EdDSA (Ed25519) is the plugin's default key pair; the issuer is what
        // the OIDC discovery document and every id_token carry.
        jwt: { issuer },
      }),
      oauthProvider({
        loginPage: `${issuer}/sign-in`,
        consentPage: `${issuer}/consent`,
        allowDynamicClientRegistration: false,
        // Local development of web clients: http://127.0.0.1 / localhost callbacks.
        // Only when ENVIRONMENT is exactly "local" (like the rate-limit relaxation
        // above): production, an unset or misspelled ENVIRONMENT all refuse it.
        allowInsecureRedirectUri: env.ENVIRONMENT === "local" ? isLoopbackHttpRedirect : () => false,
        // Only the code-declared first-party clients may exist: every
        // session-authenticated client mutation (create / update / delete /
        // rotate / list / read) is denied through the official privileges hook.
        clientPrivileges: () => false,
        // The provider never grants identity claims beyond openid, nor any
        // scope beyond offline access.
        scopes: ["openid", "offline_access"],
        extensions: [{ clientDiscovery: createFirstPartyClientDiscovery(resolveFirstPartyClients(env)) }],
      }),
      emailOTP({
        otpLength: 6,
        expiresIn: 10 * 60,
        allowedAttempts: 5,
        storeOTP: "hashed",
        disableSignUp: false,
        async sendVerificationOTP({ email, otp, type }, request) {
          if (type !== "sign-in") return;
          // A failed send must fail the request: the OTP is already stored, so
          // answering success would tell the user a code was sent that never
          // arrived. (This runs inline: no backgroundTasks handler is set, so
          // a throw here propagates to a 500 on the send endpoint.)
          if (!env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not configured; cannot send the sign-in code");
          const headers = request?.headers;
          const language = headers?.get("x-idoris-language") === "zh" ? "zh"
            : (headers?.get("accept-language") ?? "").toLowerCase().startsWith("zh") ? "zh" : "en";
          const result = await sendResendEmail({
            apiKey: env.RESEND_API_KEY,
            from: env.MAIL_FROM,
            to: email,
            subject: language === "zh" ? "你的 iDoris 登录验证码" : "Your iDoris sign-in code",
            text: language === "zh"
              ? `你的 iDoris 登录验证码是 ${otp}，10 分钟内有效。如果不是你本人操作，请忽略此邮件。`
              : `Your iDoris sign-in code is ${otp}. It expires in 10 minutes. If you did not request it, ignore this email.`,
            tag: "idoris_sign_in_otp",
            endpoint: env.RESEND_API_URL,
          });
          if (!result.ok) throw new Error(`Failed to send the sign-in code email: ${result.error}`);
        },
      }),
    ],
    disabledPaths: [
      "/email-otp/request-password-reset",
      "/forget-password/email-otp",
      "/email-otp/reset-password",
      "/email-otp/change-email",
      "/email-otp/verify-email",
    ],
  };
}

export function createAuth(env: Env) {
  // Startup guards: a missing/blank secret or one shorter than 32 characters
  // must fail loudly (Better Auth only warns about short secrets), and an
  // invalid PILOTHOUSE_REDIRECT_URI throws inside authOptions below.
  if (!env.BETTER_AUTH_SECRET?.trim() || env.BETTER_AUTH_SECRET.trim().length < 32) {
    throw new Error("BETTER_AUTH_SECRET is required and must be at least 32 characters of random data");
  }
  const options = authOptions(env);
  return betterAuth({
    ...options,
    database: env.DB,
    advanced: {
      ...options.advanced,
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      // No backgroundTasks handler on purpose: with one set, Better Auth runs
      // the OTP email send detached and swallows its errors, so a failed send
      // could not fail the send-verification-otp request. Awaiting the send
      // inline keeps mail failures visible to the caller.
    },
  } as BetterAuthOptions);
}
