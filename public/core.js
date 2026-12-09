/**
 * foundryvtt-signpost frontend: pure helpers without DOM access.
 * Kept separate from app.js so they can be tested with node:test.
 */

/** A session counts as "today" until this long after its start. */
export const SESSION_GRACE_MS = 6 * 60 * 60 * 1000;

/** Friendly names for common system ids. Unknown ids are shown as-is. */
export const SYSTEM_NAMES = {
  dnd5e: "D&D 5e",
  pf2e: "Pathfinder 2e",
  pf1: "Pathfinder 1e",
  sfrpg: "Starfinder",
  CoC7: "Call of Cthulhu 7e",
  swade: "Savage Worlds",
  wfrp4e: "WFRP 4e",
  dsa5: "DSA 5",
  "cyberpunk-red-core": "Cyberpunk RED",
  alienrpg: "Alien RPG",
  "blades-in-the-dark": "Blades in the Dark",
  shadowrun6: "Shadowrun 6"
};

export function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Format a date with a Day.js-style pattern, e.g. "HH:mm" or "ddd, DD.MM.".
 * Tokens: YYYY YY MMMM MMM MM M DD D dddd ddd HH H hh h mm m ss s A a.
 * Text in [brackets] is kept literally. Names are localised.
 */
const PATTERN = /\[([^\]]*)]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a/g;

export function formatPattern(date, pattern, lang = "en") {
  const pad = n => String(n).padStart(2, "0");
  const name = options => new Intl.DateTimeFormat(lang, options).format(date);
  const hour12 = date.getHours() % 12 || 12;
  const tokens = {
    YYYY: () => String(date.getFullYear()),
    YY: () => String(date.getFullYear()).slice(-2),
    MMMM: () => name({ month: "long" }),
    MMM: () => name({ month: "short" }),
    MM: () => pad(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    DD: () => pad(date.getDate()),
    D: () => String(date.getDate()),
    dddd: () => name({ weekday: "long" }),
    ddd: () => name({ weekday: "short" }),
    HH: () => pad(date.getHours()),
    H: () => String(date.getHours()),
    hh: () => pad(hour12),
    h: () => String(hour12),
    mm: () => pad(date.getMinutes()),
    m: () => String(date.getMinutes()),
    ss: () => pad(date.getSeconds()),
    s: () => String(date.getSeconds()),
    A: () => (date.getHours() < 12 ? "AM" : "PM"),
    a: () => (date.getHours() < 12 ? "am" : "pm")
  };
  return pattern.replace(PATTERN, (match, literal) => literal ?? tokens[match]());
}

/**
 * Joins the lines of a description for the short card text. Lines without
 * closing punctuation (list items, headings) are separated by " · ".
 */
export function oneLine(text) {
  return String(text ?? "").split(/\n+/).map(line => line.trim()).filter(Boolean)
    .reduce((out, line) => (out ? `${out}${/[.!?:;…]$/.test(out) ? " " : " · "}${line}` : line), "");
}

export function systemName(system) {
  if ( !system?.id ) return null;
  const name = SYSTEM_NAMES[system.id] ?? system.id;
  return system.version ? `${name} ${system.version}` : name;
}

/** The upcoming (or currently running) session of an instance, if any. */
export function upcomingSession(instance, now) {
  const iso = instance.world?.nextSession;
  if ( !iso ) return null;
  const date = new Date(iso);
  if ( Number.isNaN(date.getTime()) ) return null;
  return date.getTime() + SESSION_GRACE_MS >= now.getTime() ? date : null;
}

/**
 * Filter, highlight and sort the instances for display.
 * @param {object[]} instances  status.json instances
 * @param {object} site         status.json site block (adminState, live)
 * @param {Date} now
 */
export function prepare(instances, site = {}, now = new Date()) {
  const visible = instances
    .filter(i => !(i.state === "admin" && site.adminState === "hide"))
    .map(i => ({ ...i, session: upcomingSession(i, now), players: i.players ?? { count: 0, gm: false } }));

  // Featured: everything with a session today. Otherwise the busiest table(s).
  let featured = visible.filter(i => i.state !== "offline" && i.session && sameDay(i.session, now));
  let reason = "session";
  if ( !featured.length ) {
    // "Now playing": by default the GM plus at least one player must be online,
    // so a GM preparing alone or a player editing a sheet does not count.
    const live = { requireGm: true, minPlayers: 1, ...site.live };
    const isLive = i => i.state === "online" && i.players.count >= Math.max(1, live.minPlayers)
      && (!live.requireGm || i.players.gm);
    const candidates = visible.filter(isLive);
    const max = Math.max(0, ...candidates.map(i => i.players.count));
    featured = candidates.filter(i => i.players.count === max);
    reason = "players";
  }
  for ( const i of featured ) i.featured = reason;

  const stateRank = { online: 0, admin: 1, offline: 2 };
  return visible.sort((a, b) =>
    (!!b.featured - !!a.featured)
    || ((a.session?.getTime() ?? Infinity) - (b.session?.getTime() ?? Infinity))
    || (b.players.count - a.players.count)
    || (stateRank[a.state] - stateRank[b.state])
    || a.label.localeCompare(b.label));
}
