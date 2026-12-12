import { WALLET_SCOPE } from "@aastar/better-auth-airaccount";
import { isLoopbackIP } from "@better-auth/core/utils/host";
import type { createAuth, Env } from "./auth.ts";
import type { Language } from "./pages.ts";
import { COMMUNITY_DISCOVERY_ID, firstPartyClientDiscovery, isLoopbackHttpRedirect, resolveFirstPartyClients } from "./trusted-clients.ts";

export type Auth = ReturnType<typeof createAuth>;
export type Fields = Record<string, unknown>;

export interface Application {
  id: string;
  userId: string;
  contactEmail: string;
  communityName: string;
  description: string;
  websiteUrl: string;
  websiteHost: string;
  redirectUris: string;
  logoUrl: string | null;
  listPublicly: number;
  status: "pending" | "provisioning" | "approved" | "rejected" | "withdrawn";
  provisioningAt: string | null;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  clientId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ListedSite = { name: string; url: string; description: string; demo?: boolean };

export type VerifiedClient = { clientId: string; site: string; callback: string };

export function integrationClientId(raw: string | null) {
  return raw && /^[a-z0-9][a-z0-9-]{2,63}$/.test(raw) ? raw : "";
}

export async function verifiedClient(env: Env, raw: string | null): Promise<VerifiedClient | null> {
  const clientId = integrationClientId(raw);
  if (!clientId) return null;
  const row = await env.DB.prepare(
    "SELECT c.clientDiscoveryId, c.redirectUris, c.uri, a.websiteUrl FROM oauthClient c " +
    "LEFT JOIN communityApplication a ON a.clientId = c.clientId AND a.status = 'approved' " +
    "WHERE c.clientId = ?1 AND c.disabled = 0",
  ).bind(clientId).first<{ clientDiscoveryId: string; redirectUris: string; uri: string | null; websiteUrl: string | null }>();
  if (!row) return null;
  const callback = JSON.parse(row.redirectUris)[0];
  if (!callback) return null;
  if (row.clientDiscoveryId === COMMUNITY_DISCOVERY_ID && row.websiteUrl) {
    return { clientId, site: row.websiteUrl, callback };
  }
  if (row.clientDiscoveryId === firstPartyClientDiscovery.id &&
      resolveFirstPartyClients(env).some(({ spec }) => spec.clientId === clientId)) {
    // First-party rows may lack a website. Native callbacks have no web origin.
    return { clientId, site: row.uri || webUrl(callback)?.origin || "", callback };
  }
  return null;
}

export async function listedSites(env: Pick<Env, "DB">, language: Language = "en"): Promise<ListedSite[]> {
  const { results } = await env.DB.prepare(
    "SELECT a.communityName AS name, a.websiteUrl AS url, a.description FROM communityApplication a " +
    "JOIN oauthClient c ON c.clientId = a.clientId " +
    "WHERE a.status = 'approved' AND a.listPublicly = 1 AND c.disabled = 0 ORDER BY a.reviewedAt DESC LIMIT 50",
  ).all<ListedSite>();
  return [{
    name: language === "zh" ? "Cos72 社区站（演示）" : "Cos72 community (demo)",
    url: "https://cos72.aastar.io",
    description: language === "zh" ? "在 Cos72 体验用 AirAccount 登录社区网站。" : "Try signing in to Cos72 with AirAccount.",
    demo: true,
  }, ...results];
}

export function integrationPath(clientId: string, websiteUrl: string, callback: string) {
  return "/?" + new URLSearchParams({ client_id: clientId, site: websiteUrl, callback }) + "#steps";
}

export function webUrl(raw: string): URL | null {
  if (/^https?:\/\/[^/?#]*@/i.test(raw) || !/^https?:\/\/[^/]/i.test(raw) || /[\s\\\x00-\x1f\x7f]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

export function hasOAuthParams(url: URL) {
  return ["code", "state", "iss", "error", "error_description", "error_uri"].some((key) => url.searchParams.has(key));
}

export function validCallback(raw: string, env: Pick<Env, "BETTER_AUTH_URL" | "ENVIRONMENT">) {
  const url = webUrl(raw);
  if (!url || hasOAuthParams(url) || /[#*]/.test(raw) || url.hostname.includes("*")) return false;
  const hostname = url.hostname.replace(/\.+$/, "");
  if (hostname === new URL(env.BETTER_AUTH_URL).hostname.replace(/\.+$/, "")) return false;
  // Mirror the provider's web-client rules. Even HTTPS loopback is refused.
  if (url.protocol === "https:") return hostname !== "localhost" && !isLoopbackIP(hostname);
  return env.ENVIRONMENT === "local" && isLoopbackHttpRedirect(url) &&
    /^http:\/\/(?:localhost|127\.0\.0\.1)(?=[:/?]|$)/i.test(raw);
}

export function trimmed(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function validateApplication(body: Fields, env: Env, zh: boolean) {
  const name = trimmed(body.communityName);
  const description = trimmed(body.description);
  const website = trimmed(body.websiteUrl);
  const logo = trimmed(body.logoUrl);
  if ([...name].length < 2 || [...name].length > 60 || /[\r\n]/.test(name)) {
    return zh ? "社区名称需为 2–60 个字符。" : "Use 2–60 characters for the community name.";
  }
  if ([...description].length < 20 || [...description].length > 1000) {
    return zh ? "社区介绍需为 20–1000 个字符。" : "Use 20–1000 characters for the description.";
  }
  if (webUrl(website)?.protocol !== "https:" || (body.logoUrl != null && typeof body.logoUrl !== "string") ||
      (logo && webUrl(logo)?.protocol !== "https:")) {
    return zh ? "官网和 Logo 需使用有效的 HTTPS 地址。" : "Use valid HTTPS URLs for the website and optional logo.";
  }
  const lines = typeof body.redirectUris === "string" ? body.redirectUris.trim().split("\n") : body.redirectUris;
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 5 ||
      !lines.every((line) => validCallback(trimmed(line), env))) {
    return zh ? "请填写 1–5 个有效的 HTTPS 回调地址，不能使用本站主机、片段、凭据、通配符或 OAuth 响应参数。"
      : "Enter 1–5 HTTPS callbacks without the Passport host, fragments, credentials, wildcards or OAuth response parameters.";
  }
  if (body.agree !== true || (body.listPublicly !== undefined && typeof body.listPublicly !== "boolean")) {
    return zh ? "请确认展示选项并同意使用条款。" : "Check the listing option and agree to the terms.";
  }
  return {
    communityName: name, description, websiteUrl: website, logoUrl: logo || null,
    redirectUris: JSON.stringify([...new Set(lines.map(trimmed))]),
    listPublicly: body.listPublicly === false ? 0 : 1,
  };
}

const DAY = 86_400_000;

export function pendingCutoff(now = Date.now()) {
  return new Date(now - 30 * DAY).toISOString();
}

export function canRetry(row: Application, now = Date.now()) {
  return row.status === "provisioning" && row.provisioningAt !== null &&
    Date.parse(row.provisioningAt) < now - 120_000;
}

// Evaluate quotas inside the INSERT so two concurrent requests cannot both
// take the last slot. Only read the reason separately when a write is refused.
const limitReason = "CASE " +
  "WHEN EXISTS (SELECT 1 FROM communityApplication WHERE websiteHost = ?4 AND status IN ('pending', 'provisioning')) THEN 'host' " +
  "WHEN (SELECT count(*) FROM communityApplication WHERE userId = ?1 AND status IN ('pending', 'provisioning')) >= 3 THEN 'pending' " +
  "WHEN (SELECT count(*) FROM communityApplication WHERE userId = ?1 AND createdAt >= ?2) >= 5 THEN 'daily' " +
  "WHEN (SELECT count(*) FROM communityApplication WHERE status = 'provisioning' OR (status = 'pending' AND createdAt >= ?3)) >= 200 THEN 'global' END";

export async function submit(db: D1Database, user: { id: string; email: string },
  data: Exclude<ReturnType<typeof validateApplication>, string>, zh: boolean) {
  const id = crypto.randomUUID();
  const now = new Date();
  const host = new URL(data.websiteUrl).hostname.toLowerCase().replace(/^www\./, "");
  const limits = [user.id, new Date(now.getTime() - DAY).toISOString(), pendingCutoff(now.getTime()), host];
  const result = await db.prepare(
    "INSERT INTO communityApplication (userId, websiteHost, id, contactEmail, communityName, description, websiteUrl, " +
    "redirectUris, logoUrl, listPublicly, status, createdAt, updatedAt) " +
    "SELECT ?1, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'pending', ?13, ?13 WHERE (" + limitReason + ") IS NULL",
  ).bind(...limits, id, user.email, data.communityName, data.description, data.websiteUrl,
    data.redirectUris, data.logoUrl, data.listPublicly, now.toISOString()).run();
  if (result.meta.changes) return { id };
  const reason = await db.prepare("SELECT " + limitReason + " AS reason").bind(...limits).first<string>("reason");
  if (reason === "host") return zh ? "这个网站已有待审核或开通中的申请。" : "This website already has an application pending review or provisioning.";
  if (reason === "pending") return zh ? "你已有 3 条待审申请。" : "You already have 3 pending applications.";
  if (reason === "daily") return zh ? "每 24 小时最多提交 5 次。" : "You can submit up to 5 applications in 24 hours.";
  return zh ? "当前待审申请已满，请稍后再试。" : "The review queue is full. Please try again later.";
}

export async function approve(env: Env, auth: Auth, row: Application, reviewer: string) {
  const now = new Date();
  const stamp = now.toISOString();
  const retry = canRetry(row, now.getTime());
  if (row.status !== "pending" && !retry) return null;
  const slug = row.communityName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24).replace(/^-|-$/g, "") || "site";
  const clientId = retry ? row.clientId : "community-" + slug + "-" + crypto.randomUUID().slice(0, 8);
  if (!clientId) return null;

  // A retry must take over the exact claim it observed. A slow worker can
  // still finish its INSERT, but only the current claimant can approve.
  const claim = await env.DB.prepare(
    "UPDATE communityApplication SET status = 'provisioning', clientId = ?1, provisioningAt = ?2, updatedAt = ?2 " +
    "WHERE id = ?3 AND " + (retry
      ? "status = 'provisioning' AND clientId = ?1 AND provisioningAt = ?4"
      : "status = 'pending' AND NOT EXISTS (SELECT 1 FROM oauthClient WHERE clientId = ?1)"),
  ).bind(clientId, stamp, row.id, ...(retry ? [row.provisioningAt] : [])).run();
  if (!claim.meta.changes) return null;

  const adapter = (await auth.$context).adapter;
  const expected = {
    clientId, clientDiscoveryId: COMMUNITY_DISCOVERY_ID,
    tokenEndpointAuthMethod: "none", requirePKCE: true, skipConsent: false, subjectType: "public",
    scopes: ["openid", WALLET_SCOPE], grantTypes: ["authorization_code"], responseTypes: ["code"],
    applicationType: "web", redirectUris: JSON.parse(row.redirectUris), name: row.communityName,
    uri: row.websiteUrl, icon: row.logoUrl, disabled: false,
  };
  const find = () => adapter.findOne<Fields>({
    model: "oauthClient", where: [{ field: "clientId", value: clientId }],
  });
  let existing = retry ? await find() : null;
  if (!existing) {
    try {
      await adapter.create({ model: "oauthClient", data: { ...expected, createdAt: now, updatedAt: now } });
    } catch (error) {
      // A competing worker may have inserted it, or the INSERT committed
      // before the adapter failed. Never overwrite a conflicting record.
      existing = await find();
      if (!existing) throw error;
    }
  }
  if (existing && (existing.clientSecret != null || existing.contacts != null ||
      Object.entries(expected).some(([key, value]) => JSON.stringify(existing[key] ?? null) !== JSON.stringify(value)))) {
    throw new Error("Existing OAuth client does not match the application");
  }

  const finish = await env.DB.prepare(
    "UPDATE communityApplication SET status = 'approved', reviewedBy = ?1, reviewedAt = ?2, updatedAt = ?2, provisioningAt = NULL " +
    "WHERE id = ?3 AND status = 'provisioning' AND clientId = ?4 AND provisioningAt = ?5",
  ).bind(reviewer, new Date().toISOString(), row.id, clientId, stamp).run();
  return finish.meta.changes ? clientId : null;
}
