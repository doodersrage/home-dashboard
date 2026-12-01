import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const COOKIE = "hd_session";
export const SESSION_SECONDS = 30 * 24 * 3600;

const digest = (value: string) => createHash("sha256").update(value).digest();

export function passwordMatches(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}

// The password is part of the key, so changing it signs every browser out.
function sign(expires: string, secret: string, password: string): string {
  return createHmac("sha256", `${secret}\0${password}`).update(expires).digest("base64url");
}

export function createSession(secret: string, password: string, now = Date.now()): string {
  const expires = String(Math.floor(now / 1000) + SESSION_SECONDS);
  return `${expires}.${sign(expires, secret, password)}`;
}

export function sessionValid(
  cookieHeader: string | undefined,
  secret: string,
  password: string,
  now = Date.now(),
): boolean {
  const pair = (cookieHeader ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!pair) return false;
  const [expires, signature, extra] = pair.slice(COOKIE.length + 1).split(".");
  if (!expires || !signature || extra !== undefined || !/^\d+$/.test(expires)) return false;
  if (Number(expires) * 1000 <= now) return false;
  return timingSafeEqual(digest(signature), digest(sign(expires, secret, password)));
}

/** Slows password guessing. Counts failures per client address. */
export class LoginLimiter {
  private failures = new Map<string, { count: number; resetAt: number }>();
  private max: number;
  private windowMs: number;
  constructor(max = 5, windowMs = 15 * 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }
  blocked(client: string, now = Date.now()): boolean {
    const entry = this.failures.get(client);
    if (!entry) return false;
    if (entry.resetAt <= now) {
      this.failures.delete(client);
      return false;
    }
    return entry.count >= this.max;
  }
  fail(client: string, now = Date.now()): void {
    for (const [key, entry] of this.failures) if (entry.resetAt <= now) this.failures.delete(key);
    const entry = this.failures.get(client) ?? { count: 0, resetAt: now + this.windowMs };
    entry.count += 1;
    this.failures.set(client, entry);
  }
  clear(client: string): void {
    this.failures.delete(client);
  }
}
