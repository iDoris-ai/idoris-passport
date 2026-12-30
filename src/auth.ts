import { betterAuth, type BetterAuthOptions } from "better-auth";
import { socialProviders as builtinSocialProviders } from "better-auth/social-providers";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP, jwt } from "better-auth/plugins";
import { oauthProvider } from "@better-auth/oauth-provider";
import { airAccount, airAccountWalletClaims, WALLET_SCOPE, type AirAccountOptions } from "@aastar/better-auth-airaccount";
import { passkeyChangedEmail, signInCodeEmail } from "./email/messages.ts";
import { sendResendEmail } from "./email/resend.ts";
import { passkeyPrompt, shouldOfferPasskey } from "./passkey.ts";
import { codeSendBlocked, consume, IP_RULES } from "./rate-limit.ts";
import { createCommunityClientDiscovery, createFirstPartyClientDiscovery, isLoopbackHttpRedirect, resolveFirstPartyClients } from "./trusted-clients.ts";

export const AUTH_PATH = "/api/auth";
export const SEND_OTP_PATH = "/email-otp/send-verification-otp";
export const SIGN_IN_OTP_PATH = "/sign-in/email-otp";

export interface Env {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  MAIL_FROM: string;
  /** Name shown on pages and in sign-in mail. Defaults to iDoris. */
  BRAND_NAME?: string;
  /** Worker secret. Comma-separated verified accounts allowed to review applications. */
  ADMIN_EMAILS?: string;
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
  /** Google web client of the connector relay (/connect/*), in another Google project than GOOGLE_CLIENT_ID. Both unset: off. */
  CONNECT_GOOGLE_CLIENT_ID?: string;
  /** Worker secret. */
  CONNECT_GOOGLE_CLIENT_SECRET?: string;
  /** AirAccount passkey sign-in is enabled only when this is exactly "on". */
  AIRACCOUNT?: string;
  /** Passkey sign-in without wallets is enabled only when this is exactly "on"; excludes AIRACCOUNT=on. */
  PASSKEY_SIGN_IN?: string;
  /** WebAuthn rpId for AirAccount; defaults to aastar.io (localhost for local tests only). */
  AIRACCOUNT_RP_ID?: string;
  /** KMS base URL; defaults to https://kms.aastar.io. */
  AIRACCOUNT_KMS_URL?: string;
  /** Optional x-api-key sent to the KMS. */
  AIRACCOUNT_KMS_API_KEY?: string;
  /** Comma-separated web callbacks of the airaccount-demo-web client; only read when AIRACCOUNT=on. */
  AIRACCOUNT_DEMO_REDIRECT_URIS?: string;
}

/** AirAccount (passkey) sign-in is enabled only when AIRACCOUNT is exactly "on". */
export function airAccountEnabled(env: Pick<Env, "AIRACCOUNT">): boolean {
  return env.AIRACCOUNT === "on";
}

/** Fingerprint / Face ID sign-in only (no wallet, KMS or community pages): PASSKEY_SIGN_IN is exactly "on". */
export function passkeySignInEnabled(env: Pick<Env, "PASSKEY_SIGN_IN">): boolean {
  return env.PASSKEY_SIGN_IN === "on";
}

/** The deployment's brand for pages and mail: BRAND_NAME, or iDoris when unset. */
export function brandName(env: Pick<Env, "BRAND_NAME">): string {
  return env.BRAND_NAME?.trim() || "iDoris";
}

function airAccountOptions(env: Partial<Env>, issuer: string) {
  const rpId = env.AIRACCOUNT_RP_ID ?? "aastar.io";
  const origin = new URL(issuer);
  const endpoint = env.AIRACCOUNT_KMS_URL ?? "https://kms.aastar.io";
  if (env.ENVIRONMENT !== "local") {
    if (rpId !== "aastar.io") throw new Error("AIRACCOUNT_RP_ID must be aastar.io outside local development");
    if (origin.protocol !== "https:" || !origin.hostname.endsWith(`.${rpId}`) || origin.hostname.split(".").includes("")) {
      throw new Error("BETTER_AUTH_URL must use HTTPS on a subdomain of aastar.io");
    }
    const kms = new URL(endpoint);
    // URL.search and URL.hash are empty for bare trailing '?' and '#'.
    if (kms.protocol !== "https:" || kms.username || kms.password || endpoint.includes("?") || endpoint.includes("#")) {
      throw new Error("AIRACCOUNT_KMS_URL must use HTTPS without credentials, query or fragment");
    }
  }
  return {
    rpId,
    origins: [origin.origin],
    kms: { endpoint, ...(env.AIRACCOUNT_KMS_API_KEY ? { apiKey: env.AIRACCOUNT_KMS_API_KEY } : {}) },
  };
}

