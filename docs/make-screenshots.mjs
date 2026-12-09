#!/usr/bin/env node
/**
 * Renders the README screenshots from made-up demo data.
 *
 *   node docs/make-screenshots.mjs
 *
 * Serves public/ with a demo status.json and generated SVG backgrounds,
 * drives a headless Chromium over the DevTools protocol and writes PNGs to
 * docs/screenshots/. Needs Chromium or Chrome (set CHROME=/path if needed).
 */
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");
const OUT = join(ROOT, "docs", "screenshots");

/* -------------------------------------------- */
/*  Demo images: simple generated landscapes    */
/* -------------------------------------------- */

function random(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

function ridge(rand, base, amplitude, steps = 24) {
  const points = [];
  for ( let i = 0; i <= steps; i++ ) {
    const x = (i / steps) * 1600;
    const y = base - Math.abs(Math.sin(i * 0.7 + rand() * 2)) * amplitude - rand() * amplitude * 0.4;
    points.push(`${x.toFixed(0)},${y.toFixed(0)}`);
  }
  return `0,900 ${points.join(" ")} 1600,900`;
}

function scene({ seed, sky, layers, light, stars = 0, glow }) {
  const rand = random(seed);
  const starDots = Array.from({ length: stars }, () =>
    `<circle cx="${(rand() * 1600).toFixed(0)}" cy="${(rand() * 450).toFixed(0)}" r="${(rand() * 1.6 + 0.4).toFixed(1)}" fill="#fff" opacity="${(rand() * 0.6 + 0.3).toFixed(2)}"/>`
  ).join("");
  const hills = layers.map((color, i) =>
    `<polygon points="${ridge(rand, 520 + i * 110, 220 - i * 40)}" fill="${color}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="${glow}" stop-opacity="0.55"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>
</defs>
<rect width="1600" height="900" fill="url(#sky)"/>${starDots}
<circle cx="${light.x}" cy="${light.y}" r="320" fill="url(#glow)"/>
<circle cx="${light.x}" cy="${light.y}" r="${light.r}" fill="${light.color}"/>
${hills}
</svg>`;
}

const IMAGES = {
  "lantern.svg": scene({ seed: 7, sky: ["#0b1630", "#2a3f6b"], stars: 140, glow: "#9fc3ff",
    light: { x: 1180, y: 210, r: 70, color: "#e8eefc" }, layers: ["#1c2a4a", "#141f38", "#0c1426"] }),
  "crown.svg": scene({ seed: 21, sky: ["#3b1020", "#e0743a"], glow: "#ffb46b",
    light: { x: 420, y: 470, r: 110, color: "#ffd59a" }, layers: ["#6b2a2a", "#4a1c22", "#2a1018"] }),
  "neon.svg": scene({ seed: 42, sky: ["#12052b", "#5a1d7a"], stars: 60, glow: "#ff4fd8",
    light: { x: 800, y: 380, r: 90, color: "#ff8be8" }, layers: ["#2d0f4d", "#1d0936", "#0f041f"] }),
  "hollow.svg": scene({ seed: 99, sky: ["#a9c4cf", "#e8eef0"], glow: "#ffffff",
    light: { x: 1250, y: 260, r: 60, color: "#fbfdff" }, layers: ["#7d98a5", "#58737f", "#2f4651"] })
};

/* -------------------------------------------- */
/*  Demo status.json                            */
/* -------------------------------------------- */

function at(daysFromNow, hour, minute = 0) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

const DESCRIPTION_HTML = `<p>A fishing town on a fog-bound coast. Every night the old lighthouse
lantern burns <strong>green</strong> — and every night another boat does not return.</p>
<p>The town council has posted a reward. The <em>harbour master</em> knows more than he says.</p>
<ul><li>Level 3–5 characters</li><li>Investigation, sea travel, a little horror</li></ul>
<p>House rules and session notes: <a href="https://example.com/wiki">our wiki</a>.</p>`;

function demoStatus(theme) {
  return {
    generatedAt: new Date().toISOString(),
    site: {
      title: "Game Night", theme, language: "en", updatedFormat: "time", timeFormat: "auto",
      dateFormat: "auto", logo: "default", showTitle: true, favicon: "auto", linkTarget: "_self",
      live: { requireGm: true, minPlayers: 1 }, customCss: null, texts: {}, adminState: "dim", refresh: 30
    },
    instances: [
      {
        url: "https://vtt1.example.com/", label: "vtt1", state: "online", foundry: "13.351",
        world: {
          id: "drowned-lantern", title: "The Drowned Lantern", image: "demo/lantern.svg",
          nextSession: at(0, 19, 30),
          description: "A fishing town on a fog-bound coast. Every night the old lighthouse lantern burns green — and every night another boat does not return.\nThe town council has posted a reward. The harbour master knows more than he says.\nLevel 3–5 characters\nInvestigation, sea travel, a little horror\nHouse rules and session notes: our wiki.",
          descriptionHtml: DESCRIPTION_HTML
        },
        system: { id: "dnd5e", version: "5.2.5" },
        players: { count: 3, gm: true }
      },
      {
        url: "https://vtt2.example.com/", label: "vtt2", state: "online", foundry: "14.368",
        world: { id: "iron-crown", title: "Ashes of the Iron Crown", image: "demo/crown.svg", nextSession: at(2, 18) },
        system: { id: "pf2e", version: "7.6.1" },
        players: { count: 1, gm: false }
      },
      {
        url: "https://vtt3.example.com/", label: "vtt3", state: "online", foundry: "13.351",
        world: { id: "neon-requiem", title: "Neon Requiem", image: "demo/neon.svg", nextSession: at(7, 20) },
        system: { id: "cyberpunk-red-core", version: "0.92.0" },
        players: { count: 0, gm: false }
      },
      {
        url: "https://vtt4.example.com/", label: "vtt4", state: "online", foundry: "14.368",
        world: { id: "long", title: "The Unreasonably Long Campaign Title of the Second Age, Part Two", image: null, nextSession: null },
        system: { id: "swade", version: "5.1.0" },
        players: { count: 0, gm: true }
      },
      {
        url: "https://vtt5.example.com/", label: "vtt5", state: "admin", foundry: "13.351",
        lastKnown: { title: "Winter's Hollow", system: "wfrp4e", seen: at(-1, 23) }
      },
      {
        url: "https://vtt6.example.com/", label: "vtt6", state: "offline", foundry: null,
        lastKnown: { title: "The Gilded Cage", system: "blades-in-the-dark", seen: at(-3, 22) }
      }
    ]
  };
}

/* -------------------------------------------- */
/*  Static server                               */
/* -------------------------------------------- */

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".woff2": "font/woff2" };

function startServer(current) {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    if ( path === "/status.json" ) {
      res.setHeader("Content-Type", TYPES[".json"]);
      return res.end(JSON.stringify(current.status));
    }
    if ( path.startsWith("/demo/") && IMAGES[path.slice(6)] ) {
      res.setHeader("Content-Type", TYPES[".svg"]);
      return res.end(IMAGES[path.slice(6)]);
    }
    const file = resolve(PUBLIC, `.${path === "/" ? "/index.html" : path}`);
    if ( !file.startsWith(PUBLIC) ) { res.statusCode = 403; return res.end(); }
    try {
      const data = await readFile(file);
      res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream");
      res.end(data);
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

/* -------------------------------------------- */
/*  Minimal DevTools protocol client            */
/* -------------------------------------------- */

async function launchChrome() {
  const binary = process.env.CHROME ?? ["chromium", "google-chrome-stable", "google-chrome", "chrome"]
    .find(name => { try { execFileSync("which", [name], { stdio: "ignore" }); return true; } catch { return false; } });
  if ( !binary ) throw new Error("Chromium/Chrome not found, set CHROME=/path/to/chrome");
  const profile = await mkdtemp(join(tmpdir(), "signpost-chrome-"));
  const proc = spawn(binary, ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--lang=en-US", "--accept-lang=en-US", "--no-first-run", "--disable-extensions",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((ok, fail) => {
    let log = "";
    proc.stderr.on("data", chunk => {
      log += chunk;
      const match = log.match(/DevTools listening on (ws:\/\/\S+)/);
      if ( match ) ok(match[1]);
    });
    proc.on("exit", () => fail(new Error(`Chrome exited:\n${log}`)));
  });

  const ws = new WebSocket(wsUrl);
  await new Promise(ok => ws.addEventListener("open", ok, { once: true }));
  let nextId = 0;
  const pending = new Map();
  ws.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    const entry = pending.get(msg.id);
    if ( !entry ) return;
    pending.delete(msg.id);
    msg.error ? entry.fail(new Error(msg.error.message)) : entry.ok(msg.result);
  });
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
    const id = ++nextId;
    pending.set(id, { ok, fail });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const close = async () => {
    ws.close();
    proc.kill();
    await new Promise(ok => proc.once("exit", ok));
    await rm(profile, { recursive: true, force: true });
  };
  return { page, close };
}

