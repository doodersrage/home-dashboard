import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { COOKIE, createSession, LoginLimiter, passwordMatches, SESSION_SECONDS, sessionValid } from "./auth.ts";
import type { Config } from "./config.ts";
import { Feed } from "./feed.ts";
import { loadEvents, loadStatus, mediaTarget } from "./frigate.ts";
import { loadReadings } from "./probeharbor.ts";
import { loadWeather } from "./weather.ts";

const STATIC: Record<string, [file: string, type: string, open: boolean]> = {
  "/": ["index.html", "text/html; charset=utf-8", false],
  "/app.js": ["app.js", "text/javascript; charset=utf-8", false],
  "/login": ["login.html", "text/html; charset=utf-8", true],
  "/style.css": ["style.css", "text/css; charset=utf-8", true],
};
const FORWARD_HEADERS = ["content-type", "content-length", "content-range", "accept-ranges"];

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit = 4096): Promise<string | null> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) return null;
  }
  return body;
}

async function proxy(req: IncomingMessage, res: ServerResponse, target: { url: string; live: boolean }) {
  const abort = new AbortController();
  // Without this, closed tabs would leave camera streams running.
  res.on("close", () => abort.abort());
  // Only the wait for headers is timed: live video runs until the viewer leaves.
  const timer = setTimeout(() => abort.abort(), 30_000);
  try {
    const headers: Record<string, string> = {};
    if (req.headers.range && !target.live) headers.Range = req.headers.range;
    const upstream = await fetch(target.url, { headers, signal: abort.signal, redirect: "manual" });
    clearTimeout(timer);
    if ((upstream.status !== 200 && upstream.status !== 206) || !upstream.body) {
      await upstream.body?.cancel();
      // Frigate answers 400, not 404, when there's no footage for a time range.
      const missing = upstream.status >= 400 && upstream.status < 500;
      return json(res, missing ? 404 : 502, { error: "Video or image not available" });
    }
    const out: Record<string, string> = {};
    for (const name of FORWARD_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) out[name] = value;
    }
    res.writeHead(upstream.status, out);
    await pipeline(Readable.fromWeb(upstream.body as any), res);
  } catch {
    if (!res.headersSent && !res.destroyed) json(res, 502, { error: "Frigate could not be reached" });
    else res.destroy();
  } finally {
    clearTimeout(timer);
  }
}

export function createApp(config: Config): Server {
  const limiter = new LoginLimiter();
  const status = new Feed(() => loadStatus(config.frigateUrl), 10_000, 5_000);
  const weather = config.weather && new Feed(() => loadWeather(config.weather!), 15 * 60_000);
  const sensors = config.probeHarbor && new Feed(() => loadReadings(config.probeHarbor!), 5 * 60_000);
  const cookie = (value: string, age: number) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${config.cookieSecure ? "; Secure" : ""}`;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");

    if (path === "/healthz") return json(res, 200, { ok: true });

    const signedIn = sessionValid(req.headers.cookie, config.sessionSecret, config.password);

    if (req.method === "POST" && path === "/login") {
      const client = req.socket.remoteAddress ?? "unknown";
      const body = await readBody(req);
      if (body === null) return json(res, 413, { error: "Request too large" });
      const given = new URLSearchParams(body).get("password") ?? "";
      let location = "/";
      if (limiter.blocked(client)) location = "/login?error=wait";
      else if (!passwordMatches(given, config.password)) {
        limiter.fail(client);
        location = "/login?error=password";
      } else {
        limiter.clear(client);
        res.setHeader("Set-Cookie", cookie(createSession(config.sessionSecret, config.password), SESSION_SECONDS));
      }
      res.writeHead(303, { Location: location });
      return res.end();
    }
    if (req.method === "POST" && path === "/logout") {
      res.writeHead(303, { Location: "/login", "Set-Cookie": cookie("", 0) });
      return res.end();
    }
    if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });

    const asset = Object.hasOwn(STATIC, path) ? STATIC[path] : undefined;
    if (!signedIn && !asset?.[2]) {
      if (path === "/") {
        res.writeHead(303, { Location: "/login" });
        return res.end();
      }
      return json(res, 401, { error: "Sign in required" });
    }
    if (asset) {
      const content = await readFile(new URL(`../public/${asset[0]}`, import.meta.url));
      res.writeHead(200, { "Content-Type": asset[1] });
      return res.end(content);
    }

    if (path === "/api/status") return json(res, 200, await status.get());
    if (path === "/api/weather") return json(res, 200, weather ? await weather.get() : { status: "off" });
    if (path === "/api/sensors") return json(res, 200, sensors ? await sensors.get() : { status: "off" });
    if (path === "/api/events") {
      try {
        return json(res, 200, { status: "ok", data: await loadEvents(config.frigateUrl, url.searchParams) });
      } catch (err) {
        return json(res, 200, { status: "error", error: (err as Error).message });
      }
    }
    if (path.startsWith("/media/")) {
      const current = await status.get();
      const cameras = "data" in current ? current.data.cameras : [];
      const target = mediaTarget(path, url.searchParams, config, cameras);
      return target ? proxy(req, res, target) : json(res, 404, { error: "Not found" });
    }
    return json(res, 404, { error: "Not found" });
  }

  return createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error("Request failed:", err instanceof Error ? err.message : err);
      if (!res.headersSent) json(res, 500, { error: "Internal error" });
      else res.destroy();
    });
  });
}
