import assert from "node:assert/strict";
import { test } from "node:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { enabledSocialProviders, socialProviders } from "../src/auth.ts";
import { adminPage, applyPage, notAdminPage } from "../src/community-pages.ts";
import { airAccountCopy, consentPage, copy, languageOf, signInPage } from "../src/pages.ts";
import { restartUrl } from "../src/trusted-clients.ts";

function html(providers: readonly { id: string; name: string }[], search = "") {
  return signInPage(new Request(`https://passport.idoris.ai/sign-in${search}`), false, "iDoris", providers).text();
}

test("sign-in page hides social buttons when no provider is configured", async () => {
  const page = await html([]);
  assert.equal(page.includes("data-social"), false);
  assert.equal(page.includes("sign-in/social"), false);
  assert.match(page, /class="mascot"[^>]*alt="Doris"/);
  assert.match(page, /src="\/brand\/doris.webp"/);
  assert.equal(page.includes("/brand/logo.webp"), false);
  assert.match(page, /<p class="brand">iDoris Passport<\/p>/);
  assert.match(page, /<h1>Sign in<\/h1>/);
  assert.match(page, /<title>Sign in · iDoris Passport<\/title>/);
  assert.equal(page.includes("Sign in to iDoris"), false);
});

test("iDoris sign-in in Chinese names Passport and does not say sign in to iDoris", async () => {
  const page = await signInPage(new Request("https://passport.idoris.ai/sign-in", {
    headers: { "accept-language": "zh-CN" },
  }), false, "iDoris").text();
  assert.match(page, /<h1>登录<\/h1>/);
  assert.match(page, /<title>登录 · iDoris Passport<\/title>/);
  assert.equal(page.includes("登录 iDoris"), false);
  assert.match(page, /"signIn":"登录"/);
});

test("iDoris sign-in in Thai names Passport and renders thai copy", async () => {
  const page = await signInPage(new Request("https://passport.idoris.ai/sign-in", {
    headers: { "accept-language": "th-TH,th;q=0.9" },
  }), false, "iDoris").text();
  assert.match(page, /<html lang="th">/);
  assert.match(page, /<h1>เข้าสู่ระบบ<\/h1>/);
  assert.match(page, /<title>เข้าสู่ระบบ · iDoris Passport<\/title>/);
  assert.equal(page.includes('"signIn":"เข้าสู่ระบบ iDoris"'), false);
  assert.match(page, /"signIn":"เข้าสู่ระบบ"/);
  assert.match(page, /เข้าสู่ระบบด้วยรหัสทางอีเมล/);
  assert.match(page, /"X-Idoris-Language": "th"/);
});

test("the thai consent page renders thai copy", async () => {
  const page = await consentPage(new Request("https://passport.idoris.ai/consent", {
    headers: { "accept-language": "th-TH,th;q=0.9" },
  }), "iDoris").text();
  assert.match(page, /<html lang="th">/);
  assert.match(page, /<h1>ยืนยันการอนุญาต<\/h1>/);
  assert.match(page, /สิทธิ์ที่ขอ/);
  assert.match(page, />อนุญาต</);
  assert.match(page, />ปฏิเสธ</);
});

test("languageOf recognizes a th or zh prefix and defaults to en", () => {
  const of = (acceptLanguage: string) => languageOf(new Request("https://passport.idoris.ai/", {
    headers: { "accept-language": acceptLanguage },
  }));
  assert.equal(of("th-TH,th;q=0.9"), "th");
  assert.equal(of("TH"), "th");
  assert.equal(of("zh-CN,zh;q=0.9"), "zh");
  assert.equal(of("en,th;q=0.9"), "en");
  assert.equal(of("fr-FR"), "en");
});

test("zh, en and th copy tables have identical keys and no empty strings", () => {
  const tables = { copy, airAccountCopy } as unknown as Record<string, Record<string, Record<string, string>>>;
  for (const [name, table] of Object.entries(tables)) {
    const enKeys = Object.keys(table.en).sort();
    for (const lang of ["zh", "th"] as const) {
      assert.deepEqual(Object.keys(table[lang]).sort(), enKeys, `${name}.${lang} keys must match en`);
    }
    for (const lang of ["zh", "en", "th"] as const) {
      for (const [key, value] of Object.entries(table[lang])) {
        assert.ok(typeof value === "string" && value.trim() !== "", `${name}.${lang}.${key} must be a non-empty string`);
      }
    }
  }
});

test("community pages fall back to the english page for thai requests", async () => {
  const apply = await applyPage("th", "iDoris", undefined, []).text();
  assert.match(apply, /<html lang="en">/);
  assert.match(apply, /<h1>Apply to use AirAccount<\/h1>/);
  assert.doesNotMatch(apply, /lang="th"/);
  const admin = await adminPage("th", "iDoris", []).text();
  assert.match(admin, /<html lang="en">/);
  assert.match(admin, /<h1>Review community applications<\/h1>/);
  const notAdmin = await notAdminPage("th", "iDoris", "teacher@example.com").text();
  assert.match(notAdmin, /<html lang="en">/);
  assert.match(notAdmin, /<h1>Admin account required<\/h1>/);
});

test("sign-in page renders one button per configured provider and posts to Better Auth", async () => {
  const page = await html(
    [{ id: "google", name: "Google" }, { id: "github", name: "GitHub" }],
    "?client_id=pilothouse-macos&redirect_uri=dev.pilothouse.passport%3A%2Fcallback",
  );
  assert.match(page, /data-social="google"/);
  assert.match(page, /data-social="github"/);
  assert.match(page, /Continue with Google/);
  assert.match(page, /Continue with GitHub/);
  assert.match(page, /\/sign-in\/social/);
  assert.match(page, /oauth_query/);
  assert.match(page, /url\.protocol !== "https:"/);
  assert.match(page, /window\.location\.assign\(target\)/);
  assert.match(page, /data-social="google"[^>]*>[\s\S]*fill="#FFC107"/);
  assert.match(page, /data-social="github"[^>]*>[\s\S]*M8 0C3\.58/);
  assert.doesNotMatch(page, /accounts\.google\.com/);
  assert.doesNotMatch(page, /github\.com\/login/);
});