/** The only site besides *.aastar.io that https://aastar.io/.well-known/webauthn lets use the rpId. */
const PASSKEY_SIGN_IN_ISSUER = "https://passport.idoris.ai";

function passkeyOptions(env: MailEnv & Partial<Env>, issuer: string): AirAccountOptions {
  const rpId = env.AIRACCOUNT_RP_ID ?? "aastar.io";
  if (env.ENVIRONMENT !== "local") {
    if (rpId !== "aastar.io") throw new Error("AIRACCOUNT_RP_ID must be aastar.io outside local development");
    if (issuer !== PASSKEY_SIGN_IN_ISSUER) throw new Error(`BETTER_AUTH_URL must be ${PASSKEY_SIGN_IN_ISSUER} when PASSKEY_SIGN_IN is on`);
  }
  const { origin, hostname } = new URL(issuer);
  const onRpId = hostname === rpId || hostname.endsWith(`.${rpId}`);
  // The plugin logs a failed notice without its message and keeps the change.
  const notify = (change: "added" | "removed") => async ({ user }: { user: { email: string } }, ctx: { request?: Request }) => {
    if (!env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not configured; cannot send the passkey notice");
    const { subject, ...body } = passkeyChangedEmail(
      env.MAIL_FROM, brandName(env), mailLanguage(ctx.request?.headers), change, `${issuer}/passkeys`,
    );
    const result = await sendResendEmail({
      apiKey: env.RESEND_API_KEY,
      from: env.MAIL_FROM,
      to: user.email,
      subject,
      ...body,
      tag: `idoris_passkey_${change}`,
      endpoint: env.RESEND_API_URL,
    });
    if (!result.ok) throw new Error(`Failed to send the passkey notice: ${result.error}`);
  };
  return {
    loginOnly: true,
    rpId,
    origins: [origin],
    relatedOrigins: onRpId ? [] : [origin],
    registrationFreshAgeSeconds: 10 * 60,
    onPasskeyAdded: notify("added"),
    onPasskeyRemoved: notify("removed"),
  };
}

/**
 * A valid x-idoris-language (zh/th/en) wins; any other value falls back to
 * Accept-Language, matched the same way as the pages.
 */
function mailLanguage(headers?: Headers): "zh" | "en" | "th" {
  const header = headers?.get("x-idoris-language");
  const accept = (headers?.get("accept-language") ?? "").toLowerCase();
  return header === "zh" || header === "th" || header === "en" ? header
    : accept.startsWith("th") ? "th" : accept.startsWith("zh") ? "zh" : "en";
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
}

type MailEnv = Pick<Env, "MAIL_FROM" | "RESEND_API_KEY" | "RESEND_API_URL">;
type SocialEnv = Partial<Pick<Env, "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET">>;

/** A provider the sign-in page can offer. `name` comes from Better Auth. */
export interface EnabledSocialProvider {
  id: string;
  name: string;
}

/**
 * Google and GitHub entries for Better Auth, when each pair of env vars is set.
 * `select_account` makes the provider ask which account to use every time. On a
 * shared computer the browser may still hold the previous person's Google or
 * GitHub session, which would otherwise be reused without asking.
 */
export function socialProviders(env: SocialEnv) {
  const providers: NonNullable<BetterAuthOptions["socialProviders"]> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    providers.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, prompt: "select_account" };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    providers.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET, prompt: "select_account" };
  }
  return providers;
}

