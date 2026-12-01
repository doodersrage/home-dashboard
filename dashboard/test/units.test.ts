import assert from "node:assert/strict";
import { test } from "node:test";
import { COOKIE, createSession, LoginLimiter, sessionValid, SESSION_SECONDS } from "../src/auth.ts";
import { loadConfig } from "../src/config.ts";
import { Feed } from "../src/feed.ts";
import { mediaTarget, parseStatus } from "../src/frigate.ts";
import { loadReadings, parseReadings } from "../src/probeharbor.ts";
import { parseWeather } from "../src/weather.ts";

const base = { DASHBOARD_PASSWORD: "correct horse", SESSION_SECRET: "s".repeat(32) };

test("config rejects weak secrets and half-set coordinates", () => {
  assert.throws(() => loadConfig({ ...base, DASHBOARD_PASSWORD: "short" }), /10 characters/);
  assert.throws(() => loadConfig({ ...base, SESSION_SECRET: "short" }), /32 characters/);
  assert.throws(() => loadConfig({ ...base, WEATHER_LATITUDE: "40" }), /both/);
  assert.throws(() => loadConfig({ ...base, WEATHER_LATITUDE: "91", WEATHER_LONGITUDE: "0" }), /between/);
  assert.equal(loadConfig(base).weather, null);
  // Zero is a valid coordinate, not a missing one.
  assert.equal(loadConfig({ ...base, WEATHER_LATITUDE: "0", WEATHER_LONGITUDE: "0" }).weather?.latitude, 0);
});

test("sessions expire, reject tampering and end when the password changes", () => {
  const now = 1_000_000_000_000;
  const value = createSession("secret", "pw", now);
  const header = `other=1; ${COOKIE}=${value}`;
  assert.equal(sessionValid(header, "secret", "pw", now), true);
  assert.equal(sessionValid(header, "secret", "new", now), false);
  assert.equal(sessionValid(header, "secret", "pw", now + SESSION_SECONDS * 1000), false);
  const [expires, signature] = value.split(".");
  assert.equal(sessionValid(`${COOKIE}=${Number(expires) + 1}.${signature}`, "secret", "pw", now), false);
  for (const bad of [undefined, "", `${COOKIE}=`, `${COOKIE}=x.y`, `${header}.z`]) {
    assert.equal(sessionValid(bad, "secret", "pw", now), false);
  }
});

test("login limiter blocks, then recovers", () => {
  const limiter = new LoginLimiter(2, 1000);
  limiter.fail("a", 0);
  assert.equal(limiter.blocked("a", 1), false);
  limiter.fail("a", 1);
  assert.equal(limiter.blocked("a", 2), true);
  assert.equal(limiter.blocked("b", 2), false);
  assert.equal(limiter.blocked("a", 1000), false);
});

test("a feed marks old data stale after a failure, then recovers", async () => {
  let fail = false;
  let calls = 0;
  const feed = new Feed(async () => {
    calls += 1;
    if (fail) throw new Error("down");
    return calls;
  }, 100, 10);
  assert.deepEqual(await feed.get(1000), { status: "ok", data: 1, fetchedAt: new Date(1000).toISOString() });
  await feed.get(1050);
  assert.equal(calls, 1);
  fail = true;
  assert.deepEqual(await feed.get(1100), {
    status: "stale", data: 1, fetchedAt: new Date(1000).toISOString(), error: "down",
  });
  fail = false;
  assert.equal((await feed.get(1110)).status, "ok");
});

test("a feed shares one request and reports an error when it has no data", async () => {
  let calls = 0;
  const feed = new Feed(async () => {
    calls += 1;
    throw new Error("down");
  }, 100);
  const results = await Promise.all([feed.get(1000), feed.get(1000)]);
  assert.equal(calls, 1);
  assert.deepEqual(results[0], { status: "error", error: "down" });
});

