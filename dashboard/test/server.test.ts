import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { createApp } from "../src/server.ts";

let upstream: Server;
let app: Server;
let base = "";
let liveClosed: Promise<void>;
const seen: string[] = [];

const listen = (server: Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );

async function login(password: string) {
  const res = await fetch(`${base}/login`, {
    method: "POST", body: new URLSearchParams({ password }), redirect: "manual",
  });
  return { location: res.headers.get("location"), cookie: res.headers.get("set-cookie") ?? "" };
}

before(async () => {
  let closed = () => {};
  liveClosed = new Promise((resolve) => { closed = resolve; });
  upstream = createServer((req, res) => {
    seen.push(req.url!);
    const send = (body: unknown) => res.end(JSON.stringify(body));
    if (req.url === "/api/config") {
      return send({ cameras: { front: {} }, go2rtc: { streams: { front: ["rtsp://u:hunter2@cam"] } } });
    }
    if (req.url === "/api/stats") return send({ cameras: { front: { camera_fps: 5 } } });
    if (req.url?.endsWith("/clip.mp4")) {
      res.writeHead(206, { "Content-Type": "video/mp4", "Content-Range": "bytes 0-3/10", "Set-Cookie": "leak=1" });
      return res.end(req.headers.range === "bytes=0-3" ? "clip" : "bad!");
    }
    if (req.url?.startsWith("/api/stream.mp4")) {
      res.writeHead(200, { "Content-Type": "video/mp4" });
      res.write("live");
      return res.on("close", closed);
    }
    res.writeHead(500).end("secret upstream error");
  });
  const url = await listen(upstream);
  app = createApp(loadConfig({
    DASHBOARD_PASSWORD: "correct horse", SESSION_SECRET: "s".repeat(32), FRIGATE_URL: url, GO2RTC_URL: url,
  }));
  base = await listen(app);
});

after(() => {
  for (const server of [app, upstream]) {
    server.close();
    server.closeAllConnections();
  }
});

test("signed-out visitors can't reach cameras or data", async () => {
  for (const path of ["/api/status", "/api/sensors", "/api/events", "/media/camera/front/latest.jpg", "/app.js", "/nope"]) {
    assert.equal((await fetch(base + path)).status, 401, path);
  }
  const home = await fetch(`${base}/`, { redirect: "manual" });
  assert.equal(home.headers.get("location"), "/login");
  assert.equal((await fetch(`${base}/login`)).status, 200);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.deepEqual(seen, [], "nothing should reach Frigate");
});

test("signed-in visitors get data and video without leaks", async () => {
  const { location, cookie } = await login("correct horse");
  assert.equal(location, "/");
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  const headers = { cookie: cookie.split(";")[0]! };

  const status = await (await fetch(`${base}/api/status`, { headers })).text();
  assert.match(status, /"name":"front"/);
  assert.doesNotMatch(status, /hunter2/);
  assert.deepEqual(await (await fetch(`${base}/api/weather`, { headers })).json(), { status: "off" });

  const clip = await fetch(`${base}/media/event/1700000000.1-abc/clip.mp4`, { headers: { ...headers, range: "bytes=0-3" } });
  assert.equal(clip.status, 206);
  assert.equal(clip.headers.get("content-range"), "bytes 0-3/10");
  assert.equal(clip.headers.get("set-cookie"), null);
  assert.equal(await clip.text(), "clip");

  const broken = await fetch(`${base}/media/camera/front/latest.jpg`, { headers });
  assert.equal(broken.status, 502);
  assert.doesNotMatch(await broken.text(), /secret/);
  assert.equal((await fetch(`${base}/api/config`, { headers })).status, 404);
  assert.equal((await fetch(`${base}/api/status`, { headers, method: "DELETE" })).status, 405);
});

test("closing a live view closes the camera stream", { timeout: 5000 }, async () => {
  const { cookie } = await login("correct horse");
  const abort = new AbortController();
  const live = await fetch(`${base}/media/camera/front/live.mp4`, {
    headers: { cookie: cookie.split(";")[0]! }, signal: abort.signal,
  });
  await live.body!.getReader().read();
  abort.abort();
  await liveClosed;
});

// Keep last: this blocks the test client's address.
test("repeated wrong passwords block sign-in", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login("wrong")).location, "/login?error=password");
  const blocked = await login("correct horse");
  assert.equal(blocked.location, "/login?error=wait");
  assert.equal(blocked.cookie, "");
});
