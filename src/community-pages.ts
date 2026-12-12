import { canRetry, pendingCutoff, integrationPath, type Application } from "./community-applications.ts";
import { escapeHtml as escape, page, type Language } from "./pages.ts";
import { BETTER_AUTH_AIRACCOUNT_CALLBACK_PATH as CALLBACK_PATH } from "./trusted-clients.ts";

type Row = Application & { disabled: number | null };
const copy = {
  zh: {
    title: "申请接入 AirAccount", login: "用邮箱登录 Passport",
    intro: "提交申请需要先用邮箱登录 Passport。我们会用这个邮箱联系你，并在审核通过后发送 client_id。",
    verify: "请先验证邮箱，再提交申请。", mine: "我的申请", empty: "暂无申请",
    open: "未结申请", history: "历史申请（最近 20 条）", lookup: "client_id 或申请 ID", search: "查找",
    name: "社区名称", description: "社区介绍", site: "官网", logo: "Logo 地址（可选）",
    callbacks: "回调地址", lines: "1–5 个，每行一个", contact: "联系邮箱",
    listing: "在首页「在用的站点」展示", agree: "只在获得用户同意后使用钱包地址；不得冒充 AAStar。",
    submit: "提交申请", done: "申请已提交", another: "再提交一个申请",
    doneBody: "我们会人工审核。确认邮件已发到下面的联系邮箱，审核结果也会发到这个邮箱；进度可以在下方「我的申请」查看。",
    steps: "去首页生成集成提示词",
    hint: `Better Auth 站点默认使用 ${CALLBACK_PATH}，其他框架可忽略此提示。`,
    provisioning: "开通中", retry: "重试开通", withdraw: "撤回", withdrawn: "已撤回", expired: "已过期",
    pending: "待审核", approved: "已通过", rejected: "已拒绝", disabled: "已停用",
    review: "社区接入审核", reason: "拒绝理由", approve: "通过", reject: "拒绝", disable: "停用客户端",
    created: "提交时间", updated: "更新时间", reviewed: "审核时间", reviewer: "审核人 ID",
    id: "申请 ID", user: "申请人 ID", yes: "是", no: "否",
  },
  en: {
    title: "Apply to use AirAccount", login: "Sign in to Passport with email",
    intro: "Sign in to Passport with email to apply. We’ll contact you at that address and send your client_id after approval.",
    verify: "Verify your email before applying.", mine: "My applications", empty: "No applications yet",
    open: "Open applications", history: "History (latest 20)", lookup: "client_id or application ID", search: "Search",
    name: "Community name", description: "Community description", site: "Website", logo: "Logo URL (optional)",
    callbacks: "Redirect URIs", lines: "1–5, one per line", contact: "Contact email",
    listing: "Show this site on the homepage", agree: "I’ll use wallet addresses only with user consent and won’t impersonate AAStar.",
    submit: "Submit application", done: "Application submitted", another: "Submit another application",
    doneBody: "We review every application by hand. A confirmation went to the contact email below, and the decision will go there too. Track progress under “My applications” below.",
    steps: "Generate an integration prompt on the homepage",
    hint: `Better Auth uses ${CALLBACK_PATH} by default. Other frameworks can ignore this hint.`,
    provisioning: "Provisioning", retry: "Retry provisioning", withdraw: "Withdraw", withdrawn: "Withdrawn", expired: "Expired",
    pending: "Pending", approved: "Approved", rejected: "Rejected", disabled: "Disabled",
    review: "Review community applications", reason: "Rejection reason", approve: "Approve", reject: "Reject", disable: "Disable client",
    created: "Submitted", updated: "Updated", reviewed: "Reviewed", reviewer: "Reviewer ID",
    id: "Application ID", user: "Applicant ID", yes: "Yes", no: "No",
  },
};

const postScript = `
const callbacks = document.querySelector("[name=redirectUris]");
callbacks?.addEventListener("input", () => {
  const custom = callbacks.value.split("\\n").some((line) => {
    try {
      const url = new URL(line.trim());
      return url.pathname !== "${CALLBACK_PATH}" || url.href.includes("?");
    }
    catch { return false; }
  });
  document.querySelector("#callback-hint").hidden = !custom;
});
document.querySelectorAll("form").forEach((form) => form.addEventListener("submit", async (event) => {
  event.preventDefault();
  // The shared CSP disallows native form submissions.
  if (form.getAttribute("method") === "get") {
    const q = form.elements.namedItem("q").value.trim();
    window.location.assign("/admin/communities" + (q ? "?q=" + encodeURIComponent(q) : ""));
    return;
  }
  const button = event.submitter;
  const feedback = form.querySelector("[role=alert]");
  const fields = new FormData(form);
  const body = Object.fromEntries(fields);
  for (const box of form.querySelectorAll("input[type=checkbox]")) body[box.name] = box.checked;
  const path = form.dataset.path ? form.dataset.path + "/" + button.value : "/apply";
  const buttons = form.querySelectorAll("button");
  buttons.forEach((item) => item.disabled = true);
  feedback.textContent = "";
  try {
    const response = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (response.ok) return path === "/apply" ? window.location.assign("/apply?submitted=1") : window.location.reload();
    const payload = await response.json().catch(() => ({}));
    feedback.textContent = payload.error || t.failed;
  } catch {
    feedback.textContent = t.failed;
  }
  buttons.forEach((item) => item.disabled = false);
}));
`;

