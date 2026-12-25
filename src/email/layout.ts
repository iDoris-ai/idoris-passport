// The iDoris branded mail layout (Doris and Cherry header, hard-shadow card).
// Every Passport mail goes through brandedEmail(), which returns both the
// plain-text and the HTML body. All styles are inline and the layout is
// table-based because mail clients drop external and <style> CSS.

const INK = "#141414";
const ORANGE = "#F28C28";
const FONT = "-apple-system,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',Arial,sans-serif";
const MONO = "Menlo,Consolas,monospace";
export const HEADER_IMAGE_URL = "https://my.idoris.ai/mail/idoris-header.png";
const IDORIS = "iDoris";
const IDORIS_SITE = "https://idoris.ai";

/** "bilingual" mails carry Chinese and English side by side in one message. */
export type MailLanguage = "zh" | "en" | "th" | "bilingual";

export type MailBlock =
  /** A paragraph of plain text; line breaks are kept. */
  | { kind: "text"; text: string }
  /** A one-time code, shown large in a monospace dashed box. */
  | { kind: "code"; code: string }
  /** Labelled values in the dashed box; mono values use the monospace font. */
  | { kind: "fields"; rows: { label: string; values: string[]; mono?: boolean }[] }
  /** The main action: a button, with the copyable plain link below it. */
  | { kind: "button"; label: string; href: string }
  /** A secondary link, shown as a labelled plain link. */
  | { kind: "link"; label: string; href: string };

