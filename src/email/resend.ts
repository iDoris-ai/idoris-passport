const ENDPOINT = "https://api.resend.com/emails";

type SendResendEmailArgs = {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  tag?: string;
  /** Override for local capture. Only a loopback http(s) URL is honored. */
  endpoint?: string;
};

export function resendEndpoint(override?: string): string {
  if (!override?.trim()) return ENDPOINT;
  try {
    const url = new URL(override);
    if ((url.protocol === "http:" || url.protocol === "https:") &&
        (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]")) {
      return url.href;
    }
  } catch {}
  return ENDPOINT;
}

function safeTag(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}

/** Minimal Resend HTTP API call; no SDK. */
export async function sendResendEmail({
  apiKey,
  from,
  to,
  subject,
  text,
  html,
  tag,
  endpoint,
}: SendResendEmailArgs): Promise<{ ok: boolean; error?: string }> {
  let response: Response;
  try {
    response = await fetch(resendEndpoint(endpoint), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text,
        ...(html ? { html } : {}),
        ...(tag ? { tags: [{ name: "template", value: safeTag(tag) }] } : {}),
      }),
    });
  } catch {
    return { ok: false, error: "network_error" };
  }
  if (!response.ok) return { ok: false, error: `resend ${response.status}` };
  return { ok: true };
}