/** Configured providers, with the display name Better Auth gives each one. */
export function enabledSocialProviders(env: SocialEnv): EnabledSocialProvider[] {
  const factories = builtinSocialProviders as unknown as Record<string, (options: { clientId: string; clientSecret: string }) => { name?: string }>;
  return Object.keys(socialProviders(env)).map((id) => ({
    id,
    name: factories[id]?.({ clientId: "configured", clientSecret: "configured" }).name || id,
  }));
}

/**
 * The Better Auth options for this service. `database` is attached by
 * {@link createAuth}; the migration generator calls this without one so the
 * plan compiles as a fresh SQLite/D1 schema.
 */
export function authOptions(
  env: Pick<Env, "BETTER_AUTH_URL" | "BETTER_AUTH_SECRET"> & MailEnv & Partial<Env>,
  // Lets the wallet-claims helper reach the auth instance that owns the
  // request's adapter. Only createAuth supplies it (the migration generator
  // and unit tests never issue tokens, so they pass nothing).
  getAuth?: Parameters<typeof airAccountWalletClaims>[0],
  // The request this instance serves; only the passkey setup page needs it.
  request?: Request,
): BetterAuthOptions {
  const issuer = env.BETTER_AUTH_URL.replace(/\/+$/, "");
  const airaccount = airAccountEnabled(env);
  const passkey = passkeySignInEnabled(env);
  if (airaccount && passkey) throw new Error("AIRACCOUNT and PASSKEY_SIGN_IN cannot both be on");
  // With the switch off the plugin is not registered and "wallet" stays an
  // unknown scope, so authorize keeps rejecting it with invalid_scope.
  // "email" is the OIDC email scope. "profile" is intentionally not offered.
  const scopes = airaccount
    ? ["openid", "offline_access", "email", WALLET_SCOPE]
    : ["openid", "offline_access", "email"];
  const walletClaims = airaccount && getAuth ? airAccountWalletClaims(getAuth) : undefined;
  return {
    // Named in the system passkey dialog; Better Auth otherwise only uses it for 2FA.
    ...(passkey ? { appName: "iDoris Passport" } : {}),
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
      // code limits further only in the local environment.
      customRules: {
        ...IP_RULES,
        ...(env.ENVIRONMENT === "local" ? {
          "/email-otp/send-verification-otp": { window: 60, max: 1000 },
          "/sign-in/email-otp": { window: 60, max: 1000 },
        } : {}),
        // The teachers of a school share one IP address; the plugin's own
        // limit is 10 per 60 seconds.
        ...(passkey ? {
          "/airaccount/sign-in/*": { window: 60, max: 60 },
          "/airaccount/register/*": { window: 60, max: 60 },
        } : {}),
      },
      ...(env.DB ? { customStorage: { consume: consume.bind(null, env.DB) } } : {}),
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
        if (env.DB && env.ENVIRONMENT !== "local") {
          const wait = await codeSendBlocked(env.DB, email, request.headers?.get("cf-connecting-ip") ?? null);
          if (wait !== null) {
            throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_CODES", message: "Too many sign-in codes. Please try again later." },
              { "X-Retry-After": String(wait) });
          }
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
      ...(airaccount ? [airAccount(airAccountOptions(env, issuer))] : []),
      ...(passkey ? [airAccount(passkeyOptions(env, issuer)), passkeyPrompt(issuer.startsWith("https:"))] : []),
      oauthProvider({
        loginPage: `${issuer}/sign-in`,
        consentPage: `${issuer}/consent`,
        // Right after a sign-in, offer to set up a passkey before going on to the app.
        ...(passkey ? {
          postLogin: {
            page: `${issuer}/passkey-setup`,
            consentReferenceId: () => undefined,
            shouldRedirect: (info) => shouldOfferPasskey(info, request ? new URL(request.url).pathname : ""),
          },
        } : {}),
        allowDynamicClientRegistration: false,
        // A rotated refresh token stays usable for an hour, returning the same
        // response it got the first time. Without this grace (default 0) a client
        // that lost the reply to a refresh (network drop, app quit mid-request)
        // retries with the old token, which counts as token theft and deletes
        // every refresh token of that user for the client: the user is signed out.
        refreshTokenReuseInterval: 60 * 60,
        // Local development of web clients: http://127.0.0.1 / localhost callbacks.
        // Only when ENVIRONMENT is exactly "local" (like the rate-limit relaxation
        // above): production, an unset or misspelled ENVIRONMENT all refuse it.
        allowInsecureRedirectUri: env.ENVIRONMENT === "local" ? isLoopbackHttpRedirect : () => false,
        // Provisioning is limited to first-party discovery and admin approval.
        // Keep the provider's session-based client management endpoints closed.
        clientPrivileges: () => false,
        // Supported scopes. A request is still refused unless the client
        // registered that scope (oauth-provider checks client.scopes).
        // "wallet" is the AirAccount on-chain address, gated by AIRACCOUNT.
        scopes,
        // The plugin rebuilds `opts.claims` from enabled scopes after spreading
        // options, so passing `claims` here does not stick: with `email` in
        // `scopes`, that derived list includes `email` and `email_verified`.
        // `getSupportedClaims` prefers this advertisement and uses it both for
        // discovery and as the allow-list for `claims.userinfo` names
        // (`getRequestedUserInfoClaims`). Leaving those two names off means a
        // client cannot ask for them through the claims parameter. UserInfo
        // still emits them when the granted scope includes `email`
        // (`userNormalClaims`), and the id_token still gets them from
        // `customIdTokenClaims` below. The names are the structural set the
        // plugin documents as internally supported.
        advertisedMetadata: {
          claims_supported: ["sub", "iss", "aud", "exp", "iat", "sid", "scope", "azp"],
        },
        // oauth-provider resolves email / email_verified only for UserInfo
        // (STANDARD_CLAIMS). createIdToken starts from ID_TOKEN_SCOPE_CLAIM_GUARDS,
        // which sets those names to undefined, then applies customIdTokenClaims.
        // Copy the plugin's own resolution: user.email, and user.emailVerified ?? false.
        // Email OTP sign-in stores emailVerified: true. Wallet claims still need
        // the auth instance's adapter.
        customIdTokenClaims: async (info) => ({
          ...(info.scopes.includes("email") ? {
            email: info.user.email ?? undefined,
            email_verified: info.user.emailVerified ?? false,
          } : {}),
          ...(walletClaims ? await walletClaims(info) : {}),
        }),
        ...(walletClaims ? { customUserInfoClaims: walletClaims } : {}),
        extensions: [
          { clientDiscovery: createFirstPartyClientDiscovery(resolveFirstPartyClients(env)) },
          ...(airaccount && env.DB ? [{ clientDiscovery: createCommunityClientDiscovery(env.DB) }] : []),
        ],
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
          const brand = brandName(env);
          const language = mailLanguage(request?.headers);
          const result = await sendResendEmail({
            apiKey: env.RESEND_API_KEY,
            from: env.MAIL_FROM,
            to: email,
            subject: language === "zh" ? `你的 ${brand} 登录验证码`
              : language === "th" ? `รหัสเข้าสู่ระบบ ${brand} ของคุณ`
              : `Your ${brand} sign-in code`,
            ...signInCodeEmail(env.MAIL_FROM, brand, language, otp),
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

export function createAuth(env: Env, request?: Request) {
  // Startup guards: a missing/blank secret or one shorter than 32 characters
  // must fail loudly (Better Auth only warns about short secrets), and an
  // invalid PILOTHOUSE_REDIRECT_URI throws inside authOptions below.
  if (!env.BETTER_AUTH_SECRET?.trim() || env.BETTER_AUTH_SECRET.trim().length < 32) {
    throw new Error("BETTER_AUTH_SECRET is required and must be at least 32 characters of random data");
  }
  // The wallet-claims helper resolves the auth instance lazily through this
  // closure, so each request's claims use that request's own instance (and
  // adapter) instead of a shared module-level one.
  let auth: ReturnType<typeof betterAuth>;
  const options = authOptions(env, () => auth, request);
  auth = betterAuth({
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
  return auth;
}
