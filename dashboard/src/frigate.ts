import { fetchJson } from "./feed.ts";

export type Camera = { name: string; stream: string | null; online: boolean; recording: boolean };
export type CameraStatus = { cameras: Camera[]; storage: { usedMb: number; totalMb: number } | null };

/** Frigate's config can contain secrets, so only these fields leave the server. */
export function parseStatus(config: any, stats: any): CameraStatus {
  const streams = new Set(Object.keys(config?.go2rtc?.streams ?? {}));
  const cameras = Object.entries<any>(config?.cameras ?? {})
    .filter(([, c]) => c?.enabled !== false)
    .map(([name, c]) => {
      const preferred = Object.values<string>(c?.live?.streams ?? {})[0] ?? name;
      return {
        name,
        stream: streams.has(preferred) ? preferred : streams.has(name) ? name : null,
        online: Number(stats?.cameras?.[name]?.camera_fps ?? 0) > 0,
        recording: c?.record?.enabled === true,
      };
    });
  const disk = stats?.service?.storage?.["/media/frigate/recordings"];
  return {
    cameras,
    storage:
      typeof disk?.used === "number" && typeof disk?.total === "number"
        ? { usedMb: disk.used, totalMb: disk.total }
        : null,
  };
}

export async function loadStatus(frigateUrl: string): Promise<CameraStatus> {
  const [config, stats] = await Promise.all([
    fetchJson("Frigate", `${frigateUrl}/api/config`),
    fetchJson("Frigate", `${frigateUrl}/api/stats`),
  ]);
  return parseStatus(config, stats);
}

export async function loadEvents(frigateUrl: string, params: URLSearchParams) {
  const q = new URLSearchParams({ include_thumbnails: "0", limit: "30" });
  const camera = params.get("camera");
  if (camera && NAME.test(camera)) q.set("cameras", camera);
  const before = params.get("before");
  if (before && /^\d+(\.\d+)?$/.test(before)) q.set("before", before);
  const events = await fetchJson("Frigate", `${frigateUrl}/api/events?${q}`);
  if (!Array.isArray(events)) throw new Error("Frigate returned an unexpected response");
  return events.map((e: any) => ({
    id: e.id,
    camera: e.camera,
    label: e.label,
    start: e.start_time,
    end: e.end_time ?? null,
    hasClip: e.has_clip === true,
  }));
}

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const EVENT = /^\d+(\.\d+)?-[A-Za-z0-9]+$/;
export const MAX_CLIP_SECONDS = 3600;

/**
 * Maps a /media/ path to the one upstream URL it may reach, or null. This is an
 * allowlist: Frigate's internal port has no login, so never forward raw paths.
 */
export function mediaTarget(
  path: string,
  query: URLSearchParams,
  urls: { frigateUrl: string; go2rtcUrl: string },
  cameras: Camera[],
): { url: string; live: boolean } | null {
  const parts = path.split("/").slice(2);
  const [type, id, ...rest] = parts;
  const file = rest.join("/");

  if (type === "event" && id && EVENT.test(id)) {
    if (file !== "thumbnail.jpg" && file !== "clip.mp4") return null;
    return { url: `${urls.frigateUrl}/api/events/${id}/${file}`, live: false };
  }
  if (type !== "camera" || !id) return null;
  const camera = cameras.find((c) => c.name === id && NAME.test(c.name));
  if (!camera) return null;

  if (file === "latest.jpg") {
    const height = Math.min(Math.max(Number(query.get("height")) || 480, 120), 1080);
    return { url: `${urls.frigateUrl}/api/${id}/latest.jpg?height=${Math.round(height)}`, live: false };
  }
  if (file === "live.mp4" && camera.stream) {
    // Codecs are listed so go2rtc picks audio and video that MP4 can carry.
    const q = new URLSearchParams({ src: camera.stream, mp4: "flac" });
    return { url: `${urls.go2rtcUrl}/api/stream.mp4?${q}`, live: true };
  }
  const range = /^recording\/(\d{9,11})\/(\d{9,11})\.mp4$/.exec(file);
  if (range) {
    const [start, end] = [Number(range[1]), Number(range[2])];
    if (end <= start || end - start > MAX_CLIP_SECONDS) return null;
    return { url: `${urls.frigateUrl}/api/${id}/start/${start}/end/${end}/clip.mp4`, live: false };
  }
  return null;
}
