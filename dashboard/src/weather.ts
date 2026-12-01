import type { Config } from "./config.ts";
import { fetchJson } from "./feed.ts";

export type Weather = {
  units: { temperature: string; wind: string };
  current: { time: string; temperature: number; feelsLike: number; humidity: number; wind: number; code: number };
  days: { date: string; code: number; high: number; low: number; rainChance: number | null }[];
};

export function weatherUrl(w: NonNullable<Config["weather"]>): string {
  const q = new URLSearchParams({
    latitude: String(w.latitude),
    longitude: String(w.longitude),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    forecast_days: "7",
    timezone: "auto",
    temperature_unit: w.units === "us" ? "fahrenheit" : "celsius",
    wind_speed_unit: w.units === "us" ? "mph" : "kmh",
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

export function parseWeather(raw: any, units: "us" | "metric"): Weather {
  // Open-Meteo can report an overload in the body, so don't rely on the status alone.
  if (raw?.error) throw new Error(`Weather service: ${raw.reason ?? "unknown error"}`);
  const { current: c, daily: d } = raw ?? {};
  if (typeof c?.temperature_2m !== "number" || !Array.isArray(d?.time)) {
    throw new Error("Weather service returned an unexpected response");
  }
  return {
    units: units === "us" ? { temperature: "°F", wind: "mph" } : { temperature: "°C", wind: "km/h" },
    current: {
      time: c.time,
      temperature: c.temperature_2m,
      feelsLike: c.apparent_temperature,
      humidity: c.relative_humidity_2m,
      wind: c.wind_speed_10m,
      code: c.weather_code,
    },
    days: d.time.map((date: string, i: number) => ({
      date,
      code: d.weather_code[i],
      high: d.temperature_2m_max[i],
      low: d.temperature_2m_min[i],
      rainChance: d.precipitation_probability_max?.[i] ?? null,
    })),
  };
}

export async function loadWeather(w: NonNullable<Config["weather"]>): Promise<Weather> {
  return parseWeather(await fetchJson("Weather service", weatherUrl(w)), w.units);
}
