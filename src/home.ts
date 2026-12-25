import { integrationClientId, webUrl, type VerifiedClient } from "./community-applications.ts";
import { BETTER_AUTH_AIRACCOUNT_CALLBACK_PATH as CALLBACK_PATH } from "./trusted-clients.ts";
import { escapeHtml, languageOf } from "./pages.ts";

export interface ListedSite {
  name: string;
  url: string;
  description: string;
  demo?: boolean;
}

const copy = {
  zh: {
    title: "用 AirAccount 登录所有社区",
    product: "Passport",
    lede: "用 Passkey（指纹或面容）登录。账号自带链上账户。社区网站不用管理密码。",
    apply: "申请接入",
    demoSite: "看演示站",
    whatTitle: "这是什么",
    whatBody: "{brand} Passport 是 AirAccount 的登录服务，也是标准的 OpenID Connect 发行方。社区网站把「用 AirAccount 登录」按钮接到这里。用户在这里用 Passkey 登录、同意授权，然后回到社区网站。",
    stage: "目前是测试阶段：Sepolia 测试网，版本 0.1.0-alpha。",
    valueTitle: "能做什么",
    forPeople: "对用户",
    forSites: "对社区",
    people: [
      "一个账号登录所有已经接入的社区。",
      "用 Passkey 登录，没有密码可以忘记或泄露。",
      "账号背后是你自己的链上账户（AirAccount），之后可以转账、免 gas。",
      "社区网站拿不到你的邮箱。",
    ],
    sitesValue: [
      "不用保存密码，也不用做验证码和找回。",
      "用户同意后，你拿到已验证的钱包地址，可以发积分、空投，或按 SBT / 代币设门槛。",
      "开源、免费。标准 OIDC，不锁定在某一家实现上。",
    ],
    usingTitle: "在用的站点",
    empty: "还没有站点，来做第一个",
    demoBadge: "演示",
    stepsTitle: "三步接入",
    stepsLabel: "接入步骤",
    step1: "申请接入",
    step1Body: "在 /apply 提交社区介绍和回调地址（形如 https://你的站点/api/auth/callback/airaccount）。管理员审核通过后，邮件把 client_id 发给你。",
    step2: "交给 AI 集成",
    step2Body: "填入 client_id 和你的站点地址。下面的提示词会跟着变。复制后交给负责改这个网站的 AI。",
    step3: "部署并验证",
    step3Body: "部署后点一次「用 AirAccount 登录」，走完 Passport 的登录和授权。回到你的站点时就应该已经登录。如果出现 redirect_uri 错误，说明回调地址和申请时填的不一致。",
    clientLabel: "client_id",
    siteLabel: "你的站点地址",
    verified: "已核验", unverified: "未核验，请确认 client_id 来自审核通过邮件",
    routeHint: "这个回调需要由你的服务端路由交给 Better Auth 处理。",
    promptLabel: "提示词",
    tabBetter: "已用 Better Auth",
    tabOidc: "其他框架（标准 OIDC）",
    tabFresh: "还没有网站",
    copy: "复制",
    copied: "已复制",
    copyManual: "复制失败，文本已选中，请手动复制",
    placeholderClient: "<你的 client_id>",
    placeholderSite: "https://你的站点",
    techTitle: "技术信息",
    issuer: "发行方",
    discovery: "发现地址",
    scope: "scope",
    claims: "claims",
    callback: "回调路径",
    plugin: "插件",
    source: "源码",
    footerPasskey: "管理我的 Passkey",
    prompts: {
      better: [
        "请给这个网站加上「用 AirAccount 登录」。",
        "参考：https://github.com/AAStarCommunity/better-auth-airaccount （README「Integration（社区网站接入）」一节；examples/community-site-worker 是完整示例）",
        "发行方：{origin}",
        "client_id：{client_id}",
        "回调地址：{callback}",
        "做法：安装 @aastar/better-auth-airaccount，在 Better Auth 配置里用 genericOAuth({ config: [airAccountProvider({ clientId: {client_json}{redirect_option} })] })（airAccountProvider 从 \"@aastar/better-auth-airaccount/provider\" 导入）；页面加「用 AirAccount 登录」按钮，调用 authClient.signIn.social({ provider: \"airaccount\", callbackURL: \"/\" })。",
        "{route_hint}钱包地址只从验签通过的 ID token 的 wallet_address 读取，不接受前端传值。",
        "做完告诉我要设置哪些环境变量。",
      ].join("\n"),
      oidc: [
        "请给这个网站加上「用 AirAccount 登录」，使用标准 OpenID Connect。",
        "发行方：{origin}",
        "发现地址：{origin}/.well-known/openid-configuration",
        "授权方式：授权码 + PKCE（S256）。公开客户端，没有 client secret。",
        "scope：\"openid wallet\"",
        "claims：wallet_address、chain_id，以及 sub。",
        "client_id：{client_id}",
        "回调地址：{callback}",
        "做法：用这个项目现有的 OAuth/OIDC 库接上面的发行方。钱包地址只从验签通过的 ID token 的 wallet_address 读取，不接受前端传值。",
        "做完告诉我要设置哪些环境变量。",
      ].join("\n"),
      fresh: [
        "我还没有网站。请克隆 https://github.com/AAStarCommunity/better-auth-airaccount 里的 examples/community-site-worker，按它的 README 部署到 Cloudflare Workers：创建 D1、设置 BETTER_AUTH_SECRET、执行 wrangler deploy。把 client_id 和域名填进 wrangler.jsonc。",
        "发行方：{origin}",
        "client_id：{client_id}",
        "站点地址：{site}",
        "回调地址：{callback}",
      ].join("\n"),
    },
  },
  en: {
    title: "Sign in to every community with AirAccount",
    product: "Passport",
    lede: "Sign in with a passkey (fingerprint or face). The account brings its own on-chain account. Community sites do not manage passwords.",
    apply: "Apply to connect",
    demoSite: "View the demo",
    whatTitle: "What this is",
    whatBody: "{brand} Passport is AirAccount's sign-in service: a standard OpenID Connect issuer. A community site points its \"Sign in with AirAccount\" button here. The person signs in with a passkey, consents, and returns to that site.",
    stage: "This is a test release: Sepolia testnet, version 0.1.0-alpha.",
    valueTitle: "What you get",
    forPeople: "For people",
    forSites: "For a community",
    people: [
      "One account for every community that has connected.",
      "Sign in with a passkey. There is no password to forget or leak.",
      "Behind the account is your own on-chain account (AirAccount). You can transfer and send gasless transactions later.",
      "The community site does not receive your email.",
    ],
    sitesValue: [
      "You do not store passwords, and you do not build verification codes or password reset.",
      "After the person consents, you receive a verified wallet address. You can use it for points, airdrops, or gates based on SBTs or tokens.",
      "Open source and free to use. Standard OIDC, so you are not locked to one implementation.",
    ],
    usingTitle: "Sites using it",
    empty: "No sites yet. Be the first",
    demoBadge: "Demo",
    stepsTitle: "Connect in three steps",
    stepsLabel: "Connection steps",
    step1: "Apply to connect",
    step1Body: "Submit your community description and callback URL at /apply (for example https://your.site/api/auth/callback/airaccount). After review, an admin emails you the client_id.",
    step2: "Hand it to an AI",
    step2Body: "Enter the client_id and your site URL. The prompt below updates as you type. Copy it to the AI that will change the site.",
    step3: "Deploy and check",
    step3Body: "After deploy, click \"Sign in with AirAccount\" once. Finish Passport sign-in and consent. You should be signed in when you return to the site. A redirect_uri error means the callback does not match the one in the application.",
    clientLabel: "client_id",
    siteLabel: "Your site URL",
    verified: "Verified", unverified: "Unverified. Check that the client_id came from your approval email.",
    routeHint: "Your server route must forward this callback to Better Auth.",
    promptLabel: "Prompt",
    tabBetter: "Already on Better Auth",
    tabOidc: "Other frameworks (standard OIDC)",
    tabFresh: "No site yet",
    copy: "Copy",
    copied: "Copied",
    copyManual: "Copy failed. The text is selected — copy it manually.",
    placeholderClient: "<your client_id>",
    placeholderSite: "https://your.site",
    techTitle: "Technical details",
    issuer: "Issuer",
    discovery: "Discovery",
    scope: "scope",
    claims: "claims",
    callback: "Callback path",
    plugin: "Plugin",
    source: "Source",
    footerPasskey: "Manage my passkeys",
    prompts: {
      better: [
        "Add \"Sign in with AirAccount\" to this site.",
        "Reference: https://github.com/AAStarCommunity/better-auth-airaccount (README section \"Integration\"; examples/community-site-worker is a complete example)",
        "Issuer: {origin}",
        "client_id: {client_id}",
        "Callback URL: {callback}",
        "How: install @aastar/better-auth-airaccount and use genericOAuth({ config: [airAccountProvider({ clientId: {client_json}{redirect_option} })] }) in the Better Auth config (import airAccountProvider from \"@aastar/better-auth-airaccount/provider\"). Add a \"Sign in with AirAccount\" button that calls authClient.signIn.social({ provider: \"airaccount\", callbackURL: \"/\" }).",
        "{route_hint}Read the wallet address only from wallet_address on the verified ID token. Do not accept it from the frontend.",
        "When finished, tell me which environment variables to set.",
      ].join("\n"),
      oidc: [
        "Add \"Sign in with AirAccount\" to this site using standard OpenID Connect.",
        "Issuer: {origin}",
        "Discovery: {origin}/.well-known/openid-configuration",
        "Grant: authorization code with PKCE S256. Public client, no client secret.",
        "scope: \"openid wallet\"",
        "claims: wallet_address, chain_id, and sub.",
        "client_id: {client_id}",
        "Callback URL: {callback}",
        "How: use this project's existing OAuth/OIDC library against the issuer above. Read the wallet address only from wallet_address on the verified ID token. Do not accept it from the frontend.",
        "When finished, tell me which environment variables to set.",
      ].join("\n"),
      fresh: [
        "I do not have a site yet. Clone examples/community-site-worker from https://github.com/AAStarCommunity/better-auth-airaccount and deploy it to Cloudflare Workers by following its README: create a D1 database, set BETTER_AUTH_SECRET, and run wrangler deploy. Put the client_id and the domain into wrangler.jsonc.",
        "Issuer: {origin}",
        "client_id: {client_id}",
        "Site URL: {site}",
        "Callback URL: {callback}",
      ].join("\n"),
    },
  },
} as const;

