// Connects your Nest doorbell. Run with Node 24 or newer: node scripts/nest-setup.ts
// Saves the credentials to nest-credentials.env, readable only by you. See docs/nest.md.
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";

const REDIRECT = "https://www.google.com";
const OUTPUT = new URL("../nest-credentials.env", import.meta.url);
const rl = createInterface({ input: process.stdin, output: process.stdout });

async function ask(question: string): Promise<string> {
  const answer = (await rl.question(question)).trim();
  if (!answer) throw new Error("A value is required");
  return answer;
}

async function request(step: string, url: string, init: RequestInit): Promise<any> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = body.error_description ?? body.error?.message ?? body.error ?? "no details given";
    throw new Error(`${step} failed (HTTP ${response.status}): ${reason}`);
  }
  return body;
}

try {
  const projectId = await ask("Device Access project ID: ");
  const clientId = await ask("OAuth client ID: ");
  const clientSecret = await ask("OAuth client secret: ");

  const query = new URLSearchParams({
    redirect_uri: REDIRECT,
    access_type: "offline",
    prompt: "consent",
    client_id: clientId,
    response_type: "code",
    scope: "https://www.googleapis.com/auth/sdm.service",
  });
  console.log("\nOpen this link, allow access to the doorbell, and continue until you reach google.com:\n");
  console.log(`https://nestservices.google.com/partnerconnections/${encodeURIComponent(projectId)}/auth?${query}\n`);
  const pasted = await ask("Paste the full google.com address you ended on: ");
  const code = new URL(pasted).searchParams.get("code");
  if (!code) throw new Error("That address doesn't include a code");

  const token = await request("Sign-in", "https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret, code,
      grant_type: "authorization_code", redirect_uri: REDIRECT,
    }),
  });
  if (!token.refresh_token) throw new Error("Google didn't return a refresh token. Run this again and allow access.");

  const { devices = [] } = await request(
    "Device list",
    `https://smartdevicemanagement.googleapis.com/v1/enterprises/${encodeURIComponent(projectId)}/devices`,
    { headers: { Authorization: `Bearer ${token.access_token}` } },
  );
  const cameras = devices.filter((d: any) => d.traits?.["sdm.devices.traits.CameraLiveStream"]);
  if (!cameras.length) throw new Error("No cameras were shared. Run this again and turn on the doorbell when asked.");

  console.log("");
  cameras.forEach((d: any, i: number) => {
    const name = d.traits["sdm.devices.traits.Info"]?.customName || d.parentRelations?.[0]?.displayName || "Unnamed";
    const protocols = d.traits["sdm.devices.traits.CameraLiveStream"].supportedProtocols ?? ["not reported"];
    console.log(`${i + 1}. ${name} (${d.type.split(".").at(-1)}): ${protocols.join(", ")}`);
  });
  const pick = cameras.length === 1 ? 1 : Number(await ask("Doorbell number: "));
  const device = cameras[pick - 1];
  if (!device) throw new Error("That number isn't in the list");

  const values = {
    FRIGATE_NEST_CLIENT_ID: clientId,
    FRIGATE_NEST_CLIENT_SECRET: clientSecret,
    FRIGATE_NEST_REFRESH_TOKEN: token.refresh_token,
    FRIGATE_NEST_PROJECT_ID: projectId,
    FRIGATE_NEST_DEVICE_ID: device.name.split("/").at(-1),
  };
  // These go straight into a go2rtc URL, so they need to be URL-encoded.
  const lines = Object.entries(values).map(([key, value]) => `${key}='${encodeURIComponent(value)}'`);
  // "wx" stops this from replacing an existing credentials file.
  await writeFile(OUTPUT, `${lines.join("\n")}\n`, { mode: 0o600, flag: "wx" });

  const protocols: string[] = device.traits["sdm.devices.traits.CameraLiveStream"].supportedProtocols ?? [];
  console.log("\nSaved nest-credentials.env. Move its lines into .env, then delete the file.");
  console.log(
    protocols.includes("RTSP")
      ? "This doorbell supports RTSP: keep &protocols=RTSP in the Frigate config."
      : protocols.includes("WEB_RTC")
        ? "This doorbell supports only WebRTC: remove &protocols=RTSP from the Frigate config."
        : "Google didn't report a protocol go2rtc can use, so this doorbell may not stream.",
  );
} catch (err) {
  const e = err as NodeJS.ErrnoException;
  console.error(e.code === "EEXIST" ? "\nnest-credentials.env already exists. Move or delete it, then run this again." : `\n${e.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