test("ProbeHarbor: missing stays missing, and false and zero are kept", () => {
  const readings = parseReadings({
    readings: [
      { kind: "temperature", value_num: null, value_bool: null, value_text: null },
      { kind: "flood", value_num: null, value_bool: false },
      { kind: "door", value_num: 0, value_bool: true },
      { kind: "temperature", value_num: 0, value_bool: null },
    ],
  });
  assert.deepEqual(readings.map((r) => r.value), [null, false, true, 0]);
  assert.equal(readings[0]!.recordedAt, null);
  assert.throws(() => parseReadings({ error: "no" }), /unexpected/);
});

test("ProbeHarbor accepts a token or a full share link", () => {
  const token = (value: string) => loadConfig({ ...base, PROBEHARBOR_SHARE_TOKEN: value }).probeHarbor?.token;
  assert.equal(token("abc123"), "abc123");
  assert.equal(token(" https://probeharbor.dev/share/abc123/?x=1 "), "abc123");
  assert.notEqual(token("https://probeharbor.dev/share/chart/abc123"), "abc123");
  assert.equal(token(""), undefined);
});

test("ProbeHarbor explains a rejected link without showing its token", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 404 }));
  await assert.rejects(loadReadings({ baseUrl: "https://example.test", token: "hunter2" }), (err: Error) => {
    assert.match(err.message, /doesn't recognize this share link/);
    assert.doesNotMatch(err.message, /hunter2/);
    return true;
  });
});

test("weather: an error in the response body is treated as a failure", () => {
  assert.throws(() => parseWeather({ error: true, reason: "overloaded" }, "us"), /overloaded/);
  assert.throws(() => parseWeather({}, "us"), /unexpected/);
});

test("camera status leaves out everything else in Frigate's config", () => {
  const result = parseStatus(
    {
      go2rtc: { streams: { front: ["rtsp://user:hunter2@camera"], other: [] } },
      cameras: {
        front: { record: { enabled: true }, ffmpeg: { inputs: [{ path: "rtsp://user:hunter2@camera" }] } },
        side: { live: { streams: { Main: "other" } } },
        off: { enabled: false },
      },
    },
    { cameras: { front: { camera_fps: 5 } }, service: { storage: { "/media/frigate/recordings": { used: 1, total: 2 } } } },
  );
  assert.deepEqual(result, {
    cameras: [
      { name: "front", stream: "front", online: true, recording: true },
      { name: "side", stream: "other", online: false, recording: false },
    ],
    storage: { usedMb: 1, totalMb: 2 },
  });
});

test("media paths can reach only allowed URLs", () => {
  const urls = { frigateUrl: "http://f", go2rtcUrl: "http://g" };
  const cameras = [{ name: "front", stream: "front_main", online: true, recording: true }];
  const target = (path: string, q = "") => mediaTarget(path, new URLSearchParams(q), urls, cameras)?.url ?? null;

  assert.equal(target("/media/event/1700000000.123-abc123/clip.mp4"), "http://f/api/events/1700000000.123-abc123/clip.mp4");
  assert.equal(target("/media/camera/front/latest.jpg", "height=99999"), "http://f/api/front/latest.jpg?height=1080");
  assert.equal(target("/media/camera/front/live.mp4", "src=exec:id"), "http://g/api/stream.mp4?src=front_main&mp4=flac");
  assert.equal(target("/media/camera/front/recording/1700000000/1700000300.mp4"), "http://f/api/front/start/1700000000/end/1700000300/clip.mp4");
  for (const path of [
    "/media/event/../config",
    "/media/event/1700000000.1-abc/delete",
    "/media/event/%2e%2e/clip.mp4",
    "/media/camera/config/latest.jpg",
    "/media/camera/front/../../config",
    "/media/camera/front/recording/1700000300/1700000000.mp4",
    "/media/camera/front/recording/1700000000/1700009999.mp4",
    "/media/",
  ]) assert.equal(target(path), null, path);
});
