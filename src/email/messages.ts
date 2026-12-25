// The content of every mail Passport sends, wrapped in the iDoris layout.
// The plain-text bodies are the same wording as before the branded layout;
// brandedEmail() only appends the footer lines.
import { brandedEmail } from "./layout.ts";

type Mail = { text: string; html: string };

export function signInCodeEmail(from: string, brand: string, language: "zh" | "en" | "th", otp: string): Mail {
  const zh = language === "zh";
  const th = language === "th";
  return brandedEmail({
    language,
    brand,
    from,
    eyebrow: zh ? "登录验证码" : th ? "รหัสเข้าสู่ระบบ" : "SIGN-IN CODE",
    title: zh ? `你的 ${brand} 登录验证码` : th ? `รหัสเข้าสู่ระบบ ${brand} ของคุณ` : `Your ${brand} sign-in code`,
    blocks: [
      { kind: "text", text: zh ? `你的 ${brand} 登录验证码是：` : th ? `รหัสเข้าสู่ระบบ ${brand} ของคุณคือ:` : `Your ${brand} sign-in code is:` },
      { kind: "code", code: otp },
      { kind: "text", text: zh ? "10 分钟内有效。如果不是你本人操作，请忽略此邮件。"
        : th ? "ใช้ได้ภายใน 10 นาที หากคุณไม่ได้ขอรหัสนี้ สามารถละเว้นอีเมลฉบับนี้ได้"
        : "It expires in 10 minutes. If you did not request it, ignore this email." },
    ],
    text: zh
      ? `你的 ${brand} 登录验证码是 ${otp}，10 分钟内有效。如果不是你本人操作，请忽略此邮件。`
      : th
        ? `รหัสเข้าสู่ระบบ ${brand} ของคุณคือ ${otp} ใช้ได้ภายใน 10 นาที หากคุณไม่ได้ขอรหัสนี้ สามารถละเว้นอีเมลฉบับนี้ได้`
        : `Your ${brand} sign-in code is ${otp}. It expires in 10 minutes. If you did not request it, ignore this email.`,
  });
}

/** To the applicant, in the language of the request. */
export function communityReceivedEmail(brand: string, from: string, zh: boolean, communityName: string, origin: string): Mail {
  const link = origin + "/apply";
  return brandedEmail({
    language: zh ? "zh" : "en",
    brand,
    from,
    eyebrow: zh ? "社区接入申请" : "COMMUNITY APPLICATION",
    title: zh ? "社区接入申请已收到" : "Community application received",
    blocks: [
      { kind: "text", text: zh ? "我们已收到「" + communityName + "」的申请，审核后将通过邮件通知你。"
        : "We received your application for " + communityName + ". We will email you after review." },
      { kind: "button", label: zh ? "查看我的申请" : "View my application", href: link },
    ],
    text: zh
      ? "我们已收到「" + communityName + "」的申请，审核后将通过邮件通知你。\n" + link
      : "We received your application for " + communityName + ". We will email you after review.\n" + link,
  });
}

// The mails below go to reviewers and to applicants after review, whose
// language is unknown, so they are bilingual.

export function communityReviewEmail(brand: string, from: string, communityName: string, origin: string, adminPath: string): Mail {
  const review = origin + adminPath;
  const signIn = origin + "/sign-in?next=" + adminPath;
  return brandedEmail({
    language: "bilingual",
    brand,
    from,
    eyebrow: "社区审核 · COMMUNITY REVIEW",
    title: "新社区接入申请 / New community application",
    blocks: [
      { kind: "fields", rows: [{ label: "社区 / Community", values: [communityName] }] },
      { kind: "button", label: "登录并审核 / Sign in to review", href: signIn },
      { kind: "link", label: "审核页面 / Review page", href: review },
    ],
    text: communityName + "\n" + review + "\n登录 / Sign in\n" + signIn,
  });
}

export function communityRejectedEmail(brand: string, from: string, communityName: string, reason: string, origin: string): Mail {
  const link = origin + "/apply";
  return brandedEmail({
    language: "bilingual",
    brand,
    from,
    eyebrow: "社区接入申请 · COMMUNITY APPLICATION",
    title: "申请未通过 / Application rejected",
    blocks: [
      { kind: "fields", rows: [
        { label: "社区 / Community", values: [communityName] },
        { label: "拒绝理由 / Reason", values: [reason] },
      ] },
      { kind: "button", label: "查看申请 / View application", href: link },
    ],
    text: communityName + "\n拒绝理由 / Reason\n" + reason + "\n" + link,
  });
}

export function communityApprovedEmail(
  brand: string, from: string, communityName: string, clientId: string, callbacks: string[], integrationUrl: string, plugin: string,
): Mail {
  return brandedEmail({
    language: "bilingual",
    brand,
    from,
    eyebrow: "社区接入申请 · COMMUNITY APPLICATION",
    title: "申请已通过 / Application approved",
    blocks: [
      { kind: "fields", rows: [
        { label: "社区 / Community", values: [communityName] },
        { label: "client_id", values: [clientId], mono: true },
        { label: "回调地址 / Redirect URIs", values: callbacks, mono: true },
      ] },
      { kind: "button", label: "集成步骤 / Integration steps", href: integrationUrl },
      { kind: "link", label: "插件 / Plugin", href: plugin },
    ],
    text: [
      communityName, "client_id = " + clientId, "回调地址 / Redirect URIs", ...callbacks,
      "集成步骤 / Integration steps", integrationUrl, "插件 / Plugin", plugin,
    ].join("\n"),
  });
}
