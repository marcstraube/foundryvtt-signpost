import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  loadConfig, Collector, buildOnlineEntry, stripEnrichers, htmlToText, truncate, toIsoDate, resolveImage
} from "../collector/collector.mjs";
import { startFakeFoundry } from "./fake-foundry.mjs";

const SHOW_NONE = { playerNames: false, description: false, descriptionLength: 2000 };
const SHOW_ALL = { playerNames: true, description: true, descriptionLength: 2000 };

const status = (overrides = {}) => ({
  active: true, version: "13.351", world: "miskatonic", system: "CoC7", systemVersion: "7.21",
  users: 0, uptime: 123, ...overrides
});

const joinData = (overrides = {}) => ({
  world: {
    title: "Das Miskatonic-Archiv",
    background: "worlds/miskatonic/bg.webp",
    description: "<p>Ein <strong>Archiv</strong> voller @UUID[JournalEntry.abc]{Geheimnisse}.@Check[skill]</p>",
    nextSession: "2026-12-29T18:30:00.000Z"
  },
  users: [
    { _id: "gm", name: "Keeper", role: 4 },
    { _id: "asst", name: "Co-Keeper", role: 3 },
    { _id: "p1", name: "Alice", role: 1 },
    { _id: "p2", name: "Bob", role: 2 },
    { _id: "p3", name: "Carol", role: 1 }
  ],
  activeUsers: ["gm", "p1", "p2"],
  ...overrides
});

const instance = { url: "https://vtt2.example.com/", label: "vtt2" };

/* -------------------------------------------- */

describe("loadConfig", () => {
  let dir;
  before(async () => { dir = await mkdtemp(join(tmpdir(), "signpost-config-")); });
  after(() => rm(dir, { recursive: true, force: true }));

  const load = async config => {
    const path = join(dir, `config-${Math.random().toString(36).slice(2)}.json`);
    await writeFile(path, JSON.stringify(config));
    return loadConfig(path);
  };

  it("applies defaults and keeps unspecified site options", async () => {
    const config = await load({ site: { title: "Mine" }, instances: ["https://vtt1.example.com"] });
    assert.equal(config.interval, 30);
    assert.equal(config.adminState, "dim");
    assert.equal(config.site.title, "Mine");
    assert.equal(config.site.theme, "night");
    assert.deepEqual(config.site.live, { requireGm: true, minPlayers: 1 });
    assert.equal(config.show.description, false);
    assert.equal(config.show.playerNames, false);
  });

  it("normalises instance URLs and derives labels", async () => {
    const config = await load({
      instances: ["https://vtt1.example.com", { url: "https://example.com/foundry", label: "Thursday" }]
    });
    assert.deepEqual(config.instances.map(i => [i.url, i.label]), [
      ["https://vtt1.example.com/", "vtt1"],
      ["https://example.com/foundry/", "Thursday"]
    ]);
  });

  it("resolves output and stateFile relative to the config file", async () => {
    const config = await load({ output: "out/status.json", stateFile: "state.json", instances: ["https://a.example.com"] });
    assert.equal(config.output, join(dir, "out/status.json"));
    assert.equal(config.stateFile, join(dir, "state.json"));
  });

  it("rejects an invalid adminState", async () => {
    await assert.rejects(load({ adminState: "nope", instances: ["https://a.example.com"] }), /adminState/);
  });

  it("rejects missing or empty instances", async () => {
    await assert.rejects(load({}), /instances/);
    await assert.rejects(load({ instances: [] }), /instances/);
  });

  it("rejects invalid instance URLs", async () => {
    await assert.rejects(load({ instances: ["not a url"] }));
  });
});

/* -------------------------------------------- */

