import assert from "node:assert/strict";
import { test } from "node:test";
import { authOptions } from "../src/auth.ts";
import { brandedEmail, escapeHtml, HEADER_IMAGE_URL, safeHref, senderAddress } from "../src/email/layout.ts";
import {
  communityApprovedEmail, communityReceivedEmail, communityRejectedEmail, communityReviewEmail, signInCodeEmail,
} from "../src/email/messages.ts";

const FROM = "iDoris <no-reply@idoris.ai>";
const ORIGIN = "https://passport.idoris.ai";

function assertLayout(html: string) {
  assert.ok(html.startsWith("<!doctype html>"));
  assert.ok(html.includes('<meta charset="utf-8">'));
  assert.ok(html.includes(`<img src="${HEADER_IMAGE_URL}" width="600"`));
  assert.ok(html.includes('<span style="font-weight:700;color:#fff">DORIS</span> · Doris'));
  assert.ok(html.includes('href="https://idoris.ai"'));
  assert.ok(html.includes("no-reply@idoris.ai"), "the footer names the configured sender");
  assert.doesNotMatch(html, /<style|<script|<link/i);
  // Every attribute is double-quoted, so no style may contain a double quote.
  assert.ok(html.includes("font-family:-apple-system,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',Arial,sans-serif;"));
  assert.doesNotMatch(html, /="[^"]*"[^\s>]/, "every attribute value must close cleanly");
  for (const [, href] of html.matchAll(/href="([^"]*)"/g)) assert.ok(href.startsWith("https://"), href);
}

