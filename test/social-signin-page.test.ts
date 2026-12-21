import assert from "node:assert/strict";
import { test } from "node:test";
import { enabledSocialProviders } from "../src/auth.ts";
import { consentPage, signInPage } from "../src/pages.ts";

function html(providers: readonly { id: string; name: string }[], search = "") {
  return signInPage(new Request(`https://passport.idoris.ai/sign-in${search}`), false, "iDoris", providers).text();
}

test("sign-in page hides social buttons when no provider is configured", async () => {
  const page = await html([]);
  assert.equal(page.includes("data-social"), false);
  assert.equal(page.includes("sign-in/social"), false);
  assert.match(page, /class="mascot"[^>]*alt="Doris"/);
  assert.match(page, /src="\/brand\/logo.webp"/);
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
