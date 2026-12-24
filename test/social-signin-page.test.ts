import assert from "node:assert/strict";
import { test } from "node:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { enabledSocialProviders, socialProviders } from "../src/auth.ts";
import { consentPage, signInPage } from "../src/pages.ts";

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
