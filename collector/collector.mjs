#!/usr/bin/env node
/**
 * foundryvtt-signpost collector
 *
 * Polls a list of Foundry VTT instances and writes a filtered, public
 * status.json for the static frontend. No dependencies, Node >= 22.
 *
 * Usage:
 *   node collector.mjs [--config path/to/config.json] [--once]
 */

import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const USER_AGENT = "foundryvtt-signpost";
const GM_ROLE = 3; // CONST.USER_ROLES.ASSISTANT; 4 = GAMEMASTER
const MAX_DESCRIPTION_HTML = 20_000;

/* -------------------------------------------- */
/*  Configuration                               */
/* -------------------------------------------- */

const DEFAULTS = {
  output: "./public/status.json",
  stateFile: null,
  interval: 30,
  timeout: 5,
  site: { title: "Foundry VTT", theme: "night", language: "en", updatedFormat: "time",
    timeFormat: "auto", dateFormat: "auto", logo: "default", showTitle: true, favicon: "auto",
    linkTarget: "_self", live: { requireGm: true, minPlayers: 1 },
    customCss: null, texts: {} },
  show: { playerNames: false, description: false, descriptionLength: 2000 },
  adminState: "dim",
  instances: []
};

export async function loadConfig(path) {
  const raw = JSON.parse(await readFile(path, "utf8"));
  const base = dirname(resolve(path));
  const config = {
    ...DEFAULTS,
    ...raw,
    site: { ...DEFAULTS.site, ...raw.site },
    show: { ...DEFAULTS.show, ...raw.show }
  };
  config.output = resolve(base, config.output);
  if ( config.stateFile ) config.stateFile = resolve(base, config.stateFile);
  if ( !["hide", "dim", "show"].includes(config.adminState) ) {
    throw new Error(`adminState must be "hide", "dim" or "show", got "${config.adminState}"`);
  }
  if ( !Array.isArray(config.instances) || !config.instances.length ) {
    throw new Error("config.instances must be a non-empty array");
  }
  config.instances = config.instances.map(i => {
    if ( typeof i === "string" ) i = { url: i };
    const url = new URL(i.url);
    if ( !url.pathname.endsWith("/") ) url.pathname += "/";
    return { ...i, url: url.href, label: i.label ?? url.hostname.split(".")[0] };
  });
  return config;
}

/* -------------------------------------------- */
/*  HTTP helpers                                */
/* -------------------------------------------- */

function request(url, { timeout, redirect = "follow" } = {}) {
  const headers = { "User-Agent": USER_AGENT };
  return fetch(url, { headers, redirect, signal: AbortSignal.timeout(timeout * 1000) });
}

function readSessionCookie(response) {
  for ( const header of response.headers.getSetCookie() ) {
    const match = header.match(/^session=([^;]+)/);
    if ( match ) return match[1];
  }
  return null;
}

/* -------------------------------------------- */
/*  Foundry: /api/status                        */
/* -------------------------------------------- */

async function fetchStatus(instance, timeout) {
  const res = await request(new URL("api/status", instance.url), { timeout });
  if ( !res.ok ) throw new Error(`/api/status returned HTTP ${res.status}`);
  return res.json();
}

/* -------------------------------------------- */
/*  Foundry: getJoinData via socket.io          */
/* -------------------------------------------- */

/**
 * Open a socket.io connection over WebSocket (Foundry 14 no longer accepts
 * long-polling), wait for Foundry's "session" event and, if the session is
 * known, emit "getJoinData" and return its acknowledgement.
 *
 * Resolves { known: false } when Foundry does not recognise the session
 * cookie (expired or server restarted), otherwise { known: true, joinData }.
 */
