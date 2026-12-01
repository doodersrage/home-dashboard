import type { Config } from "./config.ts";
import { fetchJson } from "./feed.ts";

export type Reading = {
  device: string;
  label: string;
  kind: string;
  unit: string | null;
  value: number | boolean | string | null;
  recordedAt: string | null;
};

/**
 * Keeps only what the dashboard shows. A missing value stays null: it must
 * never turn into a zero or a "closed"/"dry" state.
 */
export function parseReadings(raw: any): Reading[] {
  if (!Array.isArray(raw?.readings)) throw new Error("ProbeHarbor returned an unexpected response");
  return raw.readings.map((r: any) => ({
    device: String(r.device ?? "Unknown device"),
    label: String(r.label ?? r.key ?? "Sensor"),
    kind: String(r.kind ?? "generic"),
    unit: r.unit ?? null,
    // On/off sensors can also carry a number, so their true/false state wins.
    value: r.value_bool ?? r.value_num ?? r.value_text ?? null,
    recordedAt: r.recorded_at ?? null,
  }));
}

export async function loadReadings(p: NonNullable<Config["probeHarbor"]>): Promise<Reading[]> {
  const url = `${p.baseUrl}/api/share/${encodeURIComponent(p.token)}/readings?format=json`;
  return parseReadings(await fetchJson("ProbeHarbor", url));
}