function summary(row: Row, t: typeof copy.en) {
  const expired = row.status === "pending" && row.createdAt < pendingCutoff();
  return `<h3>${escape(row.communityName)} · ${row.disabled ? t.disabled : t[row.status]}${expired ? " · " + t.expired : ""}</h3>
    ${row.reviewNote ? `<p>${t.reason} · ${escape(row.reviewNote)}</p>` : ""}
    ${row.status === "approved" && row.clientId ? `<p>client_id <code>${escape(row.clientId)}</code></p>` : ""}`;
}

export function applyPage(language: Language, brand: string, user: { email: string; emailVerified: boolean } | undefined, rows: Row[], submitted = false) {
  const t = copy[language];
  if (!user) return page(language, t.title, "", `
    <p>${t.intro}</p><a class="primary" href="/sign-in?next=/apply">${t.login}</a>`, "", false, brand, { logo: true });
  const form = `<form>
    <label>${t.name} (2–60)<input name="communityName" required minlength="2" maxlength="60"></label>
    <label>${t.description} (20–1000)<textarea name="description" required rows="4" minlength="20" maxlength="1000"></textarea></label>
    <label>${t.site}<input type="url" name="websiteUrl" required placeholder="https://example.org"></label>
    <label>${t.callbacks} · ${t.lines}<textarea name="redirectUris" required rows="3" placeholder="https://example.org${CALLBACK_PATH}"></textarea></label>
    <p id="callback-hint" class="sub" hidden>${t.hint}</p>
    <label>${t.logo}<input type="url" name="logoUrl" placeholder="https://example.org/logo.webp"></label>
    <label><input type="checkbox" name="listPublicly" checked> ${t.listing}</label>
    <label><input type="checkbox" name="agree" required> ${t.agree}</label>
    <button type="submit">${t.submit}</button><span role="alert"></span>
  </form>`;
  const open = (row: Row) => row.status === "pending" || row.status === "provisioning";
  const cards = (items: Row[]) => items.map((row) => `<article>${summary(row, t)}
      ${row.status === "pending" ? `<form data-path="/apply/${encodeURIComponent(row.id)}">
        <button value="withdraw" class="secondary">${t.withdraw}</button><span role="alert"></span></form>` : ""}
      ${row.status === "approved" && row.clientId && row.disabled === 0 ? `<a href="${escape(integrationPath(row.clientId, row.websiteUrl, JSON.parse(row.redirectUris)[0]))}">${t.steps}</a>` : ""}
    </article>`).join("") || t.empty;
  return page(language, t.title, "", `
    <p class="sub">${t.contact} · ${escape(user.email)}</p>
    ${!user.emailVerified ? `<p>${t.verify}</p>` : submitted && rows.some(open)
      ? `<article><h2>✓ ${t.done}</h2><p>${t.doneBody}</p><a href="/apply">${t.another}</a></article>` : form}
    <h2>${t.mine}</h2>
    <h3>${t.open}</h3>${cards(rows.filter(open))}
    <h3>${t.history}</h3>${cards(rows.filter((row) => !open(row)))}`, postScript, false, brand, { logo: true, wide: true });
}

export function notAdminPage(language: Language, brand: string, email: string) {
  const zh = language === "zh";
  const body = `<p>${zh ? "当前登录的账号是" : "You are signed in as"} <strong>${escape(email)}</strong>${zh
    ? "，它不是管理员账号。请退出后用管理员邮箱登录。" : ", which is not an admin account. Sign out and sign in with the admin email."}</p>
    <button id="switch" type="button">${zh ? "退出并用管理员邮箱登录" : "Sign out and sign in as admin"}</button>`;
  const script = `document.querySelector("#switch").addEventListener("click", async () => {
  await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  window.location.assign("/sign-in?next=/admin/communities");
});`;
  return page(language, zh ? "需要管理员账号" : "Admin account required", "", body, script, false, brand, { logo: true });
}

export function adminPage(language: Language, brand: string, rows: Row[], q = "") {
  const t = copy[language];
  const content = rows.map((row) => {
    const details = [
      [t.contact, row.contactEmail], [t.description, row.description], [t.site, row.websiteUrl],
      [t.callbacks, JSON.parse(row.redirectUris).join("\n")], [t.logo, row.logoUrl], [t.listing, row.listPublicly ? t.yes : t.no],
      [t.created, row.createdAt], [t.updated, row.updatedAt], [t.reviewed, row.reviewedAt], [t.reviewer, row.reviewedBy],
      [t.id, row.id], [t.user, row.userId],
    ];
    const controls = row.status === "pending" ? `
      <label>${t.reason}<textarea name="reason" rows="2" required></textarea></label>
      <div><button value="approve" formnovalidate>${t.approve}</button>
      <button value="reject" class="secondary">${t.reject}</button></div>`
      : canRetry(row) ? `<button value="approve">${t.retry}</button>`
      : row.status === "approved" && row.disabled === 0 ? `<button value="disable" class="secondary">${t.disable}</button>` : "";
    return `<article>${summary(row, t)}
      <dl>${details.map(([key, value]) => `<dt>${key}</dt><dd>${escape(value ?? "—")}</dd>`).join("")}</dl>
      ${controls ? `<form data-path="/admin/communities/${encodeURIComponent(row.id)}">${controls}<span role="alert"></span></form>` : ""}
    </article>`;
  }).join("");
  const search = `<form method="get"><label>${t.lookup}<input name="q" value="${escape(q)}"></label>
    <button type="submit">${t.search}</button></form>`;
  return page(language, t.review, "", search + (content || t.empty), postScript, false, brand, { logo: true, wide: true });
}