test("an unlisted provider stays a text button, and AAStar sign-in has no Doris mascot", async () => {
  const page = await html([{ id: "twitter", name: "Twitter" }]);
  assert.match(page, /data-social="twitter"/);
  assert.doesNotMatch(page, /data-social="twitter"[^>]*>\s*<svg/);
  const aastar = await signInPage(new Request("https://passport.aastar.io/sign-in"), true, "AAStar", [
    { id: "google", name: "Google" },
  ]).text();
  assert.doesNotMatch(aastar, /class="mascot"/);
  assert.equal(aastar.includes("iDoris"), false);
  const consent = await consentPage(new Request("https://passport.idoris.ai/consent"), "iDoris").text();
  assert.doesNotMatch(consent, /class="mascot"/);
});

test("a provider error is kept out of the signed oauth query and the error callback", async () => {
  const page = await html(
    [{ id: "google", name: "Google" }],
    "?client_id=pilothouse-macos&redirect_uri=dev.pilothouse.passport%3A%2Fcallback&sig=abc&error=access_denied&error_description=The+user+denied&error_uri=https%3A%2F%2Fexample.invalid%2Fe",
  );
  const attr = page.match(/data-oauth-query="([^"]*)"/)?.[1] ?? "";
  const query = attr.replace(/&amp;/g, "&");
  assert.equal(query.includes("error"), false);
  assert.equal(new URLSearchParams(query).get("client_id"), "pilothouse-macos");
  assert.match(query, /sig=abc/);
  const callback = page.match(/errorCallbackURL: ("(?:\\.|[^"\\])*")/)?.[1] ?? "";
  assert.equal(callback.includes("error"), false);
  assert.match(callback, /client_id=pilothouse-macos/);
  assert.match(page, /Sign-in was cancelled/);
});

test("Google and GitHub always ask which account to use", async () => {
  const auth = betterAuth({
    baseURL: "https://passport.idoris.ai",
    secret: "x".repeat(32),
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    socialProviders: socialProviders({
      GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", GITHUB_CLIENT_ID: "hid", GITHUB_CLIENT_SECRET: "hsecret",
    }),
  });
  for (const [provider, host] of [["google", "accounts.google.com"], ["github", "github.com"]] as const) {
    const result = await auth.api.signInSocial({ body: { provider, callbackURL: "/" } });
    const url = new URL(result.url ?? "");
    assert.equal(url.host, host);
    assert.equal(url.searchParams.get("prompt"), "select_account", provider);
  }
});

test("enabledSocialProviders follows Better Auth names and requires both credentials", () => {
  assert.deepEqual(enabledSocialProviders({}), []);
  assert.deepEqual(enabledSocialProviders({ GOOGLE_CLIENT_ID: "id" }), []);
  assert.deepEqual(enabledSocialProviders({
    GOOGLE_CLIENT_ID: "gid",
    GOOGLE_CLIENT_SECRET: "gsecret",
    GITHUB_CLIENT_ID: "hid",
  }), [{ id: "google", name: "Google" }]);
  assert.deepEqual(enabledSocialProviders({
    GOOGLE_CLIENT_ID: "gid",
    GOOGLE_CLIENT_SECRET: "gsecret",
    GITHUB_CLIENT_ID: "hid",
    GITHUB_CLIENT_SECRET: "hsecret",
  }), [{ id: "google", name: "Google" }, { id: "github", name: "GitHub" }]);
});

test("an expired page says so and links to the registered app, never to an address from the query", async () => {
  const now = Math.floor(Date.now() / 1000);
  const eduai = `client_id=eduai-web&redirect_uri=${encodeURIComponent("https://edu.idoris.ai/auth/callback")}`;
  const render = (render_: typeof signInPage | typeof consentPage, query: string) => {
    const request = new Request(`https://passport.idoris.ai/x?${query}`);
    const restart = restartUrl({}, new URL(request.url).searchParams);
    return render_ === signInPage ? signInPage(request, false, "iDoris", [], restart).text() : consentPage(request, "iDoris", false, restart).text();
  };
  for (const kind of [signInPage, consentPage]) {
    const page = await render(kind, `${eduai}&exp=${now + 600}&sig=x`);
    assert.match(page, /<div id="expired" hidden>/);
    assert.match(page, /href="https:\/\/edu\.idoris\.ai\/api\/auth\/passport\/start\?return=%2Fsaas%2Fteacher"/);
    const left = Number(page.match(/const expiresIn = (-?\d+)/)?.[1]);
    assert.ok(left > 590_000 && left <= 600_000, `time left: ${left}`);
  }
  assert.match(await render(signInPage, eduai), /const expiresIn = null/, "a page without a signed request never expires");

  const of = (client: string, redirect: string) => restartUrl({}, new URLSearchParams({ client_id: client, redirect_uri: redirect }));
  assert.equal(of("idoris-subsites-web", "https://e.idoris.ai/auth/callback"), "https://e.idoris.ai/");
  assert.equal(of("idoris-subsites-web", "https://evil.example/auth/callback"), null);
  assert.equal(of("eduai-web", "https://evil.example/auth/callback"), null);
  assert.equal(of("unknown", "https://evil.example/auth/callback"), null);
  assert.equal(of("pilothouse-macos", "dev.pilothouse.passport:/callback"), null, "a native app has no page to open");
});
