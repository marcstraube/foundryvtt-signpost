import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { formatPattern, oneLine, prepare, systemName, upcomingSession } from "../public/core.js";

// Local time on purpose: patterns and "today" follow the visitor's clock.
const date = new Date(2026, 11, 4, 9, 5, 7); // Fri, 4 Dec 2026, 09:05:07

describe("formatPattern", () => {
  it("formats numeric tokens", () => {
    assert.equal(formatPattern(date, "YYYY-MM-DD HH:mm:ss"), "2026-12-04 09:05:07");
    assert.equal(formatPattern(date, "YY/M/D H:m:s"), "26/12/4 9:5:7");
  });

  it("formats 12-hour clocks, including noon and midnight", () => {
    assert.equal(formatPattern(date, "h:mm A"), "9:05 AM");
    assert.equal(formatPattern(new Date(2026, 0, 1, 0, 30), "hh:mm a"), "12:30 am");
    assert.equal(formatPattern(new Date(2026, 0, 1, 12, 0), "h A"), "12 PM");
    assert.equal(formatPattern(new Date(2026, 0, 1, 19, 30), "h:mm a"), "7:30 pm");
  });

  it("localises month and weekday names", () => {
    assert.equal(formatPattern(date, "dddd, D MMMM", "en"), "Friday, 4 December");
    // Abbreviations differ between ICU versions ("Fr" / "Fr."), so only check the stem.
    assert.match(formatPattern(date, "ddd, DD. MMM", "de"), /^Fr\.?, 04\. Dez\.?$/);
    assert.equal(formatPattern(date, "dddd", "de"), "Freitag");
  });

  it("keeps [bracketed] text literally", () => {
    assert.equal(formatPattern(date, "H.mm [Uhr]"), "9.05 Uhr");
    assert.equal(formatPattern(date, "[Day] D [at] HH:mm"), "Day 4 at 09:05");
  });
});

describe("oneLine", () => {
  it("joins sentences with spaces and list items with dots", () => {
    assert.equal(oneLine("A town.\nThe council knows.\nLevel 3\nHorror\nNotes: wiki."),
      "A town. The council knows. Level 3 · Horror · Notes: wiki.");
    assert.equal(oneLine(" \n\nOnly\n"), "Only");
    assert.equal(oneLine(undefined), "");
  });
});

describe("systemName", () => {
  it("uses friendly names and appends the version", () => {
    assert.equal(systemName({ id: "CoC7", version: "7.21" }), "Call of Cthulhu 7e 7.21");
    assert.equal(systemName({ id: "my-homebrew" }), "my-homebrew");
    assert.equal(systemName(null), null);
  });
});

describe("upcomingSession", () => {
  const at = iso => ({ world: { nextSession: iso } });
  const now = new Date("2026-12-04T20:00:00Z");

  it("returns future sessions", () => {
    assert.ok(upcomingSession(at("2026-12-05T18:00:00Z"), now));
  });

  it("keeps a running session for six hours", () => {
    assert.ok(upcomingSession(at("2026-12-04T15:00:00Z"), now));
    assert.equal(upcomingSession(at("2026-12-04T13:00:00Z"), now), null);
  });

  it("ignores missing or invalid dates", () => {
    assert.equal(upcomingSession({}, now), null);
    assert.equal(upcomingSession(at("soon"), now), null);
  });
});

describe("prepare", () => {
  const now = new Date(2026, 11, 4, 18, 0);
  const today = new Date(2026, 11, 4, 20, 0).toISOString();
  const nextWeek = new Date(2026, 11, 11, 20, 0).toISOString();

  const inst = (label, { state = "online", count = 0, gm = false, session = null } = {}) => ({
    label, state, players: { count, gm }, world: session ? { nextSession: session } : {}
  });
  const featured = list => list.filter(i => i.featured).map(i => `${i.label}:${i.featured}`);

  it("highlights a session today over a busy table", () => {
    const list = prepare([inst("busy", { count: 4, gm: true }), inst("tonight", { session: today })], {}, now);
    assert.deepEqual(featured(list), ["tonight:session"]);
    assert.deepEqual(list.map(i => i.label), ["tonight", "busy"]);
  });

  it("does not highlight an offline instance with a session today", () => {
    const list = prepare([inst("down", { state: "offline", session: today })], {}, now);
    assert.deepEqual(featured(list), []);
  });

  it("highlights GM plus players as now playing", () => {
    const list = prepare([inst("a", { count: 1, gm: true }), inst("b", { count: 3, gm: true })], {}, now);
    assert.deepEqual(featured(list), ["b:players"]);
  });

  it("a GM alone or players without GM are not now playing", () => {
    const list = prepare([inst("prep", { gm: true }), inst("sheets", { count: 2 })], {}, now);
    assert.deepEqual(featured(list), []);
  });

  it("respects live.requireGm and live.minPlayers", () => {
    const instances = [inst("sheets", { count: 2 }), inst("duo", { count: 1, gm: true })];
    assert.deepEqual(featured(prepare(instances, { live: { requireGm: false } }, now)), ["sheets:players"]);
    assert.deepEqual(featured(prepare(instances, { live: { minPlayers: 2 } }, now)), []);
    assert.deepEqual(featured(prepare(instances, { live: { minPlayers: 0 } }, now)), ["duo:players"],
      "at least one player is always required");
  });

  it("hides admin instances only with adminState hide", () => {
    const instances = [inst("setup", { state: "admin" }), inst("game")];
    assert.equal(prepare(instances, { adminState: "hide" }, now).length, 1);
    assert.equal(prepare(instances, { adminState: "dim" }, now).length, 2);
  });

  it("sorts by highlight, session, players, state and label", () => {
    const list = prepare([
      inst("zeta", { state: "offline" }),
      inst("beta"),
      inst("admin", { state: "admin" }),
      inst("alpha"),
      inst("crowd", { count: 2 }),
      inst("later", { session: nextWeek })
    ], {}, now);
    assert.deepEqual(list.map(i => i.label), ["later", "crowd", "alpha", "beta", "admin", "zeta"]);
  });

  it("does not modify the input", () => {
    const input = [inst("a", { count: 1, gm: true })];
    prepare(input, {}, now);
    assert.equal(input[0].featured, undefined);
  });
});
