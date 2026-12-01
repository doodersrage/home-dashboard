export type Config = {
  port: number;
  password: string;
  sessionSecret: string;
  cookieSecure: boolean;
  frigateUrl: string;
  go2rtcUrl: string;
  probeHarbor: { baseUrl: string; token: string } | null;
  weather: { latitude: number; longitude: number; units: "us" | "metric" } | null;
};

type Env = Record<string, string | undefined>;

function coordinate(env: Env, key: string, limit: number): number | null {
  const raw = env[key]?.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || Math.abs(value) > limit) {
    throw new Error(`${key} must be a number between -${limit} and ${limit}`);
  }
  return value;
}

export function loadConfig(env: Env): Config {
  const password = env.DASHBOARD_PASSWORD ?? "";
  const sessionSecret = env.SESSION_SECRET ?? "";
  if (password.length < 10) throw new Error("DASHBOARD_PASSWORD must be at least 10 characters");
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");

  const latitude = coordinate(env, "WEATHER_LATITUDE", 90);
  const longitude = coordinate(env, "WEATHER_LONGITUDE", 180);
  if ((latitude === null) !== (longitude === null)) {
    throw new Error("Set both WEATHER_LATITUDE and WEATHER_LONGITUDE, or neither");
  }
  const units = env.WEATHER_UNITS?.trim() || "us";
  if (units !== "us" && units !== "metric") throw new Error("WEATHER_UNITS must be us or metric");

  // Accepts the token alone or the whole link. Chart links don't match, because
  // their tokens can't be used to get readings.
  const shared = env.PROBEHARBOR_SHARE_TOKEN?.trim() ?? "";
  const token = /\/share\/([^/?#]+)\/?(?:[?#].*)?$/.exec(shared)?.[1] ?? shared;
  const trim = (url: string) => url.replace(/\/+$/, "");
  return {
    port: Number(env.PORT || 8080),
    password,
    sessionSecret,
    cookieSecure: env.COOKIE_SECURE === "true",
    frigateUrl: trim(env.FRIGATE_URL || "http://frigate:5000"),
    go2rtcUrl: trim(env.GO2RTC_URL || "http://frigate:1984"),
    probeHarbor: token
      ? { baseUrl: trim(env.PROBEHARBOR_URL || "https://probeharbor.dev"), token }
      : null,
    weather: latitude !== null && longitude !== null ? { latitude, longitude, units } : null,
  };
}