describe("text helpers", () => {
  it("stripEnrichers keeps labels and removes bare enrichers", () => {
    assert.equal(stripEnrichers("See @UUID[Actor.x]{the villain} @Check[dex] now"), "See the villain  now");
    assert.equal(stripEnrichers(null), "");
  });

  it("htmlToText converts block ends to line breaks and decodes entities", () => {
    assert.equal(htmlToText("<p>One &amp; two</p><p>Three&nbsp;&lt;3</p>"), "One & two\nThree <3");
    assert.equal(htmlToText("Line<br>break"), "Line\nbreak");
    assert.equal(htmlToText("&amp;lt;"), "&lt;", "decodes only once");
  });

  it("truncate cuts at a word boundary", () => {
    assert.equal(truncate("short", 10), "short");
    assert.equal(truncate("the quick brown fox", 12), "the quick…");
  });

  it("toIsoDate accepts timestamps and strings, rejects garbage", () => {
    assert.equal(toIsoDate(0), null);
    assert.equal(toIsoDate("2026-12-29T18:30:00Z"), "2026-12-29T18:30:00.000Z");
    assert.equal(toIsoDate(Date.UTC(2026, 11, 29)), "2026-12-29T00:00:00.000Z");
    assert.equal(toIsoDate("soon"), null);
  });

  it("resolveImage prefers the configured image and resolves relative backgrounds", () => {
    assert.equal(resolveImage({ ...instance, image: "custom/x.webp" }, "bg.webp"), "custom/x.webp");
    assert.equal(resolveImage(instance, "worlds/a/bg.webp"), "https://vtt2.example.com/worlds/a/bg.webp");
    assert.equal(resolveImage(instance, null), null);
  });
});

/* -------------------------------------------- */

describe("buildOnlineEntry", () => {
  it("counts only players, reports the GM separately", () => {
    const entry = buildOnlineEntry(instance, status({ users: 3 }), joinData(), SHOW_NONE);
    assert.deepEqual(entry.players, { count: 2, gm: true });
  });

  it("treats an assistant GM as GM", () => {
    const entry = buildOnlineEntry(instance, status(), joinData({ activeUsers: ["asst"] }), SHOW_NONE);
    assert.deepEqual(entry.players, { count: 0, gm: true });
  });

  it("a player alone is not a GM", () => {
    const entry = buildOnlineEntry(instance, status(), joinData({ activeUsers: ["p1"] }), SHOW_NONE);
    assert.deepEqual(entry.players, { count: 1, gm: false });
  });

  it("falls back to /api/status when join data is missing", () => {
    const entry = buildOnlineEntry(instance, status({ users: 4 }), null, SHOW_NONE);
    assert.deepEqual(entry.players, { count: 4, gm: false });
    assert.equal(entry.world.title, "miskatonic");
    assert.equal(entry.world.image, null);
  });

  it("maps world, system and version", () => {
    const entry = buildOnlineEntry(instance, status(), joinData(), SHOW_NONE);
    assert.equal(entry.state, "online");
    assert.equal(entry.foundry, "13.351");
    assert.deepEqual(entry.system, { id: "CoC7", version: "7.21" });
    assert.equal(entry.world.title, "Das Miskatonic-Archiv");
    assert.equal(entry.world.image, "https://vtt2.example.com/worlds/miskatonic/bg.webp");
    assert.equal(entry.world.nextSession, "2026-12-29T18:30:00.000Z");
  });

  it("publishes neither description nor names by default", () => {
    const entry = buildOnlineEntry(instance, status(), joinData(), SHOW_NONE);
    assert.equal(entry.world.description, undefined);
    assert.equal(entry.world.descriptionHtml, undefined);
    assert.equal(entry.players.names, undefined);
  });

  it("publishes description and player names when enabled", () => {
    const entry = buildOnlineEntry(instance, status(), joinData(), SHOW_ALL);
    assert.equal(entry.world.description, "Ein Archiv voller Geheimnisse.");
    assert.equal(entry.world.descriptionHtml, "<p>Ein <strong>Archiv</strong> voller Geheimnisse.</p>");
    assert.deepEqual(entry.players.names, ["Alice", "Bob"]);
  });

  it("drops oversized description HTML but keeps the text", () => {
    const description = `<p>${"word ".repeat(5000)}</p>`;
    const entry = buildOnlineEntry(instance, status(), joinData({ world: { description } }),
      { ...SHOW_ALL, descriptionLength: 50 });
    assert.ok(entry.world.description.length <= 51);
    assert.equal(entry.world.descriptionHtml, undefined);
  });
});

/* -------------------------------------------- */