export type BrandedEmailArgs = {
  language: MailLanguage;
  /**
   * The deployment's brand (brandName(env)). Only iDoris shows the Doris and
   * Cherry header and footer; other brands keep the card without them.
   */
  brand: string;
  /** The sender as configured (MAIL_FROM), e.g. `iDoris <no-reply@idoris.ai>`. */
  from: string;
  /** Small orange line above the title. */
  eyebrow: string;
  title: string;
  blocks: MailBlock[];
  /** The plain-text body; the footer lines are appended to it. */
  text: string;
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * A link target the mail may make clickable: https only, plus plain http on a
 * loopback host so local development (http://127.0.0.1, http://localhost)
 * still renders working links. Anything else returns null and is shown as
 * text only.
 */
export function safeHref(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.href;
  if (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return url.href;
  return null;
}

/** The bare address of a sender like `iDoris <no-reply@idoris.ai>`. */
export function senderAddress(from: string | undefined): string {
  const value = from ?? "";
  const match = value.match(/<([^<>]+)>\s*$/);
  return (match ? match[1] : value).trim();
}

function footerLines(language: MailLanguage, address: string): string[] {
  const zh = address ? `如果有时没收到我们的邮件，请查看垃圾邮件箱，发件人 ${address}。` : "如果有时没收到我们的邮件，请查看垃圾邮件箱。";
  const en = address ? `If our emails sometimes don't arrive, please check your spam folder. Sender: ${address}.`
    : "If our emails sometimes don't arrive, please check your spam folder.";
  const th = address ? `หากบางครั้งคุณไม่ได้รับอีเมลจากเรา โปรดตรวจสอบโฟลเดอร์สแปม ผู้ส่ง: ${address}`
    : "หากบางครั้งคุณไม่ได้รับอีเมลจากเรา โปรดตรวจสอบโฟลเดอร์สแปม";
  return language === "zh" ? [zh] : language === "en" ? [en] : language === "th" ? [th] : [zh, en];
}

function paragraph(text: string, margin = "0 0 16px"): string {
  const lines = text.split("\n").map(escapeHtml).join("<br>");
  return `<p style="margin:${margin};font-size:15px;line-height:1.75">${lines}</p>`;
}

function anchor(href: string, label: string, style: string): string {
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener" style="${style}">${escapeHtml(label)}</a>`;
}

function plainLink(raw: string, caption: string): string {
  const href = safeHref(raw);
  const shown = href
    ? anchor(href, raw, `color:${ORANGE};word-break:break-all`)
    : `<span style="word-break:break-all">${escapeHtml(raw)}</span>`;
  return `<p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:#666">${escapeHtml(caption)}<br>${shown}</p>`;
}

const DASHED_BOX = `margin:4px 0 20px;background:#FFF4E8;border:2px dashed ${ORANGE}`;

function renderBlock(block: MailBlock, language: MailLanguage): string {
  switch (block.kind) {
    case "text":
      return paragraph(block.text);
    case "code":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${DASHED_BOX}"><tr>` +
        `<td align="center" style="padding:18px 12px 18px 22px;font-family:${MONO};font-size:34px;font-weight:700;letter-spacing:.3em;color:${ORANGE}">` +
        `${escapeHtml(block.code)}</td></tr></table>`;
    case "fields":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${DASHED_BOX}"><tr><td style="padding:12px 16px">` +
        block.rows.map((row, i) =>
          `<p style="margin:${i ? "12px" : "0"} 0 2px;font-size:13px;color:#666">${escapeHtml(row.label)}</p>` +
          row.values.map((value) =>
            `<p style="margin:0;font-size:15px;line-height:1.6;font-weight:700;word-break:break-all;` +
            `${row.mono ? `font-family:${MONO};color:${ORANGE}` : ""}">${escapeHtml(value)}</p>`).join(""),
        ).join("") + `</td></tr></table>`;
    case "button": {
      const href = safeHref(block.href);
      const caption = language === "zh" ? "按钮打不开时，复制下面的链接到浏览器："
        : language === "en" ? "If the button doesn't work, copy this link into your browser:"
        : language === "th" ? "หากปุ่มใช้งานไม่ได้ โปรดคัดลอกลิงก์ด้านล่างไปเปิดในเบราว์เซอร์:"
        : "按钮打不开时，复制链接到浏览器 / If the button doesn't work, copy this link:";
      const button = href
        ? `<div style="margin:4px 0 14px">` + anchor(href, block.label,
          `display:inline-block;padding:10px 18px;background:#fff;border:2px solid ${INK};box-shadow:3px 3px 0 ${ORANGE};` +
          `color:${INK};font-size:15px;font-weight:700;text-decoration:none`) + `</div>`
        : "";
      return button + plainLink(block.href, caption);
    }
    case "link":
      return plainLink(block.href, block.label);
  }
}

/** Wraps a Passport mail in the branded layout; returns the text and HTML bodies. */
export function brandedEmail({ language, brand, from, eyebrow, title, blocks, text }: BrandedEmailArgs): { text: string; html: string } {
  const address = senderAddress(from);
  const footer = footerLines(language, address);
  // Keep the sender address on one line (it would otherwise break at "-").
  const footerHtml = footer.map((line) => address
    ? line.split(address).map(escapeHtml).join(`<span style="white-space:nowrap">${escapeHtml(address)}</span>`)
    : escapeHtml(line));
  const idoris = brand === IDORIS;
  const tagline = language === "en" ? "Doris and Cherry are here with you" : language === "zh" ? "Doris 和 Cherry 陪着你"
    : language === "th" ? "Doris และ Cherry อยู่เคียงข้างคุณ"
    : "Doris 和 Cherry 陪着你 · Doris and Cherry are here with you";
  const header = idoris
    ? `<tr><td><img src="${HEADER_IMAGE_URL}" width="600" alt="iDoris" style="display:block;width:100%;max-width:600px;height:auto;border:0"></td></tr>`
    : "";
  // Other brands have no website configured, so their footer carries no link.
  const footerTitle = idoris
    ? `<span style="color:${ORANGE};font-weight:700">i</span><span style="font-weight:700;color:#fff">DORIS</span> · ${escapeHtml(tagline)} · ` +
      `<a href="${IDORIS_SITE}" target="_blank" rel="noopener" style="color:#ddd">idoris.ai</a>`
    : `<span style="font-weight:700;color:#fff">${escapeHtml(brand)}</span>`;
  const html = `<!doctype html><html lang="${language === "en" ? "en" : language === "th" ? "th" : "zh-CN"}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>` +
    `<body style="margin:0;padding:0;background:#FAF6F0">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAF6F0"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border:3px solid ${INK};` +
    `box-shadow:6px 6px 0 ${INK};font-family:${FONT};color:${INK}">` +
    header +
    `<tr><td style="padding:28px 32px 8px">` +
    `<p style="margin:0 0 6px;font-size:13px;letter-spacing:.12em;color:${ORANGE};font-weight:700">${escapeHtml(eyebrow)}</p>` +
    `<h1 style="margin:0 0 16px;font-size:24px;line-height:1.35">${escapeHtml(title)}</h1>` +
    blocks.map((block) => renderBlock(block, language)).join("") +
    `</td></tr>` +
    `<tr><td style="padding:14px 32px;background:${INK};color:#ddd;font-size:12px;line-height:1.6">` +
    footerTitle + `<br>` +
    footerHtml.join("<br>") +
    `</td></tr></table></td></tr></table></body></html>`;
  return { text: `${text}\n\n${footer.join("\n")}`, html };
}
