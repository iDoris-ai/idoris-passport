import { BRAND_LOGO_PATH, DORIS_MASCOT_PATH, brandLogo } from "./brand-assets.ts";

export type Language = "zh" | "en" | "th";

export const copy = {
  zh: {
    signIn: "登录 {brand}",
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
    expired: "这个页面已过期，请回到应用重新开始登录。",
    restart: "重新登录",
    rateLimited: "请求过于频繁，请稍后再试",
    badRedirect: "登录完成后的跳转地址无效",
    continueWith: "用 {name} 登录",
    providerDenied: "登录已取消，可以再试一次",
    or: "或",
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
    signIn: "Sign in to {brand}",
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
    expired: "This page has expired. Go back to the app and start signing in again.",
    restart: "Start again",
    rateLimited: "Too many requests, please wait a moment",
    badRedirect: "The post-login redirect is not allowed",
    continueWith: "Continue with {name}",
    providerDenied: "Sign-in was cancelled. You can try again.",
    or: "or",
    consent: "Authorize app",
    app: "Application",
    permissions: "Requested permissions",
    defaultPermissions: "Read your basic profile (openid) and offline access (offline_access)",
    allow: "Allow",
    deny: "Deny",
    consentDone: "Authorization complete",
    unknownApp: "Unknown app",
  },
  th: {
    signIn: "เข้าสู่ระบบ {brand}",
    subtitle: "เข้าสู่ระบบด้วยรหัสทางอีเมลเพื่อดำเนินการต่อในแอป",
    email: "อีเมล",
    send: "ส่งรหัส",
    codeTitle: "กรอกรหัส",
    sentTo: "ส่งรหัสไปยัง",
    changeEmail: "เปลี่ยนอีเมล",
    code: "รหัส 6 หลัก",
    confirm: "เข้าสู่ระบบ",
    resend: "ส่งรหัสอีกครั้ง",
    signedIn: "เข้าสู่ระบบแล้ว",
    failed: "เกิดข้อผิดพลาด โปรดลองอีกครั้ง",
    expired: "หน้านี้หมดอายุแล้ว กรุณากลับไปที่แอปแล้วเริ่มเข้าสู่ระบบใหม่",
    restart: "เริ่มใหม่",
    rateLimited: "ส่งคำขอบ่อยเกินไป โปรดรอสักครู่",
    badRedirect: "ลิงก์ปลายทางหลังเข้าสู่ระบบไม่ถูกต้อง",
    continueWith: "เข้าสู่ระบบด้วย {name}",
    providerDenied: "ยกเลิกการเข้าสู่ระบบแล้ว สามารถลองอีกครั้งได้",
    or: "หรือ",
    consent: "ยืนยันการอนุญาต",
    app: "แอป",
    permissions: "สิทธิ์ที่ขอ",
    defaultPermissions: "อ่านข้อมูลพื้นฐานของคุณ (openid) และการเข้าถึงแบบออฟไลน์ (offline_access)",
    allow: "อนุญาต",
    deny: "ปฏิเสธ",
    consentDone: "อนุญาตเรียบร้อยแล้ว",
    unknownApp: "แอปที่ไม่รู้จัก",
  },
} as const;

