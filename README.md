# foundryvtt-signpost

[![Tests](https://github.com/marcstraube/foundryvtt-signpost/actions/workflows/test.yml/badge.svg)](https://github.com/marcstraube/foundryvtt-signpost/actions/workflows/test.yml)

**A standalone status page for your Foundry VTT servers — not a Foundry module.**

Running more than one Foundry instance? Instead of telling your players
*"tonight we play on vtt2"*, give them one address. The signpost shows which
world and game system is loaded on each server, whether someone is playing,
and when the next session is.

[Deutsche Version](README.de.md)

- **Live status** of every instance: world, system, Foundry version, players online, GM present
- **Next session** straight from Foundry's world settings, the next game is highlighted
- **Three themes** (Night, Tavern, Status), easy to customise with CSS variables
- **English and German**, picked from the visitor's browser, every text can be overridden
- **Tiny and safe:** one Node script without dependencies plus static files.
  No database, no open port, no login, no tracking, fonts are self-hosted.

![The Night theme with six example servers](docs/screenshots/night.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/tavern.png" alt="Tavern theme"><br><b>Tavern</b> — the next game as a big banner</td>
    <td width="50%"><img src="docs/screenshots/status.png" alt="Status theme"><br><b>Status</b> — light and compact</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/details.png" alt="Details dialog with the world description"><br>Long world descriptions open in a dialog</td>
    <td align="center"><img src="docs/screenshots/mobile.png" alt="Tavern theme on a phone" width="240"><br>On a phone</td>
  </tr>
</table>

<sub>Demo data and generated images — regenerate with <code>node docs/make-screenshots.mjs</code>.</sub>

## How it works

```
Foundry servers  ──►  collector (Node, every 30 s)  ──►  status.json  ──►  static page
```

The **collector** asks every Foundry instance for its public status
(`/api/status`) and for the data that Foundry's own login screen shows
(world title, background, next session, users). It writes a filtered
`status.json`. The **page** is plain HTML/CSS/JS that polls this file.

Only what you enable in the config ends up in `status.json`. Player names and
world descriptions are off by default.

Works with Foundry VTT **v13 and v14**.

## Requirements

- Node.js **22 or newer** on any machine that can reach your Foundry servers
  (the host, a VM, or a small container — Foundry itself may run in Docker)
- A web server for the static files (Apache, nginx, Caddy, …)

## Installation

```bash
# 1. Get the code
# umask 022 keeps the files readable for the collector and the web server
(umask 022; sudo git clone https://github.com/marcstraube/foundryvtt-signpost.git /opt/foundryvtt-signpost)

# 2. A system user for the collector
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin signpost

# 3. Configuration
sudo install -d -m 755 /etc/foundryvtt-signpost /etc/foundryvtt-signpost/custom
sudo install -m 640 -g signpost /opt/foundryvtt-signpost/config.example.json /etc/foundryvtt-signpost/config.json
sudoedit /etc/foundryvtt-signpost/config.json      # add your instances

# 4. Service
sudo cp /opt/foundryvtt-signpost/deploy/foundryvtt-signpost.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now foundryvtt-signpost
journalctl -u foundryvtt-signpost -f                # check that it writes status.json
```

5. **Web server:** serve `/opt/foundryvtt-signpost/public`, map
   `/status.json` to `/var/lib/foundryvtt-signpost/status.json` and
   `/custom/` to `/etc/foundryvtt-signpost/custom/`.
   Ready-to-use examples with security headers:
   [`deploy/apache-vhost.example.conf`](deploy/apache-vhost.example.conf),
   [`deploy/nginx.example.conf`](deploy/nginx.example.conf).
   They send `X-Robots-Tag: noindex, nofollow`, so search engines leave the
   page out; remove that header if you want it to be found.

**Updating:** `(umask 022; sudo git -C /opt/foundryvtt-signpost pull) && sudo systemctl restart foundryvtt-signpost`

### Trying it locally

```bash
cp config.example.json config.json
# set "output": "./public/status.json" and "stateFile": "./state.json", add your instances
node collector/collector.mjs --config config.json --once
cd public && python3 -m http.server 8000             # open http://localhost:8000
```

### Running the collector in Docker

If you prefer not to install Node on the host:

```bash
docker run -d --name signpost --restart unless-stopped \
  -v /opt/foundryvtt-signpost:/app:ro \
  -v /etc/foundryvtt-signpost/config.json:/config.json:ro \
  -v /var/lib/foundryvtt-signpost:/var/lib/foundryvtt-signpost \
  --user "$(id -u signpost):$(id -g signpost)" \
  node:22-alpine node /app/collector/collector.mjs --config /config.json
```

## Configuration

All options with their defaults. Only `instances` is required.

| Option | Default | Description |
|---|---|---|
| `output` | `./public/status.json` | Where to write `status.json`. Relative paths are relative to the config file. |
| `stateFile` | `null` | Remembers the last known world of each instance across restarts (shown when an instance is offline). |
| `interval` | `30` | Seconds between two updates. The page refreshes at the same pace. |
| `timeout` | `5` | Seconds to wait for an instance before it counts as offline. |
| `adminState` | `"dim"` | Instances without a loaded world (setup screen): `"dim"`, `"show"` or `"hide"`. |
| `show.description` | `false` | Publish the world description (shortened on the card, full in the details dialog). |
| `show.descriptionLength` | `2000` | Maximum length of the description text. |
| `show.playerNames` | `false` | Publish the names of connected players. |

### `site`

| Option | Default | Description |
|---|---|---|
| `title` | `"Foundry VTT"` | Page title. |
| `theme` | `"night"` | `"night"`, `"tavern"` or `"status"`. |
| `language` | `"en"` | Fallback language if the visitor's browser language is not available. |
| `logo` | `"default"` | `"default"` (signpost icon), a path / `https://` URL to your own image, or `false`. |
| `showTitle` | `true` | `false` shows only the logo (useful for logos that contain text). |
| `favicon` | `"auto"` | `"auto"` uses your logo (or the signpost), or a path to your own icon. |
| `updatedFormat` | `"time"` | `"time"` (*As of 19:30*) or `"relative"` (*Updated 20 seconds ago*). |
| `timeFormat` | `"auto"` | Pattern for times, e.g. `"HH:mm"`, `"h:mm A"`, `"HH:mm:ss"` — see [Date and time patterns](#date-and-time-patterns). |
| `dateFormat` | `"auto"` | Pattern for dates, e.g. `"ddd, DD.MM."`. |
| `linkTarget` | `"_self"` | `"_blank"` opens the Foundry links in a new tab. |
| `live.requireGm` | `true` | A world counts as *now playing* only when a GM is online … |
| `live.minPlayers` | `1` | … together with at least this many players. |
| `customCss` | `null` | Path to your own stylesheet, loaded after the theme. |
| `texts` | `{}` | Override any text, see [Texts](#texts). |

### `instances`

```json
"instances": [
  { "url": "https://vtt1.example.com" },
  { "url": "https://vtt2.example.com", "label": "Thursday group", "image": "custom/cthulhu.webp" },
  { "url": "https://vtt-test.example.com", "hidden": true }
]
```

| Option | Description |
|---|---|
| `url` | Address of the Foundry instance (required). |
| `label` | Short name, defaults to the first part of the host name (`vtt1`). |
| `image` | Replaces the world's login background. |
| `hidden` | Not queried and not shown — e.g. for a test server. |
| `texts` | Text overrides for this card only, see [Texts](#texts). |

### Highlighting and order

A world is highlighted when its **next session is today** (*Playing today*).
If no session is scheduled for today, a world where the **GM and at least one
player are online** is highlighted (*Now playing*) — a GM preparing alone or a
player editing a character sheet does not count.

The next session is the date set in Foundry under *Edit World → Next Session*.
Cards are sorted: highlighted, next session, players online, admin mode, offline.

### Date and time patterns

`timeFormat` and `dateFormat` accept `"auto"` (the visitor's usual format) or a pattern:

| Token | Example | | Token | Example |
|---|---|---|---|---|
| `YYYY` / `YY` | 2026 / 26 | | `HH` / `H` | 09 / 9 (24 h) |
| `MMMM` / `MMM` | December / Dec | | `hh` / `h` | 09 / 9 (12 h) |
| `MM` / `M` | 12 / 12 | | `mm` / `m` | 05 / 5 |
| `DD` / `D` | 04 / 4 | | `ss` / `s` | 07 / 7 |
| `dddd` / `ddd` | Friday / Fri | | `A` / `a` | PM / pm |

Names follow the visitor's language. Text in `[brackets]` is kept as is: `"H.mm [Uhr]"` → *9.05 Uhr*.

### Texts

Every text of the page can be overridden — per language, or for all languages with `"*"`:

```json
"site": {
  "texts": {
    "en": { "join": "Enter {label}", "otherTables": "More adventures" },
    "de": { "join": "Ab nach {label}!" },
    "*":  { "gm": "GM ✓" }
  }
},
"instances": [
  { "url": "https://vtt2.example.com",
    "texts": { "en": { "join": "Enter if you dare", "flagSession": "The stars are right" } } }
]
```

Order of precedence: instance texts → `site.texts` → language file.
Available keys (see [`public/i18n/en.json`](public/i18n/en.json)):

| Key | English default |
|---|---|
| `updated` / `updatedAt` | Updated {time} / As of {time} |
| `justNow` | just now |
| `stale` | The status may be outdated: the last update was {time}. |
| `loadError` | The server status could not be loaded. |
| `empty` | No game servers configured. |
| `refresh` | Refreshes every {seconds} s |
| `poweredBy` | Powered by |
| `otherTables` | Other tables |
| `flagSession` / `flagPlayers` | Playing today / Now playing |
| `online` / `admin` / `offline` | Online / Admin mode / Offline |
| `worldClosed` | World closed |
| `players` | `{ "zero": "no players", "one": "{count} player", "other": "{count} players" }` |
| `gm` | GM is here |
| `nextSession` / `atTheTable` | Next session / At the table |
| `nobodyYet` / `noSession` | Nobody yet / Not scheduled |
| `today` / `tomorrow` | Today / Tomorrow |
| `lastKnown` | Last: {title} |
| `join` / `open` | Join {label} / Open {label} |
| `more` / `close` | Read more / Close |

To add a language, copy `public/i18n/en.json`, translate it, and add the
language code to `LANGUAGES` at the top of `public/app.js`.

## Customising

Put your own files (logo, stylesheet, images) into
`/etc/foundryvtt-signpost/custom/`. The web server serves this folder as
`/custom/` (see the examples in `deploy/`), so your files stay outside the
code and survive updates. When trying it locally, use `public/custom/`
instead — it is ignored by git.

```json
"site": { "logo": "custom/logo.svg", "customCss": "custom/custom.css" }
```

### CSS variables

Each theme starts with a block of variables. Override any of them in your
`custom.css`:

```css
:root {
  --accent: #9b59b6;
  --font-heading: "Georgia", serif;
  --radius: 4px;
}
```

| Variable | Purpose |
|---|---|
| `--bg`, `--surface`, `--surface-2`, `--border` | Page background, card, inner boxes, borders |
| `--text`, `--text-muted` | Text colours |
| `--accent`, `--accent-contrast` | Highlight colour and text on top of it |
| `--ok`, `--warn`, `--off` | Status colours: online, admin mode, offline |
| `--font-body`, `--font-heading`, `--heading-weight` | Fonts |
| `--title-size`, `--card-title-size` | Font sizes |
| `--radius`, `--radius-sm` | Corner radius |
| `--page-width`, `--gap`, `--card-min`, `--image-ratio` | Layout |
| `--logo-size`, `--logo-color` | Logo |
| `--title-lines`, `--description-lines` | Lines shown on a card before shortening |

For a completely new theme, copy one of `public/themes/*.css`, store it in your
`custom/` folder and load it as `customCss`.

## Privacy and security

- The collector only reads what Foundry already shows on its public login
  page. It needs no credentials and logs into no world.
- `status.json` contains only the fields you enable. Player names and world
  descriptions are opt-in.
- The page is static, uses a strict Content-Security-Policy, inserts all data
  as text, and rebuilds the world description from an allowlist of harmless
  elements.
- Fonts are bundled, so no requests go to Google or other third parties.
  World images are loaded directly from your Foundry servers.

## Development

```bash
npm test     # node:test, no dependencies to install
```

The tests cover the collector against a fake Foundry server (v13 and v14
session handling), the mapping to `status.json`, the configuration and the
frontend's sorting, highlighting and date patterns (`public/core.js`).

## Alternatives

- [foundry-portal](https://github.com/Daxiongmao87/foundry-portal) — a
  Flask-based portal with a web admin interface that can also activate worlds
  when your instances share a data folder.

## License

[MIT](LICENSE). The bundled fonts (Inter, Signika, Space Grotesk, Cormorant
Garamond) are licensed under the [SIL Open Font License](public/fonts/OFL.txt).

Foundry Virtual Tabletop is a trademark of Foundry Gaming LLC. This project is
not affiliated with or endorsed by Foundry Gaming LLC.
