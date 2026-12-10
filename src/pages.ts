export type Language = "zh" | "en";

const copy = {
  zh: {
    signIn: "登录 iDoris",
    subtitle: "使用邮箱验证码登录，完成应用授权。",
    email: "邮箱地址",
    send: "发送验证码",
    codeTitle: "输入验证码",
    sentTo: "验证码已发送到",
    changeEmail: "更换邮箱",
    code: "6 位验证码",
    confirm: "登录",
    resend: "重新发送",
    signedIn: "已登录",
    failed: "操作失败，请重试",
    rateLimited: "请求过于频繁，请稍后再试",
    badRedirect: "登录完成后的跳转地址无效",
    consent: "授权确认",
    app: "应用",
    permissions: "申请的权限",
    defaultPermissions: "读取你的基本资料（openid），以及离线访问（offline_access）",
    allow: "允许",
    deny: "拒绝",
    consentDone: "已完成授权",
    unknownApp: "未知应用",
  },
  en: {
    signIn: "Sign in to iDoris",
    subtitle: "Sign in with an email code to continue to the app.",
    email: "Email address",
    send: "Send code",
    codeTitle: "Enter the code",
    sentTo: "Code sent to",
    changeEmail: "Use another email",
    code: "6-digit code",
    confirm: "Sign in",
    resend: "Resend",
    signedIn: "Signed in",
    failed: "Something went wrong, please try again",
    rateLimited: "Too many requests, please wait a moment",
    badRedirect: "The post-login redirect is not allowed",
    consent: "Authorize app",
    app: "Application",
    permissions: "Requested permissions",
    defaultPermissions: "Read your basic profile (openid) and offline access (offline_access)",
    allow: "Allow",
    deny: "Deny",
    consentDone: "Authorization complete",
    unknownApp: "Unknown app",
  },
} as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function languageOf(request: Request): Language {
  return (request.headers.get("accept-language") ?? "").toLowerCase().startsWith("zh") ? "zh" : "en";
}

