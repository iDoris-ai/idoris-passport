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

/** Tells the account's owner that a passkey was added or removed. */
export function passkeyChangedEmail(
  from: string, brand: string, language: "zh" | "en" | "th", change: "added" | "removed", manageUrl: string,
): Mail & { subject: string } {
  const added = change === "added";
  const c = {
    zh: {
      eyebrow: "登录安全",
      title: added ? `你的 ${brand} 账号新增了指纹 / Face ID 登录` : `你的 ${brand} 账号删除了一个指纹 / Face ID 登录`,
      body: added
        ? "以后可以用刚才那台设备的指纹或 Face ID 登录。如果是你本人操作，不用理会这封邮件。\n如果不是你，请马上打开「登录方式」页面，把它删除。"
        : "它不能再用来登录，你仍然可以用邮箱验证码登录。\n已经打开的应用可能还保持登录，需要时请在应用里退出。\n如果不是你本人操作，请打开「登录方式」页面检查。",
      button: "查看登录方式",
    },
    en: {
      eyebrow: "SIGN-IN SECURITY",
      title: added ? `Fingerprint / Face ID sign-in was added to your ${brand} account`
        : `A fingerprint / Face ID sign-in was removed from your ${brand} account`,
      body: added
        ? "You can now sign in with the fingerprint or Face ID of the device you just used. If this was you, there is nothing to do.\nIf it was not you, open your sign-in methods now and delete it."
        : "It can no longer be used to sign in. You can still sign in with an email code.\nApps that are already open may stay signed in. Sign out in the app if you need to.\nIf this was not you, please check your sign-in methods.",
      button: "View sign-in methods",
    },
    th: {
      eyebrow: "ความปลอดภัยในการเข้าสู่ระบบ",
      title: added ? `เพิ่มการเข้าสู่ระบบด้วยลายนิ้วมือ / Face ID ในบัญชี ${brand} ของคุณแล้ว`
        : `ลบการเข้าสู่ระบบด้วยลายนิ้วมือ / Face ID ออกจากบัญชี ${brand} ของคุณแล้ว`,
      body: added
        ? "ตั้งแต่นี้ไป คุณสามารถเข้าสู่ระบบด้วยลายนิ้วมือหรือ Face ID บนอุปกรณ์ที่เพิ่งใช้งานได้ หากคุณเป็นผู้ดำเนินการเอง ไม่ต้องทำอะไรเพิ่มเติม\nหากไม่ใช่คุณ โปรดเปิดหน้าวิธีเข้าสู่ระบบและลบรายการนี้ทันที"
        : "รายการนี้ใช้เข้าสู่ระบบไม่ได้อีกต่อไป คุณยังเข้าสู่ระบบด้วยรหัสทางอีเมลได้ตามปกติ\nแอปที่เปิดอยู่แล้วอาจยังเข้าสู่ระบบอยู่ หากจำเป็นโปรดออกจากระบบในแอปนั้น\nหากคุณไม่ได้เป็นผู้ดำเนินการ โปรดตรวจสอบที่หน้าวิธีเข้าสู่ระบบ",
      button: "ดูวิธีเข้าสู่ระบบ",
    },
  }[language];
  return {
    subject: c.title,
    ...brandedEmail({
      language,
      brand,
      from,
      eyebrow: c.eyebrow,
      title: c.title,
      blocks: [{ kind: "text", text: c.body }, { kind: "button", label: c.button, href: manageUrl }],
      text: `${c.title}\n\n${c.body}\n\n${c.button}\n${manageUrl}`,
    }),
  };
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
