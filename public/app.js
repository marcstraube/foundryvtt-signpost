/**
 * foundryvtt-signpost frontend
 * Reads status.json (written by the collector) and renders one card per instance.
 * All data is inserted with textContent / DOM APIs, never as HTML.
 */
import { formatPattern, oneLine, prepare, sameDay, systemName } from "./core.js";

(() => {
  /** Languages with a file in i18n/. Add a file and list its code here. */
  const LANGUAGES = ["en", "de"];
  const THEMES = ["night", "tavern", "status"];
  const STATUS_URL = "status.json";
  const PROJECT_URL = "https://github.com/marcstraube/foundryvtt-signpost";
  const MIN_REFRESH_S = 10;

  const $ = id => document.getElementById(id);
  const state = { strings: {}, fallback: {}, lang: "en", data: null, error: false, themeLoaded: null };

  /* ------------------------------------------ */
  /*  i18n                                      */
  /* ------------------------------------------ */

  function pickLanguage(configured) {
    for ( const tag of navigator.languages ?? [navigator.language] ) {
      const base = String(tag).toLowerCase().split("-")[0];
      if ( LANGUAGES.includes(base) ) return base;
    }
    return LANGUAGES.includes(configured) ? configured : "en";
  }

  async function loadStrings(lang) {
    const load = async code => (await fetch(`i18n/${code}.json`)).json();
    state.fallback = await load("en");
    state.strings = lang === "en" ? state.fallback : await load(lang).catch(() => state.fallback);
    state.lang = lang;
    document.documentElement.lang = lang;
  }

  /**
   * Text overrides from config: { "<lang>": { key: text }, "*": { key: text } }.
   * Per-instance texts (while that card renders) win over site.texts.
   */
  function override(key) {
    for ( const texts of [state.cardTexts, state.data?.site?.texts] ) {
      if ( !texts || typeof texts !== "object" ) continue;
      const value = texts[state.lang]?.[key] ?? texts["*"]?.[key];
      if ( value !== undefined ) return value;
    }
    return undefined;
  }

  function t(key, vars = {}) {
    let value = override(key) ?? state.strings[key] ?? state.fallback[key] ?? key;
    if ( typeof value === "object" ) {
      const count = vars.count ?? 0;
      const rule = count === 0 && value.zero ? "zero" : new Intl.PluralRules(state.lang).select(count);
      value = value[rule] ?? value.other;
    }
    return value.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? "");
  }

  /* ------------------------------------------ */
  /*  Formatting                                */
  /* ------------------------------------------ */

  /** Format with the configured pattern, or with Intl when it is "auto"/unset. */
  function formatWith(date, pattern, intlOptions) {
    if ( pattern && pattern !== "auto" ) return formatPattern(date, pattern, state.lang);
    return new Intl.DateTimeFormat(state.lang, intlOptions).format(date);
  }

  const formatTime = date => formatWith(date, state.data?.site?.timeFormat, { hour: "numeric", minute: "2-digit" });
  const formatDay = date => formatWith(date, state.data?.site?.dateFormat, { weekday: "short", day: "numeric", month: "short" });

  /** Line breaks only after the separator, never inside the date. */
  const keepTogether = text => text.replace(/ /g, "\u00a0");

  function formatSession(date, now = new Date()) {
    const time = formatTime(date);
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    if ( sameDay(date, now) ) return `${t("today")}, ${time}`;
    if ( sameDay(date, tomorrow) ) return `${t("tomorrow")}, ${time}`;
    return `${keepTogether(formatDay(date))}\u00a0· ${time}`;
  }

  function formatAgo(date) {
    const seconds = Math.round((date.getTime() - Date.now()) / 1000);
    if ( Math.abs(seconds) < 10 ) return t("justNow");
    const rtf = new Intl.RelativeTimeFormat(state.lang, { numeric: "auto" });
    const abs = Math.abs(seconds);
    if ( abs < 60 ) return rtf.format(seconds, "second");
    if ( abs < 3600 ) return rtf.format(Math.round(seconds / 60), "minute");
    if ( abs < 86400 ) return rtf.format(Math.round(seconds / 3600), "hour");
    return rtf.format(Math.round(seconds / 86400), "day");
  }

  /** Absolute time of the last update; adds the date when it is not today. */
  function formatStamp(date, now = new Date()) {
    const time = formatTime(date);
    return sameDay(date, now) ? time : `${keepTogether(formatDay(date))}\u00a0· ${time}`;
  }

  /* ------------------------------------------ */
  /*  Rendering                                 */
  /* ------------------------------------------ */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if ( className ) node.className = className;
    if ( text !== undefined && text !== null ) node.textContent = text;
    return node;
  }

  /** Apply site.linkTarget ("_self" | "_blank") to a link to a Foundry instance. */
  function setLinkTarget(link) {
    if ( state.data?.site?.linkTarget !== "_blank" ) return;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }

  /* ------------------------------------------ */
  /*  Rich text (world description)             */
  /* ------------------------------------------ */

  /** Allowed tags -> tag to create. Anything else is unwrapped or dropped. */
  const RICH_TAGS = {
    P: "p", BR: "br", HR: "hr", STRONG: "strong", B: "strong", EM: "em", I: "em", U: "u",
    S: "s", DEL: "s", STRIKE: "s", CODE: "code", BLOCKQUOTE: "blockquote",
    UL: "ul", OL: "ol", LI: "li", A: "a",
    H1: "h3", H2: "h3", H3: "h4", H4: "h4", H5: "h5", H6: "h5"
  };
  /** Dropped together with their content. */
  const RICH_DROP = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "TEMPLATE", "SVG", "MATH",
    "NOSCRIPT", "FORM", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "IMG", "VIDEO", "AUDIO", "CANVAS", "HEAD", "TITLE"]);

  /**
   * Build safe DOM from untrusted HTML. The browser parses the string into an
   * inert document (no scripts run, nothing is loaded); we then copy only
   * allowlisted elements and plain text. No attributes are copied except a
   * validated href on links.
   */
  function richText(html, baseUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const copy = (source, target) => {
      for ( const node of source.childNodes ) {
        if ( node.nodeType === Node.TEXT_NODE ) {
          target.append(node.textContent);
          continue;
        }
        if ( node.nodeType !== Node.ELEMENT_NODE ) continue;
        const tag = node.tagName.toUpperCase();
        if ( RICH_DROP.has(tag) ) continue;
        const mapped = RICH_TAGS[tag];
        if ( !mapped ) {
          // Unknown wrapper (div, span, section, …): keep its content.
          copy(node, target);
          continue;
        }
        const out = document.createElement(mapped);
        if ( mapped === "a" ) {
          let href = null;
          try {
            const url = new URL(node.getAttribute("href") ?? "", baseUrl);
            if ( ["http:", "https:", "mailto:"].includes(url.protocol) ) href = url.href;
          } catch { /* invalid URL */ }
          if ( !href ) {
            copy(node, target);
            continue;
          }
          out.href = href;
          out.target = "_blank";
          out.rel = "noopener noreferrer nofollow";
        }
        copy(node, out);
        target.append(out);
      }
    };
    const container = el("div", "details__description details__description--rich");
    copy(doc.body, container);
    return container;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const ICONS = {
    signpost: ["M12 22V3", "M12 5h7l2.5 2.5L19 10h-7z", "M12 12H5l-2.5 2.5L5 17h7z"],
    arrow: ["M5 12h14", "M13 6l6 6-6 6"],
    lock: ["M7 11V7a5 5 0 0 1 10 0v4", "M5 11h14v10H5z"],
    moon: ["M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"],
    close: ["M6 6l12 12", "M18 6L6 18"]
  };

  function icon(name, className = "icon") {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", className);
    for ( const d of ICONS[name] ) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }

  function renderMedia(instance) {
    const media = el("div", "card__media");
    const placeholder = () => {
      const name = { offline: "moon", admin: "lock" }[instance.state] ?? "signpost";
      media.replaceChildren(icon(name, "card__placeholder"));
      media.classList.add("card__media--empty");
    };
    const src = instance.state === "online" ? instance.world?.image : null;
    if ( src ) {
      const img = el("img", "card__image");
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", placeholder, { once: true });
      img.src = src;
      media.append(img);
    } else placeholder();
    if ( instance.featured ) {
      media.append(el("span", "card__flag", t(instance.featured === "session" ? "flagSession" : "flagPlayers")));
    }
    return media;
  }

  function statusText(instance) {
    if ( instance.state !== "online" ) return t(instance.state);
    const parts = [t("online"), t("players", { count: instance.players.count })];
    if ( instance.players.gm ) parts.push(t("gm"));
    return parts.join(" · ");
  }

  /** Run fn with the per-instance text overrides active. */
  function withTexts(instance, fn) {
    state.cardTexts = instance.texts;
    try {
      return fn();
    } finally {
      state.cardTexts = null;
    }
  }

  function renderBadges(instance) {
    const badges = el("div", "card__badges");
    if ( instance.session ) badges.append(el("span", "badge badge--session", formatSession(instance.session)));
    const status = el("span", `badge badge--status badge--${instance.state}`);
    status.append(el("span", "status-dot"), el("span", null, statusText(instance)));
    badges.append(status);
    return badges;
  }

  function cardTitle(instance) {
    if ( instance.state === "online" ) return instance.world.title;
    return instance.state === "admin" ? t("worldClosed") : instance.label;
  }

  function metaText(instance, title) {
    const online = instance.state === "online";
    return [title === instance.label ? null : instance.label, online ? systemName(instance.system) : null,
      instance.foundry ? `Foundry ${instance.foundry}` : null].filter(Boolean).join(" · ");
  }

  function renderFacts(instance) {
    const facts = el("dl", "card__facts");
    const fact = (label, value) => {
      const box = el("div", "fact");
      box.append(el("dt", null, label), el("dd", null, value));
      facts.append(box);
    };
    fact(t("nextSession"), instance.session ? formatSession(instance.session) : t("noSession"));
    const count = instance.players.count;
    const gm = instance.players.gm;
    fact(t("atTheTable"), count ? `${t("players", { count })}${gm ? ` · ${t("gm")}` : ""}` : (gm ? t("gm") : t("nobodyYet")));
    return facts;
  }

  function ctaText(instance) {
    return t(instance.state === "online" ? "join" : "open", { label: instance.label });
  }

  function renderCard(instance) {
    return withTexts(instance, () => buildCard(instance));
  }

  /*
   * A card is an <article>. The title link is stretched over the whole card
   * (see .card__link::after), so the card stays one big click target while
   * the "read more" button can still sit on top of it.
   */
  function buildCard(instance) {
    const online = instance.state === "online";
    const card = el("article", `card card--${instance.state}`);
    if ( instance.featured ) card.classList.add("card--featured");
    card.dataset.players = String(instance.players.count);

    const body = el("div", "card__body");
    body.append(renderBadges(instance));

    const title = cardTitle(instance);
    const heading = el("h2", "card__title");
    const link = el("a", "card__link", title);
    link.href = instance.url;
    setLinkTarget(link);
    heading.append(link);
    body.append(heading);
    body.append(el("p", "card__meta", metaText(instance, title)));

    if ( !online && instance.lastKnown?.title ) {
      body.append(el("p", "card__last", t("lastKnown", { title: instance.lastKnown.title })));
    }
    if ( online ) body.append(renderFacts(instance));
    if ( online && instance.world.description ) {
      body.append(el("p", "card__description", oneLine(instance.world.description)));
    }

    // Shown by updateMoreButtons() only when title or description are clamped.
    const more = el("button", "card__more", t("more"));
    more.type = "button";
    more.hidden = true;
    more.setAttribute("aria-haspopup", "dialog");
    more.addEventListener("click", () => openDetails(instance));
    body.append(more);

    if ( online && instance.players.names?.length ) {
      body.append(el("p", "card__players", instance.players.names.join(", ")));
    }

    const cta = el("span", "card__cta", ctaText(instance));
    cta.setAttribute("aria-hidden", "true"); // the title link is the accessible link
    cta.append(icon("arrow"));

    card.append(renderMedia(instance), body, cta);
    return card;
  }

  /** Show "read more" only where the title or description is actually cut off. */
  function updateMoreButtons() {
    for ( const card of document.querySelectorAll(".card") ) {
      const clamped = [...card.querySelectorAll(".card__title, .card__description")]
        .some(node => node.scrollHeight > node.clientHeight + 1);
      const more = card.querySelector(".card__more");
      if ( more ) more.hidden = !clamped;
      const title = card.querySelector(".card__title");
      if ( title ) title.title = title.scrollHeight > title.clientHeight + 1 ? title.textContent : "";
    }
  }

  /* ------------------------------------------ */
  /*  Details dialog                            */
  /* ------------------------------------------ */

  function openDetails(instance) {
    const dialog = $("details");
    withTexts(instance, () => {
      const online = instance.state === "online";
      const title = cardTitle(instance);

      const close = el("button", "details__close");
      close.type = "button";
      close.setAttribute("aria-label", t("close"));
      close.append(icon("close"));
      close.addEventListener("click", () => dialog.close());

      const body = el("div", "details__body");
      body.append(renderBadges(instance));
      const heading = el("h2", "details__title", title);
      heading.id = "details-title";
      body.append(heading, el("p", "card__meta", metaText(instance, title)));
      if ( !online && instance.lastKnown?.title ) {
        body.append(el("p", "card__last", t("lastKnown", { title: instance.lastKnown.title })));
      }
      if ( online ) body.append(renderFacts(instance));
      if ( online && instance.world.descriptionHtml ) {
        body.append(richText(instance.world.descriptionHtml, instance.url));
      } else if ( online && instance.world.description ) {
        body.append(el("p", "details__description", instance.world.description));
      }
      if ( online && instance.players.names?.length ) {
        body.append(el("p", "card__players", instance.players.names.join(", ")));
      }
      const cta = el("a", "card__cta details__cta", ctaText(instance));
      cta.href = instance.url;
      setLinkTarget(cta);
      cta.append(icon("arrow"));
      body.append(cta);

      const media = renderMedia(instance);
      media.classList.add("details__media");
      dialog.replaceChildren(close, media, body);
      dialog.className = `details details--${instance.state}`;
    });
    dialog.setAttribute("aria-labelledby", "details-title");
    dialog.showModal();
  }

  function setupDialog() {
    const dialog = $("details");
    // Close when clicking the backdrop (the dialog element itself, outside its content).
    dialog.addEventListener("click", event => {
      if ( event.target === dialog ) dialog.close();
    });
  }

  function render() {
    const { data } = state;
    const cards = $("cards");
    const notice = $("notice");

    if ( !data ) {
      notice.textContent = t("loadError");
      notice.hidden = false;
      return;
    }

    const site = data.site ?? {};
    const refresh = Math.max(MIN_REFRESH_S, site.refresh ?? 30);
    const generated = new Date(data.generatedAt);
    const stale = Date.now() - generated.getTime() > refresh * 3 * 1000 + 30_000;

    document.title = site.title || "Foundry VTT";
    $("site-title").textContent = site.title || "Foundry VTT";
    const updated = $("updated");
    if ( site.updatedFormat === "relative" ) updated.textContent = t("updated", { time: formatAgo(generated) });
    else updated.textContent = t("updatedAt", { time: formatStamp(generated) });
    updated.title = generated.toLocaleString(state.lang);
    document.body.dataset.adminState = site.adminState ?? "dim";
    document.body.classList.toggle("is-stale", stale || state.error);

    if ( state.error ) {
      notice.textContent = t("loadError");
      notice.hidden = false;
    } else if ( stale ) {
      notice.textContent = t("stale", { time: formatAgo(generated) });
      notice.hidden = false;
    } else notice.hidden = true;

    // Only rebuild the cards when something visible changed (avoids image flicker).
    const now = new Date();
    const key = JSON.stringify([data.instances, site.adminState, now.toDateString(), now.getHours()]);
    if ( key === state.renderedKey ) return;
    state.renderedKey = key;

    const instances = prepare(data.instances ?? [], site, now);
    const nodes = [];
    instances.forEach((instance, index) => {
      const previous = instances[index - 1];
      if ( previous?.featured && !instance.featured ) nodes.push(el("h2", "cards__divider", t("otherTables")));
      nodes.push(renderCard(instance));
    });
    if ( !nodes.length ) nodes.push(el("p", "cards__empty", t("empty")));
    cards.replaceChildren(...nodes);
    requestAnimationFrame(updateMoreButtons);

    const footer = $("footer");
    const link = el("a", null, "foundryvtt-signpost");
    link.href = PROJECT_URL;
    link.rel = "noopener";
    footer.replaceChildren(el("span", null, `${t("refresh", { seconds: refresh })} · ${t("poweredBy")} `), link);
  }

  /* ------------------------------------------ */
  /*  Branding: logo, title, favicon            */
  /* ------------------------------------------ */

  /** Only same-site relative paths or https URLs are accepted for images. */
  const isSafeImage = src => typeof src === "string" && (/^https:\/\//i.test(src) || !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src));

  function applyBranding(site) {
    const title = site.title || "Foundry VTT";
    const logo = site.logo ?? "default";
    const holder = $("site-logo");

    if ( logo === false || logo === "none" ) {
      holder.hidden = true;
    } else if ( logo === "default" || !isSafeImage(logo) ) {
      holder.replaceChildren(icon("signpost", "site-logo__icon"));
      holder.hidden = false;
    } else {
      const img = el("img", "site-logo__image");
      img.src = logo;
      img.alt = site.showTitle === false ? title : "";
      holder.replaceChildren(img);
      holder.hidden = false;
    }

    // Without a visible title the h1 stays for screen readers.
    $("site-title").classList.toggle("visually-hidden", site.showTitle === false && !holder.hidden);

    const favicon = site.favicon ?? "auto";
    let href = "favicon.svg";
    if ( favicon !== "auto" && isSafeImage(favicon) ) href = favicon;
    else if ( favicon === "auto" && typeof logo === "string" && logo !== "default" && isSafeImage(logo) ) href = logo;
    const link = $("favicon");
    if ( link.getAttribute("href") !== href ) {
      link.removeAttribute("type");
      link.href = href;
    }
  }

  /* ------------------------------------------ */
  /*  Theme                                     */
  /* ------------------------------------------ */

  function addStylesheet(href) {
    return new Promise(resolve => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.addEventListener("load", resolve, { once: true });
      link.addEventListener("error", resolve, { once: true });
      document.head.append(link);
    });
  }

  async function applyTheme(site) {
    const theme = THEMES.includes(site.theme) ? site.theme : "night";
    if ( state.themeLoaded === theme ) return;
    state.themeLoaded = theme;
    document.body.dataset.theme = theme;
    const sheets = [addStylesheet(`themes/${theme}.css`)];
    // customCss must be a relative path on this site (CSP allows 'self' only).
    if ( site.customCss && !/^[a-z]+:|^\/\//i.test(site.customCss) ) sheets.push(addStylesheet(site.customCss));
    await Promise.all(sheets);
  }

  /* ------------------------------------------ */
  /*  Data loop                                 */
  /* ------------------------------------------ */

  async function fetchStatus() {
    const res = await fetch(`${STATUS_URL}?t=${Date.now()}`, { cache: "no-store" });
    if ( !res.ok ) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function update() {
    try {
      state.data = await fetchStatus();
      state.error = false;
    } catch ( err ) {
      console.warn("Could not load status:", err);
      state.error = true;
    }
    render();
  }

  async function init() {
    try {
      state.data = await fetchStatus();
    } catch ( err ) {
      console.warn("Could not load status:", err);
    }
    const site = state.data?.site ?? {};
    await Promise.all([loadStrings(pickLanguage(site.language)), applyTheme(site)]);
    applyBranding(site);
    setupDialog();
    render();
    new ResizeObserver(() => updateMoreButtons()).observe($("cards"));
    document.documentElement.classList.remove("is-loading");

    const refresh = Math.max(MIN_REFRESH_S, site.refresh ?? 30) * 1000;
    setInterval(update, refresh);
    setInterval(() => state.data && render(), 15_000); // keep "updated …" and "today" fresh
  }

  init();
})();