export const airAccountCopy = {
  zh: {
    airAccountLogin: "用 AirAccount 登录",
    orDivider: "或",
    airAccountTitle: "AirAccount",
    airAccountSubtitle: "绑定或查看你的 AirAccount Passkey。",
    boundPasskeys: "已绑定的 Passkey",
    noPasskeys: "还没有绑定 AirAccount",
    bind: "绑定 AirAccount Passkey",
    boundOk: "绑定成功",
    needLogin: "需要登录后才能管理 AirAccount",
    relogin: "去登录",
    sessionStale: "会话已不够新鲜，请重新登录后再绑定",
  },
  en: {
    airAccountLogin: "Sign in with AirAccount",
    orDivider: "or",
    airAccountTitle: "AirAccount",
    airAccountSubtitle: "Bind or view your AirAccount passkey.",
    boundPasskeys: "Bound passkeys",
    noPasskeys: "No AirAccount bound yet",
    bind: "Bind an AirAccount passkey",
    boundOk: "Passkey bound",
    needLogin: "Sign in to manage your AirAccount",
    relogin: "Go to sign in",
    sessionStale: "Your session is no longer fresh; please sign in again",
  },
  th: {
    airAccountLogin: "เข้าสู่ระบบด้วย AirAccount",
    orDivider: "หรือ",
    airAccountTitle: "AirAccount",
    airAccountSubtitle: "ผูกหรือดู AirAccount Passkey ของคุณ",
    boundPasskeys: "Passkey ที่ผูกไว้",
    noPasskeys: "ยังไม่มี AirAccount ที่ผูกไว้",
    bind: "ผูก Passkey ของ AirAccount",
    boundOk: "ผูก Passkey แล้ว",
    needLogin: "ต้องเข้าสู่ระบบก่อนจึงจะจัดการ AirAccount ได้",
    relogin: "ไปยังหน้าเข้าสู่ระบบ",
    sessionStale: "คุณเข้าสู่ระบบไว้นานเกินไป โปรดเข้าสู่ระบบอีกครั้งก่อนผูก",
  },
} as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Inlined WebAuthn helpers for the AirAccount ceremonies: hand-written base64url
// <-> ArrayBuffer conversion and PublicKeyCredential (de)serialization, so the
// pages need no bundler and no external resources (the CSP only allows the
// nonce'd inline script). Only embedded when AIRACCOUNT=on.
const WEBAUTHN_HELPERS = `
function b64urlToBuffer(value) {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}
function bufferToB64url(buffer) {
  const bytes = new Uint8Array(buffer);
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
}
function publicKeyOptionsToNative(options) {
  options.challenge = b64urlToBuffer(options.challenge);
  if (options.user) options.user.id = b64urlToBuffer(options.user.id);
  for (const list of [options.allowCredentials, options.excludeCredentials]) {
    for (const credential of list ?? []) credential.id = b64urlToBuffer(credential.id);
  }
  return options;
}
function publicKeyCredentialToJson(credential) {
  const response = credential.response;
  const inner = { clientDataJSON: bufferToB64url(response.clientDataJSON) };
  if (response.attestationObject !== undefined) inner.attestationObject = bufferToB64url(response.attestationObject);
  if (response.authenticatorData !== undefined) inner.authenticatorData = bufferToB64url(response.authenticatorData);
  if (response.signature !== undefined) inner.signature = bufferToB64url(response.signature);
  if (response.userHandle !== undefined && response.userHandle !== null) inner.userHandle = bufferToB64url(response.userHandle);
  if (response.transports !== undefined) inner.transports = response.transports;
  return {
    id: credential.id,
    rawId: bufferToB64url(credential.rawId),
    type: credential.type,
    ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {}),
    clientExtensionResults: credential.getClientExtensionResults(),
    response: inner,
  };
}
`;

export function languageOf(request: Request): Language {
  const accept = (request.headers.get("accept-language") ?? "").toLowerCase();
  return accept.startsWith("th") ? "th" : accept.startsWith("zh") ? "zh" : "en";
}

/** The copy for one language with the deployment's brand name filled in. */
function copyFor(language: Language, brand: string) {
  const c = copy[language];
  return { ...c, signIn: c.signIn.replace("{brand}", brand) };
}