function page(language: Language, title: string, oauthQuery: string, content: string, script: string): Response {
  const nonce = crypto.randomUUID();
  const t = copy[language];
  const html = `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · iDoris</title>
<style nonce="${nonce}">
  :root{color-scheme:light;--bg:#f6f7f9;--fg:#1c1e21;--muted:#6b7280;--line:#e2e5ea;--card:#fff;--brand:#0b5fff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);min-height:100vh;display:flex;align-items:center;justify-content:center;
    font:15px/1.7 ui-sans-serif,system-ui,-apple-system,"PingFang SC","Noto Sans SC",sans-serif}
  .card{width:min(400px,calc(100% - 32px));background:var(--card);border:1px solid var(--line);border-radius:16px;
    padding:32px 28px;box-shadow:0 6px 24px rgba(0,0,0,.05)}
  .brand{margin:0 0 6px;font-size:13px;font-weight:700;letter-spacing:.04em;color:var(--brand)}
  h1{font-size:21px;margin:0 0 4px}
  .sub{margin:0 0 20px;font-size:13.5px;color:var(--muted)}
  input{width:100%;padding:11px 14px;border-radius:10px;border:1px solid var(--line);background:var(--bg);font:inherit}
  input.otp{text-align:center;font-size:22px;letter-spacing:.35em;font-variant-numeric:tabular-nums}
  button{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin-top:10px;padding:10px 18px;
    border-radius:22px;border:1px solid var(--brand);background:var(--brand);color:#fff;font:inherit;font-weight:600;cursor:pointer}
  button.secondary{background:var(--bg);color:var(--fg);border-color:var(--line)}
  button:disabled{opacity:.5;cursor:wait}
  button.link{display:inline;width:auto;min-height:0;margin:0;padding:0;border:0;background:none;color:var(--brand);
    font-size:13.5px;font-weight:600;text-decoration:underline;text-underline-offset:3px}
  form{display:grid;gap:4px}
  .sent-to{margin:0 0 8px;font-size:13.5px;color:var(--muted);text-align:center;overflow-wrap:anywhere}
  .sent-to strong{color:var(--fg)}
  .center{text-align:center;margin:6px 0 0}
  dl{margin:0 0 18px}
  dt{font-size:13px;color:var(--muted);margin-top:10px}
  dd{margin:2px 0 0;overflow-wrap:anywhere;font-weight:600}
  #status{margin:14px 0 0;font-size:13.5px}
  #status:not(:empty){padding:8px 12px;border-radius:8px;font-weight:600;color:#0a7a43;background:#e7f6ee}
  #status[data-kind="error"]:not(:empty){color:#a32222;background:#fceaea}
  [hidden]{display:none!important}
</style>
</head>
<body>
<main class="card" data-oauth-query="${escapeHtml(oauthQuery)}">
  <p class="brand">iDoris</p>
  <h1>${escapeHtml(title)}</h1>
  ${content}
  <p id="status" role="status"></p>
</main>
<script nonce="${nonce}">
const status = document.querySelector("#status");
const oauthQuery = document.querySelector(".card").dataset.oauthQuery;
const t = ${JSON.stringify(t)};
class FeedbackError extends Error {
  constructor(message) { super(message); this.name = "FeedbackError"; }
}
function showStatus(message, kind = "success") {
  status.dataset.kind = kind;
  status.textContent = message;
}
async function api(path, body) {
  const options = { headers: { Accept: "application/json", "X-Idoris-Language": ${JSON.stringify(language)} } };
  if (body !== undefined) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(${JSON.stringify("/api/auth")} + path, options);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new FeedbackError(response.status === 429 ? t.rateLimited : (t.failed + (payload?.code ? " (" + payload.code + ")" : "")));
  }
  return response.json();
}
// Only three kinds of post-login targets are followed:
//  1. same-origin /consent or /sign-in pages of this service;
//  2. a native app callback (e.g. dev.pilothouse.passport:/callback) that is
//     exactly the redirect_uri of this signed authorization request (the query
//     string may only carry what the server appends: code, state, iss);
//  3. an http(s) web callback (e.g. https://town.aastar.io/auth/callback) that,
//     once query and fragment are stripped, is exactly the redirect_uri of this
//     signed authorization request (same rule as 2; the redirect_uri itself was
//     already checked against the client's registered list by the server).
// Any other http(s) URL — including protocol-relative ones — is refused.
function safeRedirectTarget(target) {
  if (typeof target !== "string" || !target) return null;
  const url = new URL(target, window.location.origin);
  if (/^(javascript|data|vbscript|blob|file):$/i.test(url.protocol)) return null;
  if (url.protocol === "https:" || url.protocol === "http:") {
    if (url.origin === window.location.origin && (url.pathname === "/consent" || url.pathname === "/sign-in")) return url.href;
  }
  const expected = oauthQuery ? new URLSearchParams(oauthQuery).get("redirect_uri") : null;
  if (!expected) return null;
  return url.href.split(/[?#]/)[0] === expected ? url.href : null;
}
function followRedirect(result) {
  if (!result || result.redirect !== true) return false;
  const target = safeRedirectTarget(result.url);
  if (!target) throw new FeedbackError(t.badRedirect);
  window.location.assign(target);
  return true;
}
${script}
</script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=UTF-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}

export function signInPage(request: Request): Response {
  const language = languageOf(request);
  const t = copy[language];
  const query = new URL(request.url).search.replace(/^\?/, "");
  return page(language, t.signIn, query, `
  <p class="sub">${t.subtitle}</p>
  <form id="request-code">
    <input id="email" type="email" autocomplete="username" placeholder="${t.email}" required>
    <button type="submit">${t.send}</button>
  </form>
  <form id="verify-code" hidden>
    <p class="sent-to">${t.sentTo} <strong id="sent-to"></strong> · <button id="change-email" type="button" class="link">${t.changeEmail}</button></p>
    <input id="code" class="otp" inputmode="numeric" autocomplete="one-time-code" placeholder="000000" pattern="[0-9]{6}" maxlength="6" required>
    <button id="verify" type="submit">${t.confirm}</button>
    <p class="center"><button id="resend" type="button" class="link">${t.resend}</button></p>
  </form>`, `
const requestForm = document.querySelector("#request-code");
const verifyForm = document.querySelector("#verify-code");
const emailInput = document.querySelector("#email");
const codeInput = document.querySelector("#code");
const verifyButton = document.querySelector("#verify");
const sentTo = document.querySelector("#sent-to");
let requestedEmail = "";
let sendAttempt = 0;
function showCodeStep(show) {
  requestForm.hidden = show;
  verifyForm.hidden = !show;
  document.querySelector("h1").textContent = show ? t.codeTitle : t.signIn;
}
async function sendCode(target) {
  const attempt = ++sendAttempt;
  await api("/email-otp/send-verification-otp", { email: target, type: "sign-in" });
  if (attempt !== sendAttempt) return;
  requestedEmail = target;
  sentTo.textContent = target;
  showCodeStep(true);
  codeInput.value = "";
  codeInput.focus();
}
requestForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try { await sendCode(emailInput.value.trim().toLowerCase()); }
  catch (error) { showStatus(error instanceof FeedbackError ? error.message : t.failed, "error"); }
});
document.querySelector("#resend").addEventListener("click", async () => {
  try { await sendCode(requestedEmail); }
  catch (error) { showStatus(error instanceof FeedbackError ? error.message : t.failed, "error"); }
});
document.querySelector("#change-email").addEventListener("click", () => {
  sendAttempt++;
  showCodeStep(false);
  showStatus("");
  emailInput.focus();
});
codeInput.addEventListener("input", () => {
  const digits = codeInput.value.replace(/[^0-9]/g, "").slice(0, 6);
  if (digits !== codeInput.value) codeInput.value = digits;
  if (digits.length === 6 && !verifyButton.disabled) verifyForm.requestSubmit(verifyButton);
});
verifyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  verifyButton.disabled = true;
  try {
    const result = await api("/sign-in/email-otp", {
      email: requestedEmail,
      otp: codeInput.value,
      ...(oauthQuery ? { oauth_query: oauthQuery } : {}),
    });
    // With a signed OAuth request Better Auth answers with the next step
    // (the consent page, or the app callback) and we follow it right away.
    if (!followRedirect(result)) showStatus(t.signedIn);
  } catch (error) {
    showStatus(error instanceof FeedbackError ? error.message : t.failed, "error");
  } finally {
    verifyButton.disabled = false;
  }
});
`);
}

export function consentPage(request: Request): Response {
  const language = languageOf(request);
  const t = copy[language];
  const query = new URL(request.url).search.replace(/^\?/, "");
  return page(language, t.consent, query, `
  <dl>
    <dt>${t.app}</dt><dd id="client-name">${t.unknownApp}</dd>
    <dt>${t.permissions}</dt><dd id="client-scope">${t.defaultPermissions}</dd>
  </dl>
  <form id="consent">
    <button type="submit" value="allow">${t.allow}</button>
    <button type="submit" value="deny" class="secondary">${t.deny}</button>
  </form>`, `
const params = new URLSearchParams(oauthQuery);
const clientId = params.get("client_id") || "";
const scope = params.get("scope") || "";
if (clientId) {
  document.querySelector("#client-name").textContent = clientId;
  // Best effort: show the registered display name for signed-in users.
  fetch(${JSON.stringify("/api/auth")} + "/oauth2/public-client?client_id=" + encodeURIComponent(clientId), {
    headers: { Accept: "application/json" },
  }).then((r) => r.ok ? r.json() : null).then((c) => {
    if (c?.client_name) document.querySelector("#client-name").textContent = c.client_name + " (" + clientId + ")";
  }).catch(() => {});
}
if (scope) document.querySelector("#client-scope").textContent = scope;
document.querySelector("#consent").addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    const result = await api("/oauth2/consent", {
      accept: event.submitter.value === "allow",
      oauth_query: oauthQuery,
    });
    if (!followRedirect(result)) showStatus(t.consentDone);
  } catch (error) {
    showStatus(error instanceof FeedbackError ? error.message : t.failed, "error");
    event.submitter.disabled = false;
  }
});
`);
}