test("sign-in code mail keeps the text, adds the footer and shows the code in the HTML", () => {
  const en = signInCodeEmail(FROM, "iDoris", "en", "123456");
  assert.ok(en.text.startsWith("Your iDoris sign-in code is 123456. It expires in 10 minutes. If you did not request it, ignore this email.\n\n"));
  assert.ok(en.text.endsWith("please check your spam folder. Sender: no-reply@idoris.ai."));
  assertLayout(en.html);
  assert.match(en.html, /letter-spacing:\.3em;color:#F28C28">123456<\/td>/);
  assert.ok(en.html.includes("It expires in 10 minutes."));

  const zh = signInCodeEmail(FROM, "iDoris", "zh", "654321");
  assert.ok(zh.text.startsWith("你的 iDoris 登录验证码是 654321，10 分钟内有效。如果不是你本人操作，请忽略此邮件。"));
  assert.ok(zh.text.endsWith("如果有时没收到我们的邮件，请查看垃圾邮件箱，发件人 no-reply@idoris.ai。"));
  assert.ok(!zh.text.includes("spam folder"));
  assertLayout(zh.html);
  assert.ok(zh.html.includes("654321") && zh.html.includes('lang="zh-CN"'));

  const th = signInCodeEmail(FROM, "iDoris", "th", "123456");
  assert.ok(th.text.startsWith("รหัสเข้าสู่ระบบ iDoris ของคุณคือ 123456 ใช้ได้ภายใน 10 นาที หากคุณไม่ได้ขอรหัสนี้ สามารถละเว้นอีเมลฉบับนี้ได้\n\n"));
  assert.ok(th.text.endsWith("หากบางครั้งคุณไม่ได้รับอีเมลจากเรา โปรดตรวจสอบโฟลเดอร์สแปม ผู้ส่ง: no-reply@idoris.ai"));
  assert.ok(!th.text.includes("spam folder") && !th.text.includes("垃圾邮件箱"));
  assertLayout(th.html);
  assert.ok(th.html.includes('lang="th"'));
  assert.ok(th.html.includes("รหัสเข้าสู่ระบบ iDoris ของคุณ"));
  assert.match(th.html, /letter-spacing:\.3em;color:#F28C28">123456<\/td>/);
});

test("the sign-in code mail language follows x-idoris-language first, then accept-language", async () => {
  const sent: { subject: string; text: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: unknown, init?: { body?: unknown }) => {
    sent.push(JSON.parse(String(init?.body)) as { subject: string; text: string });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    const options = authOptions({
      BETTER_AUTH_URL: "https://passport.idoris.ai",
      BETTER_AUTH_SECRET: "x".repeat(32),
      MAIL_FROM: FROM,
      RESEND_API_KEY: "test-key",
    });
    const plugin = options.plugins?.find((p) => p.id === "email-otp") as unknown as {
      options: { sendVerificationOTP: (data: { email: string; otp: string; type: string }, request?: Request) => Promise<void> };
    };
    assert.ok(plugin, "the email-otp plugin is registered");
    const send = (headers: Record<string, string>) => plugin.options.sendVerificationOTP(
      { email: "teacher@example.com", otp: "123456", type: "sign-in" },
      new Request("https://passport.idoris.ai/api/auth/email-otp/send-verification-otp", { headers }),
    );
    await send({ "x-idoris-language": "th" });
    await send({ "x-idoris-language": "th", "accept-language": "zh-CN" });
    await send({ "x-idoris-language": "en", "accept-language": "zh-CN" });
    await send({ "x-idoris-language": "fr", "accept-language": "th-TH,th;q=0.9" });
    await send({ "accept-language": "th-TH,th;q=0.9" });
    await send({ "accept-language": "zh-CN" });
    await send({});
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(sent.length, 7);
  assert.equal(sent[0].subject, "รหัสเข้าสู่ระบบ iDoris ของคุณ");
  assert.ok(sent[0].text.startsWith("รหัสเข้าสู่ระบบ iDoris ของคุณคือ 123456"), "the thai body matches the subject wording");
  assert.equal(sent[1].subject, "รหัสเข้าสู่ระบบ iDoris ของคุณ", "a valid header beats accept-language");
  assert.equal(sent[2].subject, "Your iDoris sign-in code", "a valid en header beats a zh accept-language");
  assert.equal(sent[3].subject, "รหัสเข้าสู่ระบบ iDoris ของคุณ", "an invalid header falls back to accept-language");
  assert.equal(sent[4].subject, "รหัสเข้าสู่ระบบ iDoris ของคุณ");
  assert.equal(sent[5].subject, "你的 iDoris 登录验证码");
  assert.equal(sent[6].subject, "Your iDoris sign-in code");
});

test("community mails escape every dynamic value and keep the text links", () => {
  const evil = `<script>alert("x")</script>&'`;
  const received = communityReceivedEmail("iDoris", FROM, false, evil, ORIGIN);
  assert.ok(received.text.startsWith(`We received your application for ${evil}. We will email you after review.\n${ORIGIN}/apply`));
  assertLayout(received.html);
  assert.ok(!received.html.includes("<script>"));
  assert.ok(received.html.includes(escapeHtml(evil)));
  assert.ok(received.html.includes(`href="${ORIGIN}/apply"`));

  const review = communityReviewEmail("iDoris", FROM, evil, ORIGIN, "/admin/communities");
  assert.equal(review.text.split("\n\n")[0], `${evil}\n${ORIGIN}/admin/communities\n登录 / Sign in\n${ORIGIN}/sign-in?next=/admin/communities`);
  assertLayout(review.html);
  assert.ok(!review.html.includes("<script>"));
  // Bilingual mails carry both footer lines.
  assert.ok(review.text.includes("垃圾邮件箱") && review.text.includes("spam folder"));

  const rejected = communityRejectedEmail("iDoris", FROM, "Orchard", "Missing <contact>", ORIGIN);
  assert.ok(rejected.text.startsWith(`Orchard\n拒绝理由 / Reason\nMissing <contact>\n${ORIGIN}/apply`));
  assertLayout(rejected.html);
  assert.ok(rejected.html.includes("Missing &lt;contact&gt;") && !rejected.html.includes("<contact>"));

  const integration = `${ORIGIN}/?client_id=c1&site=https%3A%2F%2Fa.example#steps`;
  const approved = communityApprovedEmail("iDoris", FROM, "Orchard", "c1", ["https://a.example/cb", "http://127.0.0.1:5173/auth/callback"],
    integration, "https://github.com/AAStarCommunity/better-auth-airaccount");
  for (const part of ["client_id = c1", "https://a.example/cb", integration, "https://github.com/AAStarCommunity/better-auth-airaccount"]) {
    assert.ok(approved.text.includes(part), part);
  }
  assertLayout(approved.html);
  assert.ok(approved.html.includes(`href="${escapeHtml(integration)}"`));
  // Redirect URIs are shown as text, never as links.
  assert.ok(!approved.html.includes('href="http://127.0.0.1'));
});

test("links are clickable only over https, or plain http on loopback for local development", () => {
  assert.equal(safeHref("https://passport.idoris.ai/apply"), "https://passport.idoris.ai/apply");
  assert.equal(safeHref("http://127.0.0.1:8787/apply"), "http://127.0.0.1:8787/apply");
  assert.equal(safeHref("http://localhost:8789/apply"), "http://localhost:8789/apply");
  for (const bad of ["http://evil.example/", "javascript:alert(1)", "data:text/html,x", "https://u:p@a.example/", "/apply", ""]) {
    assert.equal(safeHref(bad), null, bad);
  }
  const mail = brandedEmail({
    language: "en", brand: "iDoris", from: FROM, eyebrow: "E", title: "T", text: "t",
    blocks: [{ kind: "button", label: "Go", href: "javascript:alert(1)" }, { kind: "link", label: "L", href: "http://evil.example/" }],
  });
  assert.ok(!mail.html.includes('href="javascript:'));
  assert.ok(!mail.html.includes('href="http://evil.example/"'));
  assert.ok(!mail.html.includes("box-shadow:3px 3px 0"), "no button for an unsafe link");
  assert.ok(mail.html.includes("http://evil.example/"), "the link is still shown as text");
  const local = communityReceivedEmail("iDoris", FROM, true, "Orchard", "http://127.0.0.1:8787");
  assert.ok(local.html.includes('href="http://127.0.0.1:8787/apply"'), "local development keeps working links");
});

test("sender address comes from the configured MAIL_FROM", () => {
  assert.equal(senderAddress("iDoris <no-reply@idoris.ai>"), "no-reply@idoris.ai");
  assert.equal(senderAddress("hello@example.com"), "hello@example.com");
  const mail = signInCodeEmail("AAStar <a&b@aastar.io>", "AAStar", "en", "111111");
  assert.ok(mail.html.includes("a&amp;b@aastar.io"));
});

test("a missing MAIL_FROM drops the sender from the footer instead of failing", () => {
  const mail = signInCodeEmail(undefined as unknown as string, "iDoris", "zh", "111111");
  assert.ok(mail.text.endsWith("如果有时没收到我们的邮件，请查看垃圾邮件箱。"));
});

test("only the iDoris brand shows the Doris and Cherry header and footer", () => {
  const AASTAR = "https://passport.aastar.io";
  assert.equal(HEADER_IMAGE_URL, "https://my.idoris.ai/mail/idoris-header.png");
  const mails = [
    signInCodeEmail("AAStar <no-reply@aastar.io>", "AAStar", "en", "222222"),
    signInCodeEmail("AAStar <no-reply@aastar.io>", "AAStar", "zh", "222222"),
    communityReceivedEmail("AAStar", "AAStar <no-reply@aastar.io>", true, "Orchard", AASTAR),
    communityReviewEmail("AAStar", "AAStar <no-reply@aastar.io>", "Orchard", AASTAR, "/admin/communities"),
    communityRejectedEmail("AAStar", "AAStar <no-reply@aastar.io>", "Orchard", "late", AASTAR),
    communityApprovedEmail("AAStar", "AAStar <no-reply@aastar.io>", "Orchard", "c1", ["https://a.example/cb"], AASTAR + "/x", "https://github.com/x"),
  ];
  for (const { html, text } of mails) {
    // Same card look, no header image, the brand name heads the footer.
    assert.ok(html.includes("border:3px solid #141414;box-shadow:6px 6px 0 #141414"));
    assert.ok(!html.includes("<img"));
    assert.ok(html.includes('<span style="font-weight:700;color:#fff">AAStar</span><br>'));
    assert.doesNotMatch(html + text, /Doris|Cherry|DORIS|idoris/i);
    assert.ok(html.includes("no-reply@aastar.io") && text.includes("no-reply@aastar.io"));
  }
  const odd = signInCodeEmail(FROM, "<b>Brand</b>", "en", "333333");
  assert.ok(odd.html.includes("&lt;b&gt;Brand&lt;/b&gt;") && !odd.html.includes("<b>Brand"));
  assert.ok(!odd.html.includes("<img"));
});
