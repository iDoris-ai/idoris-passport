// Rate limits sized for a school: a whole class shares one public IP address
// and signs in within the same minute.
import type { D1Database } from "@cloudflare/workers-types";
import { normalizeIP } from "@better-auth/core/utils/ip";

export interface RateLimitRule {
  /** Seconds. */
  window: number;
  max: number;
}

/**
 * Per IP address and path. Better Auth's own limits (3 codes, 20 token requests
 * a minute) are far below one class. The token and userinfo calls come from the
 * apps' servers, and Workers on other zones all share one IP address.
 */
export const IP_RULES: Record<string, RateLimitRule> = {
  "/email-otp/send-verification-otp": { window: 60, max: 200 },
  "/sign-in/email-otp": { window: 60, max: 200 },
  "/sign-in/social": { window: 60, max: 200 },
  "/oauth2/authorize": { window: 60, max: 600 },
  "/oauth2/token": { window: 60, max: 1000 },
  "/oauth2/userinfo": { window: 60, max: 1000 },
  "/oauth2/revoke": { window: 60, max: 600 },
};

const HOUR = 60 * 60;
/** Codes one address can be sent, whoever asks: protects its owner from mail floods. */
const EMAIL_RULES: RateLimitRule[] = [{ window: 60, max: 3 }, { window: HOUR, max: 10 }];
/** Codes one IP address can request in an hour, to any addresses. */
const SEND_IP_RULE: RateLimitRule = { window: HOUR, max: 1000 };

/**
 * Counts one request in a fixed window, in one atomic statement. Better Auth's
 * database storage only resets after a whole window without requests, so steady
 * traffic adds up until it is blocked. `lastRequest` holds the window's start.
 */
export async function consume(db: D1Database, key: string, rule: RateLimitRule): Promise<{ allowed: boolean; retryAfter: number | null }> {
  const now = Date.now();
  const expired = now - rule.window * 1000;
  const row = await db.prepare(`insert into "rateLimit" ("id", "key", "count", "lastRequest") values (?1, ?2, 1, ?3)
    on conflict ("key") do update set
      "count" = case when "lastRequest" <= ?4 then 1 else "count" + 1 end,
      "lastRequest" = case when "lastRequest" <= ?4 then ?3 else "lastRequest" end
    where "lastRequest" <= ?4 or "count" < ?5
    returning "count"`).bind(crypto.randomUUID(), key, now, expired, rule.max).first<{ count: number }>();
  if (!row) {
    const current = await db.prepare(`select "lastRequest" from "rateLimit" where "key" = ?1`).bind(key).first<{ lastRequest: number }>();
    return { allowed: false, retryAfter: Math.max(1, Math.ceil(((current?.lastRequest ?? now) - expired) / 1000)) };
  }
  // A new window is a good moment to drop rows older than the longest one.
  if (row.count === 1) await db.prepare(`delete from "rateLimit" where "lastRequest" < ?1`).bind(now - HOUR * 1000).run();
  return { allowed: true, retryAfter: null };
}

/** The limits on sending a sign-in code that the path rules cannot express. Returns seconds to wait, or null. */
export async function codeSendBlocked(db: D1Database, email: string, ip: string | null): Promise<number | null> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email)));
  const hash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const limits: [string, RateLimitRule][] = [
    // One IPv6 host usually holds a whole /64, so count that as one address, as Better Auth's path limits do.
    ...(ip ? [[`code-ip:${normalizeIP(ip, { ipv6Subnet: 64 })}`, SEND_IP_RULE] as [string, RateLimitRule]] : []),
    ...EMAIL_RULES.map((rule) => [`code-email:${rule.window}:${hash}`, rule] as [string, RateLimitRule]),
  ];
  for (const [key, rule] of limits) {
    const { allowed, retryAfter } = await consume(db, key, rule);
    if (!allowed) return retryAfter;
  }
  return null;
}
