import { brandName, normalizeEmail, type Env } from "./auth.ts";
import {
  approve, integrationPath, submit, trimmed, validateApplication,
  type Application, type Auth, type Fields,
} from "./community-applications.ts";
import { adminPage, applyPage, notAdminPage } from "./community-pages.ts";
import {
  communityApprovedEmail, communityReceivedEmail, communityRejectedEmail, communityReviewEmail,
} from "./email/messages.ts";
import { sendResendEmail } from "./email/resend.ts";
import { languageOf } from "./pages.ts";

const ADMIN_PATH = "/admin/communities";
const PLUGIN = "https://github.com/AAStarCommunity/better-auth-airaccount";
const MAX_BYTES = 8 * 1024;

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

function notFound() {
  return new Response("Not found", { status: 404 });
}

async function readBody(request: Request, origin: string, zh: boolean): Promise<Fields | Response> {
  if (request.headers.get("origin") !== origin) return error(403, zh ? "请求来源无效。" : "Invalid request origin.");
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return error(415, zh ? "请提交 JSON。" : "Expected application/json.");
  }
  const tooLarge = () => error(413, zh ? "请求不能超过 8 KB。" : "The request must be at most 8 KB.");
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return tooLarge();
  const reader = request.body?.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let length = 0;
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > MAX_BYTES) {
        void reader.cancel();
        return tooLarge();
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes.subarray(0, length)));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // Invalid UTF-8 or JSON.
  }
  return error(400, zh ? "JSON 格式无效。" : "Expected a JSON object.");
}

// The mail is built inside the try: a notification failure of any kind must
// not undo a decision that is already saved.
async function notify(env: Env, to: string, tag: string, subject: string, build: () => { text: string; html: string }) {
  try {
    if (env.RESEND_API_KEY) {
      const mail = build();
      const result = await sendResendEmail({
        apiKey: env.RESEND_API_KEY, endpoint: env.RESEND_API_URL, from: env.MAIL_FROM, to,
        tag, subject: brandName(env) + " · " + subject, text: mail.text, html: mail.html,
      });
      if (result.ok) return;
    }
  } catch {
    // Never log the recipient, message, or credentials.
  }
  console.error("Community notification failed", tag);
}

