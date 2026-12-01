export type FeedResult<T> =
  | { status: "ok" | "stale"; data: T; fetchedAt: string; error?: string }
  | { status: "error"; error: string };

/**
 * Caches one upstream feed. If a refresh fails, the last good data is still
 * returned, but marked "stale" so it is never shown as current.
 */
export class Feed<T> {
  private data: T | undefined;
  private fetchedAt = 0;
  private nextAttempt = 0;
  private error: string | undefined;
  private pending: Promise<void> | undefined;
  private load: () => Promise<T>;
  private ttlMs: number;
  private retryMs: number;

  constructor(load: () => Promise<T>, ttlMs: number, retryMs = 60_000) {
    this.load = load;
    this.ttlMs = ttlMs;
    this.retryMs = retryMs;
  }

  async get(now = Date.now()): Promise<FeedResult<T>> {
    if (now >= this.nextAttempt) {
      this.pending ??= this.refresh(now).finally(() => {
        this.pending = undefined;
      });
      await this.pending;
    }
    if (this.data === undefined) return { status: "error", error: this.error ?? "No data yet" };
    const fetchedAt = new Date(this.fetchedAt).toISOString();
    return this.error
      ? { status: "stale", data: this.data, fetchedAt, error: this.error }
      : { status: "ok", data: this.data, fetchedAt };
  }

  private async refresh(now: number): Promise<void> {
    try {
      this.data = await this.load();
      this.fetchedAt = now;
      this.error = undefined;
      this.nextAttempt = now + this.ttlMs;
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Request failed";
      this.nextAttempt = now + this.retryMs;
    }
  }
}

/** Fetches JSON. Error text never includes the URL, which can hold a token. */
export async function fetchJson(
  name: string,
  url: string,
  statusMessages: Record<number, string> = {},
  timeoutMs = 10_000,
): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new Error(`${name} could not be reached`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(statusMessages[response.status] ?? `${name} returned HTTP ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${name} returned an invalid response`);
  }
}
