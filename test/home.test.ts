import assert from "node:assert/strict";
import { test } from "node:test";
import { airAccountProvider } from "@aastar/better-auth-airaccount/provider";
import { homePage, type ListedSite } from "../src/home.ts";

const sites: ListedSite[] = [
  { name: "Cos72", url: "https://cos72.aastar.io", description: "演示社区", demo: true },
  { name: "<script>alert(1)</script>", url: "http://evil.example/phish", description: "bad <b>link</b>" },
  { name: "Town", url: "https://ok.example/path", description: "A town" },
];

function render(language: string, list: ListedSite[] = sites, logoPath: string | null = "/brand/logo.webp", query = "", environment = "production",
  verified: Parameters<typeof homePage>[5] = null) {
  const request = new Request(`https://passport.example.test/${query}`, {
    headers: { "accept-language": language },
  });
  return homePage(request, "AAStar", list, logoPath, environment, verified);
}

function nonceOf(response: Response, html: string): string {
  const csp = response.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
  assert.ok(nonce);
  assert.equal(
    csp,
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  );
  const tags = html.match(/<(?:script|style)\b[^>]*>/gi) ?? [];
  assert.ok(tags.length >= 2);
  for (const tag of tags) assert.ok(tag.includes(`nonce="${nonce}"`), tag);
  return nonce;
}

test("chinese page has the title, three steps, apply link, and discovery URL from the request origin", async () => {
  const response = render("zh-CN,zh;q=0.9");
  const html = await response.text();
  assert.equal(response.headers.get("content-type"), "text/html; charset=UTF-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  nonceOf(response, html);
  assert.match(html, /<html lang="zh-CN">/);
  assert.match(html, /<title>用 AirAccount 登录所有社区 · AAStar Passport<\/title>/);
  assert.match(html, /<h1>用 AirAccount 登录所有社区<\/h1>/);
  assert.match(html, /id="steps"/);
  assert.match(html, /申请接入/);
  assert.match(html, /交给 AI 集成/);
  assert.match(html, /部署并验证/);
  assert.match(html, /href="\/apply"/);
  assert.match(html, /href="https:\/\/passport\.example\.test\/\.well-known\/openid-configuration"/);
  assert.doesNotMatch(html, /Sign in to every community with AirAccount/);
  assert.match(html, /Sepolia/);
  assert.match(html, /0\.1\.0-alpha/);
  assert.match(html, /href="\/airaccount"/);
});

test("english page uses english copy and the same origin for discovery", async () => {
  const response = render("en-US,en;q=0.9");
  const html = await response.text();
  nonceOf(response, html);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<h1>Sign in to every community with AirAccount<\/h1>/);
  assert.match(html, /id="steps"/);
  assert.match(html, /Apply to connect/);
  assert.match(html, /Hand it to an AI/);
  assert.match(html, /Deploy and check/);
  assert.match(html, /href="\/apply"/);
  assert.match(html, /https:\/\/passport\.example\.test\/\.well-known\/openid-configuration/);
  assert.doesNotMatch(html, /用 AirAccount 登录所有社区/);
  assert.match(html, /Manage my passkeys/);
});

test("site names are escaped, non-https urls are not linked, and demos get a badge", async () => {
  const html = await render("zh-CN").text();
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /href="http:\/\/evil\.example/);
  assert.doesNotMatch(html, /bad <b>link<\/b>/);
  assert.match(html, /bad &lt;b&gt;link&lt;\/b&gt;/);
  assert.match(html, /href="https:\/\/ok\.example\/path"/);
  assert.match(html, /class="badge">演示/);
  assert.match(html, /<img\b[^>]*\ssrc="\/brand\/logo\.webp"/);
});

test("an empty site list asks for the first community", async () => {
  const html = await render("zh", []).text();
  assert.match(html, /还没有站点，来做第一个/);
  assert.match(html, /href="\/apply"/);
  assert.doesNotMatch(html, /class="badge"/);
});

test("logoPath null renders no image", async () => {
  const html = await render("en", sites, null).text();
  assert.doesNotMatch(html, /<img\b/);
  assert.match(html, /AAStar Passport/);
});

test("client_id and site query params prefill the prompt and strip a trailing slash", async () => {
  const response = render("zh-CN", [], null, "?client_id=client-123&site=https://town.example/");
  const html = await response.text();
  assert.match(html, /value="client-123"/);
  assert.match(html, /value="https:\/\/town\.example"/);
  assert.match(html, /client_id：client-123/);
  assert.match(html, /https:\/\/town\.example\/api\/auth\/callback\/airaccount/);
  assert.doesNotMatch(html, /https:\/\/town\.example\/\/api/);
  assert.match(html, /genericOAuth\(\{ config: \[airAccountProvider\(\{ clientId: &quot;client-123&quot; \}\)\] \}\)/);
});

test("a missing client_id or site leaves the placeholders", async () => {
  const html = await render("zh-CN", [], null).text();
  assert.match(html, /&lt;你的 client_id&gt;/);
  assert.match(html, /https:\/\/你的站点\/api\/auth\/callback\/airaccount/);
});

test("accept-language is matched the same way as the other pages: only a zh prefix", async () => {
  const zh = await render("ZH-TW").text();
  const en = await render("en,zh;q=0.9").text();
  assert.match(zh, /用 AirAccount 登录所有社区/);
  assert.match(en, /Sign in to every community with AirAccount/);
});