for ( const [version, sessionFrom] of [["v13", "query"], ["v14", "cookie"]] ) {
  describe(`Collector against a fake Foundry ${version}`, () => {
    let foundry;
    let dir;

    before(async () => {
      foundry = await startFakeFoundry({ status: status(), joinData: joinData(), sessionFrom });
      dir = await mkdtemp(join(tmpdir(), "signpost-collector-"));
    });
    after(async () => {
      await foundry.close();
      await rm(dir, { recursive: true, force: true });
    });

    const makeCollector = async (extra = {}) => {
      const path = join(dir, "config.json");
      await writeFile(path, JSON.stringify({
        output: "status.json", stateFile: "state.json", timeout: 2,
        instances: [{ url: foundry.url, label: "fake", texts: { en: { join: "Enter" } } }],
        ...extra
      }));
      const collector = new Collector(await loadConfig(path));
      await collector.loadState();
      return collector;
    };

    it("reads the join data over socket.io and writes status.json", async () => {
      const collector = await makeCollector();
      const out = await collector.collect();
      const [entry] = out.instances;
      assert.equal(entry.state, "online");
      assert.equal(entry.world.title, "Das Miskatonic-Archiv");
      assert.deepEqual(entry.players, { count: 2, gm: true });
      assert.deepEqual(entry.texts, { en: { join: "Enter" } });
      assert.ok(foundry.stats.pongs >= 1, "answers Engine.IO pings");
      assert.equal(foundry.stats.polls, 0, "uses WebSocket, not long-polling");

      const written = JSON.parse(await readFile(join(dir, "status.json"), "utf8"));
      assert.equal(written.site.refresh, 30);
      assert.equal(written.site.adminState, "dim");
      assert.equal(written.instances[0].label, "fake");
    });

    it("reuses the Foundry session between polls", async () => {
      const collector = await makeCollector();
      const joins = foundry.stats.joins;
      await collector.collect();
      await collector.collect();
      assert.equal(foundry.stats.joins, joins + 1);
    });

    it("obtains a new session after a Foundry restart", async () => {
      const collector = await makeCollector();
      await collector.collect();
      foundry.forgetSessions();
      const joins = foundry.stats.joins;
      const out = await collector.collect();
      assert.equal(out.instances[0].world.title, "Das Miskatonic-Archiv");
      assert.equal(foundry.stats.joins, joins + 1);
    });

    it("reports admin mode without loading join data", async () => {
      foundry.status = { active: false, version: "13.351", world: null };
      try {
        const collector = await makeCollector();
        const calls = foundry.stats.getJoinData;
        const out = await collector.collect();
        assert.equal(out.instances[0].state, "admin");
        assert.equal(out.instances[0].lastKnown.title, "Das Miskatonic-Archiv", "remembered from state file");
        assert.equal(foundry.stats.getJoinData, calls);
      } finally {
        foundry.status = status();
      }
    });
  });
}

describe("Collector edge cases", () => {
  let dir;
  before(async () => { dir = await mkdtemp(join(tmpdir(), "signpost-edge-")); });
  after(() => rm(dir, { recursive: true, force: true }));

  it("marks unreachable instances offline and keeps the last known world", async () => {
    const path = join(dir, "config.json");
    await writeFile(join(dir, "state.json"), JSON.stringify({
      "http://127.0.0.1:9/": { title: "Old World", system: "dnd5e", seen: "2026-11-30T20:00:00.000Z" }
    }));
    await writeFile(path, JSON.stringify({
      output: "status.json", stateFile: "state.json", timeout: 1,
      instances: ["http://127.0.0.1:9", { url: "http://127.0.0.1:10", hidden: true }]
    }));
    const collector = new Collector(await loadConfig(path));
    await collector.loadState();
    const out = await collector.collect();
    assert.equal(out.instances.length, 1, "hidden instances are skipped");
    assert.equal(out.instances[0].state, "offline");
    assert.equal(out.instances[0].lastKnown.title, "Old World");
  });

  it("falls back to /api/status when the socket fails", async () => {
    const foundry = await startFakeFoundry({ status: status({ users: 2 }), joinData: joinData() });
    foundry.socketBroken = true;
    const path = join(dir, "config-fallback.json");
    await writeFile(path, JSON.stringify({ output: "status-fallback.json", timeout: 1, instances: [foundry.url] }));
    try {
      const out = await new Collector(await loadConfig(path)).collect();
      assert.equal(out.instances[0].state, "online");
      assert.deepEqual(out.instances[0].players, { count: 2, gm: false });
      assert.equal(out.instances[0].world.title, "miskatonic");
    } finally {
      await foundry.close();
    }
  });
});