function requestJoinData(instanceUrl, cookie, timeout) {
  const url = new URL("socket.io/", instanceUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  // v13 reads the session from the query string, v14 from the cookie header.
  url.search = new URLSearchParams({ session: cookie, EIO: "4", transport: "websocket" });

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: { "User-Agent": USER_AGENT, Cookie: `session=${cookie}` } });
    const timer = setTimeout(() => finish(new Error("socket.io: timed out")), timeout * 1000);
    let done = false;

    function finish(error, result) {
      if ( done ) return;
      done = true;
      clearTimeout(timer);
      ws.close();
      if ( error ) reject(error);
      else resolve(result);
    }

    ws.onerror = event => finish(new Error(`socket.io: ${event.error?.message ?? event.message ?? "connection failed"}`));
    ws.onclose = event => finish(new Error(`socket.io: connection closed (${event.code})`));
    ws.onmessage = ({ data }) => {
      const packet = String(data);
      try {
        if ( packet === "2" ) ws.send("3");                    // Engine.IO ping -> pong
        else if ( packet.startsWith("0") ) ws.send("40");      // Engine.IO open -> Socket.IO connect
        else if ( packet.startsWith('42["session"') ) {
          if ( !JSON.parse(packet.slice(2))[1] ) finish(null, { known: false });
          else ws.send('421["getJoinData"]');
        }
        else if ( packet.startsWith("431") ) finish(null, { known: true, joinData: JSON.parse(packet.slice(3))[0] });
      } catch ( err ) {
        finish(err);
      }
    };
  });
}

async function obtainSessionCookie(instance, timeout) {
  const res = await request(new URL("join", instance.url), { timeout, redirect: "manual" });
  await res.body?.cancel();
  const cookie = readSessionCookie(res);
  if ( !cookie ) throw new Error("no session cookie received from /join");
  console.log(`[${instance.label}] obtained new Foundry session`);
  return cookie;
}

/**
 * Fetch join data, re-using the stored session cookie. Foundry keeps every
 * session in memory for a day, so we must not create a new one per poll.
 */
export async function fetchJoinData(instance, state, timeout) {
  for ( let attempt = 0; attempt < 2; attempt++ ) {
    state.cookie ??= await obtainSessionCookie(instance, timeout);
    const result = await requestJoinData(instance.url, state.cookie, timeout);
    if ( result.known ) return result.joinData;
    state.cookie = null; // cookie expired or server restarted
  }
  throw new Error("could not establish a Foundry session");
}

/* -------------------------------------------- */
/*  Mapping to the public status format         */
/* -------------------------------------------- */

/** Foundry enrichers: @UUID[Actor.abc]{Label} -> Label, bare @UUID[...] -> "". */
export function stripEnrichers(html) {
  return String(html ?? "")
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@\w+\[[^\]]*\]/g, "");
}