export function page(language: Language, title: string, oauthQuery: string, content: string, script: string, managePasskeys: boolean, brand: string,
  options: { wide?: boolean; logo?: boolean; mascot?: boolean; product?: string; width?: number; style?: string; restartUrl?: string | null } = {}): Response {
  const nonce = crypto.randomUUID();
  // The provider refuses the signed query after `exp`. Send the time left, not
  // the time of day: the device's clock may be wrong.
  const exp = Number(new URLSearchParams(oauthQuery).get("exp"));
  const expiresIn = exp ? exp * 1000 - Date.now() : null;
  const t = managePasskeys ? { ...copyFor(language, brand), ...airAccountCopy[language] } : copyFor(language, brand);
  const shown = options.product ?? brand;
  if (options.product) t.signIn = title;
  const html = `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : language === "th" ? "th" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · ${escapeHtml(shown)}</title>
<style nonce="${nonce}">
  :root{color-scheme:light;--bg:#f6f7f9;--fg:#1c1e21;--muted:#6b7280;--line:#e2e5ea;--card:#fff;--brand:#0b5fff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);min-height:100vh;display:flex;align-items:center;justify-content:center;
    font:15px/1.7 ui-sans-serif,system-ui,-apple-system,"PingFang SC","Noto Sans SC",sans-serif}
  .card{width:min(${options.width ?? (options.wide ? 760 : 400)}px,calc(100% - 32px));background:var(--card);border:1px solid var(--line);border-radius:16px;
    padding:32px 28px;box-shadow:0 6px 24px rgba(0,0,0,.05)}
  .brand{margin:0 0 6px;font-size:13px;font-weight:700;letter-spacing:.04em;color:var(--brand)}
  h1{font-size:21px;margin:0 0 4px}
  .sub{margin:0 0 20px;font-size:13.5px;color:var(--muted)}
  input,textarea{width:100%;padding:11px 14px;border-radius:10px;border:1px solid var(--line);background:var(--bg);font:inherit}
  input[type=checkbox]{width:auto;accent-color:var(--brand)}
  textarea{resize:vertical;display:block}
  label{margin-top:8px;min-width:0}
  .logo{float:left;margin-right:10px;object-fit:contain}
  .mascot{display:block;width:96px;height:105px;margin:0 auto 12px;object-fit:contain}
  button.social{gap:10px}
  button.social .mark{width:18px;height:18px;flex:none}
  article{border-top:1px solid var(--line);margin-top:20px;overflow-wrap:anywhere}
  article dd{white-space:pre-wrap}
  article button{width:auto;display:inline-flex}
  a{color:var(--brand);text-underline-offset:3px}
  input.otp{text-align:center;font-size:22px;letter-spacing:.35em;font-variant-numeric:tabular-nums}
  a.primary{text-decoration:none}
  button,a.primary{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin-top:10px;padding:10px 18px;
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
${options.style ?? ""}
${brand === "AAStar" ? `  /* AAStar palette, matching the home page (colors from the logo) */
  :root{--brand:#c8431b;--fg:#141b2d}
  button:not(.secondary):not(.link){border-color:transparent;background:linear-gradient(135deg,#f28c28,#e4512f);color:#141b2d}
  .brand{color:#141b2d}` : ""}
</style>
</head>
<body>
<main class="card" data-oauth-query="${escapeHtml(oauthQuery)}">
  ${options.mascot ? `<img class="mascot" src="${DORIS_MASCOT_PATH}" width="96" height="105" alt="Doris">` : ""}
  ${options.logo && brand === "AAStar" ? `<a href="/"><img class="logo" src="${BRAND_LOGO_PATH}" width="48" height="48" alt="AAStar"></a>` : ""}
  <p class="brand">${escapeHtml(shown)}</p>
  <h1>${escapeHtml(title)}</h1>
  <div id="content">${content}
  </div>
  <div id="expired" hidden>
    <p role="alert">${escapeHtml(t.expired)}</p>
    ${options.restartUrl ? `<a class="primary" href="${escapeHtml(options.restartUrl)}">${escapeHtml(t.restart)}</a>` : ""}
  </div>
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
function showExpired() {
  document.querySelector("h1").textContent = ${JSON.stringify(title)};
  document.querySelector("#content").hidden = true;
  document.querySelector("#expired").hidden = false;
  showStatus("");
}
const expiresIn = ${JSON.stringify(expiresIn)};
const openedAt = Date.now();
/** Whether the signed request ends within \`margin\` milliseconds. */
function expiresWithin(margin) {
  return expiresIn !== null && Date.now() - openedAt + margin >= expiresIn;
}
function checkExpired() {
  if (expiresWithin(0)) showExpired();
}
if (expiresIn !== null) {
  checkExpired();
  setInterval(checkExpired, 1000);
  // Timers stop while a device sleeps or a tab is in the background.
  document.addEventListener("visibilitychange", checkExpired);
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
    if (payload?.error === "invalid_signature") {
      showExpired();
      throw new FeedbackError("");
    }
    ${managePasskeys ? "const error =" : "throw"} new FeedbackError(response.status === 429 ? t.rateLimited : (t.failed + (payload?.code ? " (" + payload.code + ")" : "")));${managePasskeys ? `
    error.status = response.status;
    throw error;` : ""}
  }
  return response.json();
}
// Only three kinds of post-login targets are followed:
//  1. same-origin /consent or /sign-in pages of this service;
//  2. a native app callback (e.g. dev.pilothouse.passport:/callback) that is
//     exactly the redirect_uri of this signed authorization request (the query
//     string may only carry what the server appends: code, state, iss);
//  3. a web callback matching the registered path and any fixed query params.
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
  const registered = new URL(expected);
  const actual = new URL(url.href);
  for (const key of ["code", "state", "iss", "error", "error_description", "error_uri"]) {
    actual.searchParams.delete(key);
    registered.searchParams.delete(key);
  }
  return actual.href === registered.href ? url.href : null;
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
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}

// Inline marks keyed by Better Auth provider id. An id without an entry renders text.
const SOCIAL_MARKS: Record<string, string> = {
  google: `<svg class="mark" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"/><path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"/><path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0124 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"/><path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 01-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"/></svg>`,
  github: `<svg class="mark" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`,
};

function withoutOAuthErrorParams(search: string): string {
  const body = search.startsWith("?") ? search.slice(1) : search;
  if (!body) return "";
  return body.split("&").filter((part) => {
    const raw = part.split("=", 1)[0] ?? "";
    let name = raw;
    try { name = decodeURIComponent(raw.replace(/\+/g, " ")); } catch { name = raw; }
    return name !== "error" && name !== "error_description" && name !== "error_uri";
  }).join("&");
}

export function signInPage(
  request: Request,
  airAccount: boolean,
  brand: string,
  providers: readonly { id: string; name: string }[] = [],
  restartUrl: string | null = null,
): Response {
  const language = languageOf(request);
  const t = copyFor(language, brand);
  const url = new URL(request.url);
  // Keep signed authorization parameters byte-for-byte intact. A standalone
  // local return path must never be submitted as an oauth_query.
  const cleaned = withoutOAuthErrorParams(url.search);
  const query = url.searchParams.has("client_id") ? cleaned : "";
  const providerError = url.searchParams.get("error");
  const target = url.searchParams.get("next");
  const next = airAccount && !query && target && ["/apply", "/admin/communities", "/airaccount"].includes(target)
    ? target : null;
  // One button per provider Better Auth actually configured. The click calls
  // /sign-in/social and follows the URL that endpoint returns.
  const social = providers.filter((provider) => provider.id && provider.name);
  // This deployment is iDoris Passport. The heading is the action, not "sign in to iDoris".
  const product = brand === "iDoris" ? "iDoris Passport" : undefined;
  const heading = product ? (language === "zh" ? "登录" : language === "th" ? "เข้าสู่ระบบ" : "Sign in") : t.signIn;
  const socialHtml = social.length === 0 ? "" : `
  <p class="center">${escapeHtml(t.or)}</p>
  ${social.map((provider) => `<button type="button" class="secondary social" data-social="${escapeHtml(provider.id)}">${SOCIAL_MARKS[provider.id] ?? ""}<span>${escapeHtml(t.continueWith.replace("{name}", provider.name))}</span></button>`).join("\n  ")}`;
  return page(language, heading, query, `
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
  </form>${socialHtml}${airAccount ? `
  ${social.length ? "" : `<p class="center">${airAccountCopy[language].orDivider}</p>`}
  <button id="airaccount-login" type="button" class="secondary">${airAccountCopy[language].airAccountLogin}</button>` : ``}`, `
if (${JSON.stringify(providerError === "access_denied")}) showStatus(t.providerDenied, "error");
else if (${JSON.stringify(Boolean(providerError))}) showStatus(t.failed, "error");
function finishSignIn(result) {
  if (followRedirect(result)) return;
  const next = ${JSON.stringify(next)};
  if (next) window.location.assign(next);
  else showStatus(t.signedIn);
}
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
  // Do not send a code there is no time left to read and type.
  if (expiresWithin(60_000)) return showExpired();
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
    finishSignIn(result);
  } catch (error) {
    showStatus(error instanceof FeedbackError ? error.message : t.failed, "error");
  } finally {
    verifyButton.disabled = false;
  }
});${social.length ? `
function providerAuthorizeUrl(value) {
  if (typeof value !== "string") return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:") return null;
  return url.href;
}
for (const button of document.querySelectorAll("[data-social]")) {
  button.addEventListener("click", async () => {
    const provider = button.getAttribute("data-social");
    button.disabled = true;
    try {
      const result = await api("/sign-in/social", {
        provider,
        callbackURL: ${JSON.stringify(next || "/")},
        errorCallbackURL: ${JSON.stringify(`/sign-in${cleaned ? `?${cleaned}` : ""}`)},
        ...(oauthQuery ? { oauth_query: oauthQuery } : {}),
      });
      const target = result && result.redirect === true ? providerAuthorizeUrl(result.url) : null;
      if (!target) throw new FeedbackError(t.badRedirect);
      window.location.assign(target);
    } catch (error) {
      showStatus(error instanceof FeedbackError ? error.message : t.failed, "error");
      button.disabled = false;
    }
  });
}` : ``}${airAccount ? `
${WEBAUTHN_HELPERS}
document.querySelector("#airaccount-login").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { challengeId, options } = await api("/airaccount/sign-in/options", {});
    const credential = await navigator.credentials.get({ publicKey: publicKeyOptionsToNative(options) });
    const result = await api("/airaccount/sign-in/verify", {
      challengeId,
      response: publicKeyCredentialToJson(credential),
      ...(oauthQuery ? { oauth_query: oauthQuery } : {}),
    });
    // Like the email-otp sign-in: with a signed OAuth request the answer is
    // the next step (consent page or app callback), followed right away.
    finishSignIn(result);
  } catch (error) {
    showStatus(error instanceof FeedbackError ? error.message : t.failed, "error");
  } finally {
    button.disabled = false;
  }
});
` : ``}
`, false, brand, { logo: airAccount, mascot: brand === "iDoris" && brandLogo(brand) !== null, product, restartUrl });
}