const PLUGIN = "@aastar/better-auth-airaccount";
const PLUGIN_REPO = "https://github.com/AAStarCommunity/better-auth-airaccount";
const PASSPORT_REPO = "https://github.com/iDoris-ai/idoris-passport";
const DEMO_SITE = "https://cos72.aastar.io";

function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function promptSite(raw: string | null, environment: string) {
  if (!raw || /[?#]/.test(raw)) return "";
  const url = webUrl(raw);
  if (!url) return "";
  if (url.protocol === "https:") return raw;
  if (environment === "local" && url.hostname === "localhost" && /^http:\/\/localhost(?=[:/?]|$)/i.test(raw)) return raw;
  return "";
}

/** https URLs only. Credentialed or unparsable values are not linked. */
function httpsHref(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
  return url.href;
}

function list(items: readonly string[]): string {
  return `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;
}

function siteCard(site: ListedSite, demoLabel: string): string {
  const href = httpsHref(site.url);
  const name = escapeHtml(site.name);
  const title = href ? `<a href="${escapeHtml(href)}">${name}</a>` : name;
  const badge = site.demo === true ? `<span class="badge">${demoLabel}</span>` : "";
  return `<article class="card site"><h3>${title}${badge}</h3><p>${escapeHtml(site.description)}</p></article>`;
}

export function homePage(request: Request, brand: string, sites: ListedSite[], logoPath: string | null, environment = "production",
  verified: VerifiedClient | null = null): Response {
  const language = languageOf(request);
  // The home page has no Thai copy yet: a th request gets the English page.
  const t = copy[language === "zh" ? "zh" : "en"];
  const pageUrl = new URL(request.url);
  const origin = pageUrl.origin;
  const clientId = integrationClientId(pageUrl.searchParams.get("client_id"));
  if (verified?.clientId !== clientId) verified = null;
  const site = (verified ? verified.site.split(/[?#]/)[0] : promptSite(pageUrl.searchParams.get("site"), environment)).replace(/\/+$/, "");
  const callback = verified?.callback ?? (site || t.placeholderSite) + CALLBACK_PATH;
  const custom = new URL(callback).pathname !== CALLBACK_PATH || callback.includes("?");
  const nonce = crypto.randomUUID();
  const brandText = escapeHtml(brand);
  const discovery = `${origin}/.well-known/openid-configuration`;
  const what = escapeHtml(t.whatBody).replace("{brand}", () => brandText);
  const client = clientId || t.placeholderClient;
  const values: Record<string, string> = {
    client_id: client, client_json: JSON.stringify(client), site: site || t.placeholderSite, origin,
    callback, redirect_option: custom ? ", redirectURI: " + JSON.stringify(callback) : "",
    route_hint: custom ? t.routeHint + "\n" : "",
  };
  const prompts = Object.fromEntries(Object.entries(t.prompts).map(([name, template]) => [
    name, template.replace(/\{(\w+)\}/g, (_, key: string) => values[key]),
  ]));
  const logo = logoPath === null
    ? ""
    : `<img src="${escapeHtml(logoPath)}" alt="" width="44" height="44">`;
  const siteList = sites.length === 0
    ? `<div class="card empty"><p>${t.empty}</p><a class="btn btn-primary" href="/apply">${t.apply}</a></div>`
    : `<div class="sites">${sites.map((item) => siteCard(item, t.demoBadge)).join("")}</div>`;
  const html = `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${logoPath ? `<link rel="icon" href="${escapeHtml(logoPath)}" type="image/webp">` : ""}
<title>${escapeHtml(t.title)} · ${brandText} ${t.product}</title>
<style nonce="${nonce}">
  :root{color-scheme:light;--navy:#141b2d;--orange:#f28c28;--heat:#ee6430;--blue:#2253c7;--bg:#f6f7f9;--fg:#141b2d;--muted:#3d4b63;--line:#e2e5ea;--card:#fff}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.7 ui-sans-serif,system-ui,-apple-system,"PingFang SC","Noto Sans SC",sans-serif}
  a{color:var(--blue)}
  :focus-visible{outline:3px solid var(--orange);outline-offset:3px}
  .wrap{width:min(1040px,calc(100% - 32px));margin:0 auto}
  .hero{background:
    radial-gradient(880px 420px at 100% -10%,rgba(242,140,40,.38),transparent 56%),
    radial-gradient(640px 360px at -8% 110%,rgba(34,83,199,.5),transparent 52%),
    var(--navy);color:#f4f6fb}
  .hero-inner{padding:56px 0 64px}
  .wordmark{display:flex;align-items:center;gap:12px;margin:0 0 18px;font-weight:750;letter-spacing:.02em}
  .wordmark img{display:block;width:40px;height:48px;object-fit:contain}
  h1{margin:0;max-width:16em;font-size:clamp(32px,5vw,48px);line-height:1.18;letter-spacing:-.02em}
  .lede{max-width:40em;margin:16px 0 0;color:#e4e8f2}
  .actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:28px}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 18px;border-radius:999px;border:1px solid transparent;font:inherit;font-weight:750;text-decoration:none;cursor:pointer}
  .btn-primary{background:linear-gradient(135deg,var(--orange),var(--heat));color:var(--navy)}
  .btn-primary:focus-visible{outline-color:var(--navy)}
  .btn-ghost{background:transparent;color:#fff;border-color:rgba(255,255,255,.6)}
  .hero .btn-ghost:focus-visible{outline-color:#fff}
  main{display:grid;gap:28px;padding:36px 0 56px}
  section h2{margin:0 0 12px;font-size:22px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px}
  .stage{margin:14px 0 0;color:var(--muted)}
  .split,.sites,.step-tabs{display:grid;gap:14px}
  .split{grid-template-columns:1fr 1fr}
  .sites{grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
  .card h3{margin:0 0 8px;font-size:18px}
  .card h3::before{content:"";display:block;width:36px;height:4px;margin-bottom:10px;border-radius:4px;background:linear-gradient(90deg,var(--orange),#e4512f)}
  .site h3::before{display:none}
  ul{margin:0;padding-left:1.15em}
  li+li{margin-top:6px}
  .site h3{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  .site p,.empty p{margin:0;color:var(--muted)}
  .badge{padding:2px 8px;border-radius:999px;background:#fff1e4;color:#8a3414;font-size:12px;font-weight:750}
  .empty .btn{margin-top:14px}
  .step-tabs{grid-template-columns:repeat(3,1fr);margin:0 0 14px}
  .step-tab{display:flex;gap:12px;align-items:center;width:100%;margin:0;padding:16px;border:1px solid var(--line);border-radius:16px;background:var(--card);color:inherit;font:inherit;font-weight:700;text-align:left;cursor:pointer}
  .step-tab[aria-selected="true"]{box-shadow:inset 0 0 0 2px #e4512f}
  .num{display:inline-flex;flex:none;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;background:linear-gradient(135deg,var(--orange),var(--heat));color:var(--navy);font-weight:800}
  .step-panel p{margin:0 0 14px}
  .fields{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px}
  label{display:grid;gap:6px;font-size:13px;font-weight:700;color:var(--muted)}
  input,textarea{width:100%;padding:11px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:inherit;font:14px/1.6 ui-monospace,sfmono-regular,menlo,consolas,monospace}
  textarea{min-height:220px;resize:vertical;white-space:pre-wrap}
  .prompt-tabs{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
  .prompt-tab{min-height:40px;padding:8px 12px;border:1px solid var(--line);border-radius:999px;background:#fff;color:inherit;font:inherit;font-weight:700;cursor:pointer}
  .prompt-tab[aria-selected="true"]{border-color:transparent;background:linear-gradient(135deg,var(--orange),var(--heat));color:var(--navy)}
  [hidden]{display:none !important}
  .prompt-kicker{margin:0 0 8px;font-weight:750}
  .copy-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:12px}
  #copy-status{min-height:1.4em;font-weight:700;color:#0a7a43}
  .specs{display:grid;grid-template-columns:9em 1fr;gap:8px 16px;margin:0}
  dt{color:var(--muted)}
  dd{margin:0;overflow-wrap:anywhere;font-family:ui-monospace,sfmono-regular,menlo,consolas,monospace;font-size:14px}
  footer{background:var(--navy);color:#d7dce8}
  .footer-inner{display:flex;flex-wrap:wrap;gap:8px 18px;justify-content:space-between;padding:22px 0}
  footer a{color:#c5d4ff}
  footer p{margin:0}
  @media (max-width:720px){
    .hero-inner{padding:36px 0 42px}
    .split,.step-tabs,.fields{grid-template-columns:1fr}
    .specs{grid-template-columns:1fr}
  }
</style>
</head>
<body>
<header class="hero">
  <div class="wrap hero-inner">
    <p class="wordmark">${logo}<span>${brandText} ${t.product}</span></p>
    <h1>${escapeHtml(t.title)}</h1>
    <p class="lede">${escapeHtml(t.lede)}</p>
    <div class="actions">
      <a class="btn btn-primary" href="/apply">${t.apply}</a>
      <a class="btn btn-ghost" href="${DEMO_SITE}">${t.demoSite}</a>
    </div>
  </div>
</header>
<main>
  <section class="wrap">
    <h2>${t.whatTitle}</h2>
    <div class="card">
      <p>${what}</p>
      <p class="stage">${t.stage}</p>
    </div>
  </section>
  <section class="wrap">
    <h2>${t.valueTitle}</h2>
    <div class="split">
      <article class="card"><h3>${t.forPeople}</h3>${list(t.people)}</article>
      <article class="card"><h3>${t.forSites}</h3>${list(t.sitesValue)}</article>
    </div>
  </section>
  <section class="wrap">
    <h2>${t.usingTitle}</h2>
    ${siteList}
  </section>
  <section class="wrap" id="steps">
    <h2>${t.stepsTitle}</h2>
    <div class="step-tabs" role="tablist" aria-label="${t.stepsLabel}">
      <button type="button" class="step-tab" id="step-tab-1" role="tab" aria-selected="${!verified}" aria-controls="step-panel-1" data-step-tab><span class="num">1</span><span>${t.step1}</span></button>
      <button type="button" class="step-tab" id="step-tab-2" role="tab" aria-selected="${!!verified}" aria-controls="step-panel-2" data-step-tab><span class="num">2</span><span>${t.step2}</span></button>
      <button type="button" class="step-tab" id="step-tab-3" role="tab" aria-selected="false" aria-controls="step-panel-3" data-step-tab><span class="num">3</span><span>${t.step3}</span></button>
    </div>
    <p id="verification" role="status"${verified ? ' class="badge"' : ""}${pageUrl.searchParams.has("client_id") ? "" : " hidden"}>${verified ? t.verified : t.unverified}</p>
    <div class="card step-panel" id="step-panel-1" role="tabpanel" aria-labelledby="step-tab-1" data-step-panel>
      <p>${escapeHtml(t.step1Body).replace("/apply", '<a href="/apply">/apply</a>')}</p>
      <a class="btn btn-primary" href="/apply">${t.apply}</a>
    </div>
    <div class="card step-panel" id="step-panel-2" role="tabpanel" aria-labelledby="step-tab-2" data-step-panel>
      <p>${escapeHtml(t.step2Body)}</p>
      <div class="fields">
        <label>${t.clientLabel}<input id="client-id" spellcheck="false" autocomplete="off" value="${escapeHtml(clientId)}"></label>
        <label>${t.siteLabel}<input id="site-url" spellcheck="false" inputmode="url" autocomplete="off" value="${escapeHtml(site)}"></label>
      </div>
      <div class="prompt-tabs" role="tablist" aria-label="${t.promptLabel}">
        <button type="button" class="prompt-tab" id="prompt-tab-better" role="tab" aria-selected="true" aria-controls="prompt-better" data-prompt-tab="better">${t.tabBetter}</button>
        <button type="button" class="prompt-tab" id="prompt-tab-oidc" role="tab" aria-selected="false" aria-controls="prompt-oidc" data-prompt-tab="oidc">${t.tabOidc}</button>
        <button type="button" class="prompt-tab" id="prompt-tab-fresh" role="tab" aria-selected="false" aria-controls="prompt-fresh" data-prompt-tab="fresh">${t.tabFresh}</button>
      </div>
      <div data-prompt-panel="better"><p class="prompt-kicker">${t.tabBetter}</p><textarea id="prompt-better" readonly spellcheck="false" data-prompt-text="better">${escapeHtml(prompts.better)}</textarea></div>
      <div data-prompt-panel="oidc"><p class="prompt-kicker">${t.tabOidc}</p><textarea id="prompt-oidc" readonly spellcheck="false" data-prompt-text="oidc">${escapeHtml(prompts.oidc)}</textarea></div>
      <div data-prompt-panel="fresh"><p class="prompt-kicker">${t.tabFresh}</p><textarea id="prompt-fresh" readonly spellcheck="false" data-prompt-text="fresh">${escapeHtml(prompts.fresh)}</textarea></div>
      <div class="copy-row">
        <button type="button" class="btn btn-primary" id="copy-prompt">${t.copy}</button>
        <span id="copy-status" role="status"></span>
      </div>
    </div>
    <div class="card step-panel" id="step-panel-3" role="tabpanel" aria-labelledby="step-tab-3" data-step-panel>
      <p>${escapeHtml(t.step3Body)}</p>
    </div>
  </section>
  <section class="wrap">
    <h2>${t.techTitle}</h2>
    <div class="card">
      <dl class="specs">
        <dt>${t.issuer}</dt><dd><a href="${escapeHtml(origin)}/">${escapeHtml(origin)}</a></dd>
        <dt>${t.discovery}</dt><dd><a href="${escapeHtml(discovery)}">${escapeHtml(discovery)}</a></dd>
        <dt>${t.scope}</dt><dd>openid wallet</dd>
        <dt>${t.claims}</dt><dd>sub, wallet_address, chain_id</dd>
        <dt>${t.callback}</dt><dd>${CALLBACK_PATH}</dd>
        <dt>${t.plugin}</dt><dd>${PLUGIN}</dd>
        <dt>${t.source}</dt><dd><a href="${PLUGIN_REPO}">AAStarCommunity/better-auth-airaccount</a><br><a href="${PASSPORT_REPO}">iDoris-ai/idoris-passport</a></dd>
      </dl>
    </div>
  </section>
</main>
<footer>
  <div class="wrap footer-inner">
    <p>© AAStar · Mycelium Protocol</p>
    <p><a href="${PLUGIN_REPO}">AAStarCommunity/better-auth-airaccount</a> · <a href="${PASSPORT_REPO}">iDoris-ai/idoris-passport</a> · <a href="/airaccount">${t.footerPasskey}</a></p>
  </div>
</footer>
<script nonce="${nonce}">
const templates = ${scriptJson(t.prompts)};
const origin = ${scriptJson(origin)};
const verification = document.querySelector("#verification");
const placeholderClient = ${scriptJson(t.placeholderClient)};
const placeholderSite = ${scriptJson(t.placeholderSite)};
const copiedText = ${scriptJson(t.copied)};
const manualText = ${scriptJson(t.copyManual)};
const clientInput = document.querySelector("#client-id");
const siteInput = document.querySelector("#site-url");
const promptBoxes = [...document.querySelectorAll("[data-prompt-text]")];
// The initial prompts use the server's verified callback. Any edit drops it.
function editPrompts() {
  verification.className = "";
  verification.hidden = false;
  verification.textContent = ${scriptJson(t.unverified)};
  const client = clientInput.value.trim() || placeholderClient;
  const raw = siteInput.value.trim().replace(/\\/+$/, "");
  const site = raw && !/[?#]/.test(raw) ? raw : placeholderSite;
  const callback = site + "${CALLBACK_PATH}";
  let custom = false;
  try { custom = new URL(callback).pathname !== "${CALLBACK_PATH}"; } catch {}
  const values = { client_id: client, client_json: JSON.stringify(client), site, origin, callback,
    redirect_option: custom ? ", redirectURI: " + JSON.stringify(callback) : "",
    route_hint: custom ? ${scriptJson(t.routeHint)} + "\\n" : "" };
  for (const box of promptBoxes) {
    box.value = templates[box.dataset.promptText].replace(/\\{(\\w+)\\}/g, (_, key) => values[key]);
  }
}
clientInput.addEventListener("input", editPrompts);
siteInput.addEventListener("input", editPrompts);
siteInput.addEventListener("blur", () => {
  siteInput.value = siteInput.value.trim().replace(/\\/+$/, "");
});
function wireTabs(tabs, panels, onSelect, initial = 0) {
  function select(index, moveFocus) {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.tabIndex = on ? 0 : -1;
    });
    panels.forEach((panel, i) => { panel.hidden = i !== index; });
    if (onSelect) onSelect(index);
    if (moveFocus) tabs[index].focus();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(index, false));
    tab.addEventListener("keydown", (event) => {
      let next = null;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabs.length - 1;
      if (next === null) return;
      event.preventDefault();
      select(next, true);
    });
  });
  select(initial, false);
}
// Only a server-verified client opens step 2.
wireTabs([...document.querySelectorAll("[data-step-tab]")], [...document.querySelectorAll("[data-step-panel]")], undefined,
  ${verified ? 1 : 0});
wireTabs(
  [...document.querySelectorAll("[data-prompt-tab]")],
  [...document.querySelectorAll("[data-prompt-panel]")],
);
const copyStatus = document.querySelector("#copy-status");
document.querySelector("#copy-prompt").addEventListener("click", async () => {
  const box = document.querySelector("[data-prompt-panel]:not([hidden]) textarea") || promptBoxes[0];
  try {
    await navigator.clipboard.writeText(box.value);
    copyStatus.textContent = copiedText;
  } catch {
    box.focus();
    box.select();
    copyStatus.textContent = manualText;
  }
});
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