test("a thai accept-language still renders the english home page", async () => {
  const html = await render("th-TH,th;q=0.9").text();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<h1>Sign in to every community with AirAccount<\/h1>/);
  assert.match(html, /Apply to connect/);
  assert.doesNotMatch(html, /lang="th"/);
  assert.doesNotMatch(html, /เข้าสู่ระบบ/);
});

test("the provider subpath supports the Better Auth prompt", async () => {
  const config = airAccountProvider({ clientId: "client-123" });
  assert.equal(config.providerId, "airaccount");
  assert.equal(config.clientId, "client-123");
  for (const lang of ["zh", "en"]) {
    const html = await render(lang).text();
    assert.match(html, /@aastar\/better-auth-airaccount\/provider/);
    assert.match(html, /authClient\.signIn\.social\(/);
  }
});

test("prompt query parameters reject unsafe IDs and URLs independently", async () => {
  for (const id of ["ab", "Axx", "-abc", "abc_", "abc ", 'foo"bar', "foo\nbar", "a".repeat(65)]) {
    const html = await render("zh", [], null, "?" + new URLSearchParams({ client_id: id, site: "https://valid.example" })).text();
    assert.match(html, /id="client-id"[^>]*value=""/);
    assert.match(html, /回调地址：https:\/\/valid.example\/api\/auth\/callback\/airaccount/);
  }
  for (const raw of ["http://localhost:7000", "http://127.0.0.1", "http://localhost.example", "https://user:pw@bad.example",
    "https://@bad.example", "https://bad.example?", "https://bad.example?state=x", "https://bad.example#", "https://bad.example/#x", "https://bad.example/\ninject",
    "https:///bad.example", "javascript:alert(1)", "not a URL"]) {
    const query = "?" + new URLSearchParams({ client_id: "abc", site: raw, callback: raw });
    const html = await render("zh", [], null, query).text();
    assert.match(html, /value="abc"/);
    assert.match(html, /id="site-url"[^>]*value=""/);
    assert.match(html, /回调地址：https:\/\/你的站点\/api\/auth\/callback\/airaccount/);
    if (raw.startsWith("http://")) {
      const local = await render("zh", [], null, query, "local").text();
      assert.equal(local.includes("回调地址：" + raw), raw === "http://localhost:7000");
      assert.equal(local.includes('value="' + raw + '"'), raw === "http://localhost:7000");
    }
  }
  const fallback = await render("en", [], null, "?site=https://ok.example&callback=https://bad.example/cb?code=x").text();
  assert.match(fallback, /Callback URL: https:\/\/ok.example\/api\/auth\/callback\/airaccount/);
});

test("Better Auth sets redirectURI only for custom paths or query strings", async () => {
  const clientId = "community-garden";
  const site = "https://garden.example";
  const standard = site + "/api/auth/callback/airaccount";
  for (const language of ["zh", "en"]) {
    for (const callback of [standard, standard + "?tenant=x&lang=en", "https://login.example/custom/", "http://127.0.0.1:8000/cb"]) {
      const html = await render(language, [], null, "?client_id=" + clientId, "local", { clientId, site, callback }).text();
      const prompts = [...html.matchAll(/<textarea[^>]*>([\s\S]*?)<\/textarea>/g)]
        .map((m) => m[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
      assert.equal(prompts.length, 3);
      for (const prompt of prompts) assert.ok(prompt.includes(callback));
      const option = callback === standard ? "" : ", redirectURI: " + JSON.stringify(callback);
      assert.ok(prompts[0].includes('airAccountProvider({ clientId: "community-garden"' + option + " })"));
      const hint = language === "zh" ? "这个回调需要由你的服务端路由交给 Better Auth 处理" : "Your server route must forward this callback to Better Auth";
      assert.equal(prompts[0].includes(hint), callback !== standard);
      assert.ok(prompts.slice(1).every((p) => !p.includes(hint) && !p.includes("redirectURI:")));
    }
  }
});

test("editing either field clears the verified callback and badge from all prompts", async () => {
  const callback = "https://other.example:9443/custom/?tenant=x&lang=en";
  const clientId = "a".repeat(64);
  const site = "https://town.example";
  const html = await render("zh", [], null, "?client_id=" + clientId, "production", { clientId, site, callback }).text();
  const script = html.slice(html.indexOf("const templates ="), html.indexOf("function wireTabs"));
  for (const field of ["#client-id", "#site-url"]) {
    const boxes = ["better", "oidc", "fresh"].map((promptText) => ({ dataset: { promptText }, value: callback }));
    const badge = { textContent: "已核验", className: "badge" };
    const handlers: Record<string, () => void> = {};
    const input = (name: string, value: string) => ({
      value, addEventListener(event: string, fn: () => void) { if (event === "input") handlers[name] = fn; },
    });
    const client = input("#client-id", clientId);
    const website = input("#site-url", site);
    const document = {
      querySelector: (selector: string) => selector === "#client-id" ? client : selector === "#site-url" ? website : badge,
      querySelectorAll: () => boxes,
    };
    new Function("document", script)(document);
    if (field === "#client-id") client.value = 'a"b\\c';
    else website.value = "https://edited.example";
    handlers[field]();
    assert.equal(badge.textContent, "未核验，请确认 client_id 来自审核通过邮件");
    assert.equal(badge.className, "");
    for (const box of boxes) {
      assert.ok(!box.value.includes(callback));
      assert.ok(box.value.includes(website.value + "/api/auth/callback/airaccount"));
    }
    assert.ok(boxes[0].value.includes("clientId: " + JSON.stringify(client.value)));
    assert.doesNotMatch(boxes[0].value, /redirectURI:|服务端路由/);
  }
});