export function consentPage(request: Request, brand: string, airAccount = false, restartUrl: string | null = null): Response {
  const language = languageOf(request);
  const t = copyFor(language, brand);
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
`, false, brand, { logo: airAccount, restartUrl });
}

/**
 * The /airaccount page (only served while AIRACCOUNT=on): lists the signed-in
 * user's bound AirAccount passkeys and offers to bind a new one. Authentication
 * itself is enforced by the API (status / register endpoints require a session;
 * register additionally requires a fresh one) — here a 401/403 just turns
 * into a sign-in link.
 */
export function airAccountPage(request: Request, brand: string): Response {
  const language = languageOf(request);
  const t = airAccountCopy[language];
  const query = new URL(request.url).search.replace(/^\?/, "");
  return page(language, t.airAccountTitle, query, `
  <p class="sub">${t.airAccountSubtitle}</p>
  <p id="no-passkeys" class="sent-to" hidden>${t.noPasskeys}</p>
  <dl id="passkeys"></dl>
  <button id="bind" type="submit">${t.bind}</button>
  <p class="center" id="login-row" hidden>
    <span id="login-note">${t.needLogin}</span>
    <a href="/sign-in?next=/airaccount" id="login-link">${t.relogin}</a>
  </p>`, `
${WEBAUTHN_HELPERS}
const bindButton = document.querySelector("#bind");
const passkeysList = document.querySelector("#passkeys");
const noPasskeys = document.querySelector("#no-passkeys");
const loginRow = document.querySelector("#login-row");
const loginNote = document.querySelector("#login-note");
function showLoginPrompt(stale) {
  loginNote.textContent = stale ? t.sessionStale : t.needLogin;
  loginRow.hidden = false;
  bindButton.hidden = true;
  noPasskeys.hidden = true;
  passkeysList.hidden = true;
}
async function loadStatus() {
  try {
    const status = await api("/airaccount/status");
    const passkeys = status?.passkeys ?? [];
    passkeysList.replaceChildren(...passkeys.map((passkey) => {
      const dt = document.createElement("dt");
      dt.textContent = "${t.boundPasskeys}";
      const dd = document.createElement("dd");
      dd.textContent = passkey.credentialId.slice(0, 16) + "… (kms: " + passkey.kmsKeyId + ")";
      const fragment = document.createDocumentFragment();
      fragment.append(dt, dd);
      return fragment;
    }));
    noPasskeys.hidden = passkeys.length > 0;
    passkeysList.hidden = passkeys.length === 0;
  } catch (error) {
    if (error instanceof FeedbackError && (error.status === 401 || error.status === 403)) showLoginPrompt(false);
    else showStatus(error instanceof FeedbackError ? error.message : t.failed, "error");
  }
}
bindButton.addEventListener("click", async () => {
  bindButton.disabled = true;
  try {
    const { challengeId, options } = await api("/airaccount/register/options", {});
    const credential = await navigator.credentials.create({ publicKey: publicKeyOptionsToNative(options) });
    await api("/airaccount/register/verify", {
      challengeId,
      response: publicKeyCredentialToJson(credential),
    });
    showStatus(t.boundOk);
    await loadStatus();
  } catch (error) {
    if (error instanceof FeedbackError && (error.status === 401 || error.status === 403)) showLoginPrompt(true);
    else showStatus(error instanceof FeedbackError ? error.message : t.failed, "error");
  } finally {
    bindButton.disabled = false;
  }
});
loadStatus();
`, true, brand, { logo: true });
}