async function evaluate(page, expression) {
  const { result, exceptionDetails } = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if ( exceptionDetails ) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

const READY = `new Promise(resolve => {
  const check = async () => {
    const images = [...document.images];
    if ( document.documentElement.classList.contains("is-loading") || !images.every(i => i.complete) ) {
      return setTimeout(check, 50);
    }
    await document.fonts.ready;
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
  };
  check();
})`;

async function shoot(page, url, file, { width, height = 900, scale = 1, action, fullPage = true }) {
  await page("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: width < 600 });
  await page("Page.navigate", { url });
  await new Promise(ok => setTimeout(ok, 300));
  await evaluate(page, READY);
  if ( action ) {
    await evaluate(page, action);
    await new Promise(ok => setTimeout(ok, 300));
  }
  let clip;
  if ( fullPage ) {
    const full = await evaluate(page, "document.documentElement.scrollHeight");
    clip = { x: 0, y: 0, width, height: Math.max(height, full), scale: 1 };
  }
  const { data } = await page("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage, clip });
  await writeFile(join(OUT, file), Buffer.from(data, "base64"));
  console.log(`wrote docs/screenshots/${file}`);
}

/* -------------------------------------------- */

const current = { status: null };
const server = await startServer(current);
const base = `http://127.0.0.1:${server.address().port}/`;
const { page, close } = await launchChrome();
await page("Page.enable");
await page("Runtime.enable");
await mkdir(OUT, { recursive: true });

try {
  for ( const theme of ["night", "tavern", "status"] ) {
    current.status = demoStatus(theme);
    await shoot(page, base, `${theme}.png`, { width: 1280 });
  }
  current.status = demoStatus("night");
  await shoot(page, base, "details.png", { width: 1280, fullPage: false,
    action: `document.querySelector(".card--featured .card__more:not([hidden])")?.click()
      ?? document.querySelector(".card--featured .card__link").focus()` });
  current.status = demoStatus("tavern");
  await shoot(page, base, "mobile.png", { width: 390, height: 844, scale: 2, fullPage: false });
} finally {
  await close();
  server.close();
}
