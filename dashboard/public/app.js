const $ = (id) => document.getElementById(id);
const SENSOR_OLD_MS = 45 * 60_000; // ProbeHarbor polls about every 15 minutes.

// Everything from a feed goes in as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const title = (s) => s.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());
const when = (value) => new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

function ago(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

function note(id, text) {
  if ($(id).textContent !== (text ?? "")) $(id).textContent = text ?? "";
  $(id).hidden = !text;
}

async function get(path) {
  const response = await fetch(path);
  if (response.status === 401) {
    location.href = "/login";
    throw new Error("Sign in required");
  }
  return response.json();
}

async function load(path, noteId, render, offText) {
  try {
    const result = await get(path);
    if (result.status === "off") return note(noteId, offText);
    if (result.status === "error") return note(noteId, result.error);
    note(noteId, result.status === "stale" ? `${result.error}. Showing data from ${when(result.fetchedAt)}.` : "");
    render(result.data);
  } catch {
    note(noteId, "The dashboard server could not be reached. Anything shown here may be out of date.");
  }
}

/* Cameras */
const tiles = new Map();
let cameras = [];

function renderCameras(data) {
  cameras = data.cameras;
  for (const [name, tile] of tiles) {
    if (!cameras.some((c) => c.name === name)) {
      tile.root.remove();
      tiles.delete(name);
    }
  }
  for (const camera of cameras) {
    let tile = tiles.get(camera.name);
    if (!tile) {
      const img = el("img", { alt: "" });
      const state = el("span", { className: "muted" });
      const row = el("span", { className: "row" }, el("span", { textContent: title(camera.name) }), state);
      const root = el("button", { type: "button", className: "camera" }, img, row);
      root.addEventListener("click", () => openLive(camera.name));
      tile = { root, img, state };
      tiles.set(camera.name, tile);
      $("cameras").append(root);
    }
    tile.state.textContent = !camera.online ? "⚠ Offline" : camera.recording ? "● Recording on" : "○ Not recording";
    // Frigate can return an old frame for an offline camera, so don't show it as live.
    if (!camera.online) tile.img.removeAttribute("src");
  }
  if (!cameras.length) note("cameras-note", "Frigate has no cameras set up yet.");

  const known = new Set([...$("camera").options].map((o) => o.value));
  for (const c of cameras) if (!known.has(c.name)) $("camera").append(new Option(title(c.name), c.name));

  const s = data.storage;
  $("storage").textContent = s
    ? `Recording drive: ${Math.round((s.usedMb / s.totalMb) * 100)}% full, ${Math.round((s.totalMb - s.usedMb) / 1024)} GB not used`
    : "";
}

function refreshSnapshots() {
  if (document.hidden || $("player").open) return;
  for (const camera of cameras) {
    if (camera.online) tiles.get(camera.name).img.src = `/media/camera/${camera.name}/latest.jpg?height=480&t=${Date.now()}`;
  }
}

/* Player */
let liveTimer;

function openPlayer(heading, node) {
  closeMedia();
  $("player-title").textContent = heading;
  $("stage").replaceChildren(node);
  note("player-note", "");
  if (!$("player").open) $("player").showModal();
}

function closeMedia() {
  clearInterval(liveTimer);
  const video = $("stage").querySelector("video");
  if (video) {
    // Clearing src closes the connection, which stops the camera stream.
    video.onerror = null;
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
  $("stage").replaceChildren();
}

function openSnapshots(name, message) {
  const img = el("img", { alt: `Latest image from ${title(name)}` });
  const update = () => { img.src = `/media/camera/${name}/latest.jpg?height=1080&t=${Date.now()}`; };
  openPlayer(`${title(name)}: still images`, img);
  note("player-note", message);
  update();
  liveTimer = setInterval(update, 1000);
}

function openLive(name) {
  const camera = cameras.find((c) => c.name === name);
  if (!camera?.online) {
    openPlayer(title(name), el("p", { textContent: "This camera is offline. Earlier recordings may still be available below." }));
    return;
  }
  const safari = /Safari\//.test(navigator.userAgent) && !/Chrom(e|ium)\/|Android/.test(navigator.userAgent);
  if (!camera.stream || safari) {
    openSnapshots(name, safari
      ? "Safari can't play this live stream, so this shows about one image per second."
      : "This camera has no live stream set up, so this shows about one image per second.");
    return;
  }
  const video = el("video", { controls: true, muted: true, playsInline: true });
  video.onerror = () => openSnapshots(name, "This browser couldn't play the live stream, so this shows about one image per second. H.265 video is a common cause.");
  openPlayer(`${title(name)}: live`, video);
  video.src = `/media/camera/${name}/live.mp4`;
  // autoplay alone never starts: it waits for enough buffered video to reach
  // the end, and a live stream has no end.
  video.play().catch(() => {}); // onerror handles failures; the controls still work
}

function openClip(heading, src) {
  const video = el("video", { controls: true, autoplay: true, playsInline: true });
  video.onerror = () => note("player-note", "This video can't be played. There may be no recording for that time, or this browser may not support its format (such as H.265).");
  openPlayer(heading, video);
  video.src = src;
}

$("close").addEventListener("click", () => $("player").close());
$("player").addEventListener("close", closeMedia);

/* Weather: WMO codes used by Open-Meteo */
function sky(code) {
  if (code === 0) return ["☀️", "Clear"];
  if (code <= 2) return ["🌤️", "Partly cloudy"];
  if (code === 3) return ["☁️", "Cloudy"];
  if (code === 45 || code === 48) return ["🌫️", "Fog"];
  if (code >= 51 && code <= 57) return ["🌦️", "Drizzle"];
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return ["🌧️", "Rain"];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ["🌨️", "Snow"];
  if (code >= 95) return ["⛈️", "Storms"];
  return ["", "Unknown"];
}

function renderWeather(w) {
  const [icon, text] = sky(w.current.code);
  const deg = (n) => (n == null ? "—" : `${Math.round(n)}°`);
  const now = el("div", { className: "now" },
    el("strong", { textContent: `${Math.round(w.current.temperature)}${w.units.temperature}` }),
    el("span", { textContent: `${icon} ${text}` }),
    el("span", { className: "muted", textContent: `Feels like ${deg(w.current.feelsLike)} · Humidity ${w.current.humidity}% · Wind ${Math.round(w.current.wind)} ${w.units.wind}` }));
  const days = el("div", { className: "days" }, ...w.days.map((d) => {
    const [dayIcon, dayText] = sky(d.code);
    // Noon keeps the date from shifting a day in other time zones.
    const name = new Date(`${d.date}T12:00`).toLocaleDateString([], { weekday: "short" });
    return el("div", {},
      el("b", { textContent: name }),
      el("span", { textContent: `${dayIcon} ${dayText}` }),
      el("span", { textContent: `${deg(d.high)} / ${deg(d.low)}` }),
      el("span", { className: "muted", textContent: d.rainChance == null ? "Precip —" : `Precip ${d.rainChance}%` }));
  }));
  $("weather").replaceChildren(now, days);
}

/* ProbeHarbor */
function sensorValue(r) {
  if (r.value === null) return "No data";
  if (typeof r.value === "boolean") {
    const words = { door: ["Open", "Closed"], flood: ["Wet", "Dry"], leak: ["Wet", "Dry"], motion: ["Motion", "No motion"], power: ["On", "Off"] }[r.kind];
    return words ? words[r.value ? 0 : 1] : r.value ? "Yes" : "No";
  }
  const value = typeof r.value === "number" ? Math.round(r.value * 10) / 10 : r.value;
  if (!r.unit) return String(value);
  return /^[FC]$/.test(r.unit) ? `${value}°${r.unit}` : `${value} ${r.unit}`;
}

function renderSensors(readings) {
  $("sensors").replaceChildren(...readings.map((r) => {
    const time = r.recordedAt ? Date.parse(r.recordedAt) : NaN;
    const age = Date.now() - time;
    const old = !(age <= SENSOR_OLD_MS); // also true when the time is missing
    const freshness = Number.isNaN(time) ? "⚠ Time unknown" : old ? `⚠ Out of date: ${ago(age)}` : ago(age);
    return el("div", { className: old ? "sensor old" : "sensor" },
      el("span", { textContent: r.label }),
      el("strong", { textContent: sensorValue(r) }),
      el("div", { className: "muted", textContent: r.device }),
      el("div", { className: "muted", textContent: freshness }));
  }));
  if (!readings.length) note("sensors-note", "ProbeHarbor has no readings to show yet.");
}

/* Recordings */
let events = [];
let eventsRequest = 0;

function renderEvents() {
  $("events").replaceChildren(...events.map((e) => {
    const heading = `${title(e.label)} · ${title(e.camera)}`;
    const button = el("button", { type: "button", className: "event", disabled: !e.hasClip },
      el("img", { src: `/media/event/${e.id}/thumbnail.jpg`, alt: "", loading: "lazy" }),
      el("span", { textContent: heading }),
      el("span", { className: "muted", textContent: when(e.start * 1000) + (e.end === null ? " · in progress" : e.hasClip ? "" : " · no clip") }));
    button.addEventListener("click", () => openClip(`${heading}, ${when(e.start * 1000)}`, `/media/event/${e.id}/clip.mp4`));
    return button;
  }));
}

async function loadEvents(older = false) {
  const request = ++eventsRequest;
  const q = new URLSearchParams();
  if ($("camera").value) q.set("camera", $("camera").value);
  if (older && events.length) q.set("before", events.at(-1).start);
  await load(`/api/events?${q}`, "events-note", (data) => {
    if (request !== eventsRequest) return; // a newer request replaced this one
    events = older ? [...events, ...data] : data;
    $("more").hidden = data.length < 30;
    renderEvents();
    if (!events.length) note("events-note", "No events found. You can still play any saved footage by choosing a camera and time above.");
  });
}

$("camera").addEventListener("change", () => loadEvents());
$("more").addEventListener("click", () => loadEvents(true));
$("lookup").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("camera").value;
  if (!name) return note("events-note", "Choose a camera to play a recording.");
  const start = Math.floor(new Date($("from").value).getTime() / 1000);
  const now = Math.floor(Date.now() / 1000);
  if (start >= now) return note("events-note", "Choose a time in the past.");
  note("events-note", "");
  const end = Math.min(start + Number($("minutes").value) * 60, now);
  openClip(`${title(name)}, ${when(start * 1000)}`, `/media/camera/${name}/recording/${start}/${end}.mp4`);
});

/* Start */
const local = new Date(Date.now() - 10 * 60_000);
local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
$("from").value = local.toISOString().slice(0, 16);

const tick = () => { $("clock").textContent = new Date().toLocaleString([], { dateStyle: "full", timeStyle: "short" }); };
const loadStatus = () => load("/api/status", "cameras-note", renderCameras);
const loadWeather = () => load("/api/weather", "weather-note", renderWeather, "Weather isn't set up. Add your latitude and longitude to .env.");
const loadSensors = () => load("/api/sensors", "sensors-note", renderSensors, "ProbeHarbor isn't set up. Add a share link token to .env.");

tick();
setInterval(tick, 10_000);
loadStatus().then(refreshSnapshots);
setInterval(loadStatus, 15_000);
setInterval(refreshSnapshots, 5_000);
loadWeather();
setInterval(loadWeather, 5 * 60_000);
loadSensors();
setInterval(loadSensors, 60_000);
loadEvents();
// Skip the refresh once older pages are open, so they don't disappear.
setInterval(() => { if (events.length <= 30 && !document.hidden) loadEvents(); }, 30_000);