export async function communities(request: Request, env: Env, auth: Auth): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const applying = pathname === "/apply";
  const withdraw = pathname.match(/^\/apply\/([^/]+)\/withdraw$/);
  const action = pathname.match(/^\/admin\/communities\/([^/]+)\/(approve|reject|disable)$/);
  const admins = [...new Set((env.ADMIN_EMAILS ?? "").split(",").map(normalizeEmail).filter((v) => v !== null))];
  const session = await auth.api.getSession({ headers: request.headers });
  const user = session?.user;
  if (!user && request.method === "GET" && pathname === ADMIN_PATH) {
    return new Response(null, { status: 302, headers: { location: "/sign-in?next=" + ADMIN_PATH } });
  }
  const isAdmin = !!user?.emailVerified && admins.includes(user.email.toLowerCase());
  if (user && !isAdmin && request.method === "GET" && pathname === ADMIN_PATH) {
    return notAdminPage(languageOf(request), brandName(env), user.email);
  }
  if (!applying && !withdraw && (!user?.emailVerified || !admins.includes(user.email.toLowerCase()))) return notFound();

  const language = languageOf(request);
  const zh = language === "zh";
  const brand = brandName(env);
  if (request.method === "GET") {
    const list = "SELECT a.*, c.disabled FROM communityApplication a LEFT JOIN oauthClient c ON a.clientId = c.clientId ";
    if (applying) {
      const mine = list + "WHERE a.userId = ?1 AND a.status ";
      const rows = user ? (await env.DB.prepare(
        "SELECT * FROM (" + mine + "IN ('pending', 'provisioning') ORDER BY a.createdAt DESC, a.id LIMIT 3) " +
        "UNION ALL SELECT * FROM (" + mine + "NOT IN ('pending', 'provisioning') ORDER BY a.createdAt DESC, a.id LIMIT 20)",
      ).bind(user.id).all<Application & { disabled: number | null }>()).results : [];
      return applyPage(language, brand, user, rows, searchParams.get("submitted") === "1");
    }
    if (pathname !== ADMIN_PATH) return notFound();
    const q = searchParams.get("q")?.trim() ?? "";
    const query = q ? env.DB.prepare(list + "WHERE a.clientId = ?1 OR a.id = ?1 LIMIT 1").bind(q) : env.DB.prepare(
      "SELECT * FROM (" + list + "WHERE a.status IN ('pending', 'provisioning') ORDER BY a.createdAt, a.id LIMIT 100) " +
      "UNION ALL SELECT * FROM (" + list + "WHERE a.status NOT IN ('pending', 'provisioning') ORDER BY a.createdAt DESC, a.id LIMIT 50)",
    );
    const { results } = await query.all<Application & { disabled: number | null }>();
    return adminPage(language, brand, results, q);
  }
  if (request.method !== "POST") return notFound();
  if (!user) return error(401, zh ? "请先登录。" : "Sign in first.");
  if (!user.emailVerified) return error(403, zh ? "请先验证邮箱。" : "Verify your email first.");
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  const body = await readBody(request, origin, zh);
  if (body instanceof Response) return body;
  const conflict = () => error(409, zh ? "申请状态已变更，请刷新。" : "Application status changed. Refresh the page.");
  if (withdraw) {
    const result = await env.DB.prepare(
      "UPDATE communityApplication SET status = 'withdrawn', updatedAt = ?1 " +
      "WHERE id = ?2 AND userId = ?3 AND status = 'pending'",
    ).bind(new Date().toISOString(), withdraw[1], user.id).run();
    return result.meta.changes ? Response.json({ status: "withdrawn" }) : conflict();
  }

  if (applying) {
    const data = validateApplication(body, env, zh);
    if (typeof data === "string") return error(400, data);
    const result = await submit(env.DB, user, data, zh);
    if (typeof result === "string") return error(429, result);
    if (!admins.length) console.warn("No ADMIN_EMAILS configured for community review");
    await Promise.all([
      notify(env, user.email, "community_received", zh ? "社区接入申请已收到" : "Community application received",
        () => communityReceivedEmail(brand, env.MAIL_FROM, zh, data.communityName, origin)),
      ...admins.map((email) => notify(env, email, "community_review", "新社区接入申请 / New community application",
        () => communityReviewEmail(brand, env.MAIL_FROM, data.communityName, origin, ADMIN_PATH))),
    ]);
    return Response.json({ id: result.id, status: "pending" }, { status: 201 });
  }

  if (!action) return notFound();
  const [, id, operation] = action;
  const row = await env.DB.prepare("SELECT * FROM communityApplication WHERE id = ?1").bind(id).first<Application>();
  if (!row) return notFound();
  if (operation === "disable") {
    if (row.status !== "approved" || !row.clientId) return conflict();
    const updated = await (await auth.$context).adapter.update({
      model: "oauthClient", where: [{ field: "clientId", value: row.clientId }],
      update: { disabled: true, updatedAt: new Date() },
    });
    if (!updated) return conflict();
    return Response.json({ status: row.status, disabled: true });
  }
  if (operation === "reject") {
    if (row.status !== "pending") return conflict();
    const reason = trimmed(body.reason);
    if (!reason) return error(400, zh ? "请填写拒绝理由。" : "Enter a reason for rejection.");
    const result = await env.DB.prepare(
      "UPDATE communityApplication SET status = 'rejected', reviewNote = ?1, reviewedBy = ?2, reviewedAt = ?3, updatedAt = ?3 " +
      "WHERE id = ?4 AND status = 'pending'",
    ).bind(reason, user.id, new Date().toISOString(), row.id).run();
    if (!result.meta.changes) return conflict();
    await notify(env, row.contactEmail, "community_rejected", "申请未通过 / Application rejected",
      () => communityRejectedEmail(brand, env.MAIL_FROM, row.communityName, reason, origin));
    return Response.json({ status: "rejected" });
  }

  let clientId;
  try {
    clientId = await approve(env, auth, row, user.id);
  } catch {
    console.error("Community client provisioning failed", row.id);
    return error(500, zh ? "客户端开通失败，请在两分钟后刷新重试。" : "Client creation failed. Refresh and retry in two minutes.");
  }
  if (!clientId) return conflict();
  const callbacks: string[] = JSON.parse(row.redirectUris);
  // The reviewer and applicant may use different languages.
  await notify(env, row.contactEmail, "community_approved", "申请已通过 / Application approved", () => communityApprovedEmail(
    brand, env.MAIL_FROM, row.communityName, clientId, callbacks, origin + integrationPath(clientId, row.websiteUrl, callbacks[0]), PLUGIN,
  ));
  return Response.json({ status: "approved", clientId });
}