export function htmlToText(html) {
  return String(html ?? "")
    .replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

export function truncate(text, length) {
  if ( text.length <= length ) return text;
  return `${text.slice(0, length).replace(/\s+\S*$/, "")}…`;
}

export function toIsoDate(value) {
  if ( !value ) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function resolveImage(instance, background) {
  if ( instance.image ) return instance.image;
  if ( !background ) return null;
  try { return new URL(background, instance.url).href; } catch { return null; }
}

export function buildOnlineEntry(instance, status, joinData, show) {
  const world = joinData?.world ?? {};
  const users = joinData?.users ?? [];
  const activeIds = new Set(joinData?.activeUsers ?? []);
  const active = users.filter(u => activeIds.has(u._id));
  // Players are active users without a GM role; the GM is reported separately.
  const players = active.filter(u => (u.role ?? 0) < GM_ROLE);

  const entry = {
    url: instance.url,
    label: instance.label,
    state: "online",
    foundry: status.version ?? null,
    world: {
      id: status.world,
      title: world.title ?? status.world,
      image: resolveImage(instance, world.background),
      nextSession: toIsoDate(world.nextSession)
    },
    system: { id: status.system, version: status.systemVersion ?? null },
    players: {
      count: joinData ? players.length : (status.users ?? 0),
      gm: active.some(u => u.role >= GM_ROLE)
    }
  };
  if ( show.description ) {
    const html = stripEnrichers(world.description).trim();
    const text = truncate(htmlToText(html), show.descriptionLength);
    if ( text ) {
      entry.world.description = text;
      // Raw HTML for the details dialog; the frontend sanitises it with an allowlist.
      if ( html.length <= MAX_DESCRIPTION_HTML ) entry.world.descriptionHtml = html;
    }
  }
  if ( show.playerNames ) entry.players.names = players.map(u => u.name);
  return entry;
}

export function buildOfflineEntry(instance, state, status, lastKnown) {
  const entry = {
    url: instance.url,
    label: instance.label,
    state,
    foundry: status?.version ?? null
  };
  if ( lastKnown ) entry.lastKnown = lastKnown;
  return entry;
}

/* -------------------------------------------- */
/*  Collector                                   */
/* -------------------------------------------- */

export class Collector {
  constructor(config) {
    this.config = config;
    this.instances = config.instances.filter(i => !i.hidden);
    /** @type {Map<string, {cookie: string|null, lastKnown: object|null}>} */
    this.state = new Map(this.instances.map(i => [i.url, { cookie: null, lastKnown: null }]));
  }

  async loadState() {
    if ( !this.config.stateFile ) return;
    try {
      const saved = JSON.parse(await readFile(this.config.stateFile, "utf8"));
      for ( const [url, lastKnown] of Object.entries(saved) ) {
        const state = this.state.get(url);
        if ( state ) state.lastKnown = lastKnown;
      }
    } catch ( err ) {
      if ( err.code !== "ENOENT" ) console.warn(`Could not read state file: ${err.message}`);
    }
  }

  async saveState() {
    if ( !this.config.stateFile ) return;
    const data = Object.fromEntries([...this.state].map(([url, s]) => [url, s.lastKnown]));
    await writeAtomic(this.config.stateFile, JSON.stringify(data, null, 2));
  }

  async collectInstance(instance) {
    const entry = await this.#collectInstance(instance);
    if ( instance.texts && typeof instance.texts === "object" ) entry.texts = instance.texts;
    return entry;
  }

  async #collectInstance(instance) {
    const { timeout, show } = this.config;
    const state = this.state.get(instance.url);

    let status;
    try {
      status = await fetchStatus(instance, timeout);
    } catch ( err ) {
      console.warn(`[${instance.label}] offline: ${err.cause?.code ?? err.message}`);
      return buildOfflineEntry(instance, "offline", null, state.lastKnown);
    }
    if ( !status.active ) return buildOfflineEntry(instance, "admin", status, state.lastKnown);

    let joinData = null;
    try {
      joinData = await fetchJoinData(instance, state, timeout);
    } catch ( err ) {
      console.warn(`[${instance.label}] join data unavailable, using /api/status only: ${err.message}`);
    }

    const entry = buildOnlineEntry(instance, status, joinData, show);
    state.lastKnown = {
      title: entry.world.title,
      system: entry.system.id,
      seen: new Date().toISOString()
    };
    return entry;
  }

  async collect() {
    const instances = await Promise.all(this.instances.map(i => this.collectInstance(i)));
    const { site, adminState, interval } = this.config;
    const output = {
      generatedAt: new Date().toISOString(),
      site: { ...site, adminState, refresh: interval },
      instances
    };
    await writeAtomic(this.config.output, JSON.stringify(output, null, 2));
    await this.saveState();
    return output;
  }
}

async function writeAtomic(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

/* -------------------------------------------- */
/*  CLI                                         */
/* -------------------------------------------- */

async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: "string", short: "c", default: "config.json" },
      once: { type: "boolean", default: false }
    }
  });

  const config = await loadConfig(values.config);
  const collector = new Collector(config);
  await collector.loadState();

  const run = async () => {
    try {
      const out = await collector.collect();
      const summary = out.instances.map(i => `${i.label}:${i.state}`).join(" ");
      console.log(`Wrote ${config.output} (${summary})`);
    } catch ( err ) {
      console.error(`Collection failed: ${err.stack ?? err}`);
      if ( values.once ) process.exitCode = 1;
    }
  };

  if ( values.once ) return run();

  let timer;
  const stop = () => { clearTimeout(timer); process.exit(0); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  const loop = async () => {
    await run();
    timer = setTimeout(loop, config.interval * 1000);
  };
  await loop();
}

function isMain() {
  try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}

if ( isMain() ) {
  main().catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}
