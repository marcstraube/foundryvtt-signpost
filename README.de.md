# foundryvtt-signpost

[![Tests](https://github.com/marcstraube/foundryvtt-signpost/actions/workflows/test.yml/badge.svg)](https://github.com/marcstraube/foundryvtt-signpost/actions/workflows/test.yml)

**Eine eigenständige Statusseite für deine Foundry-VTT-Server — kein Foundry-Modul.**

Du betreibst mehr als eine Foundry-Instanz? Statt *„heute spielen wir auf
vtt2“* bekommen deine Spieler eine einzige Adresse. Der Wegweiser zeigt, welche
Welt und welches Spielsystem auf welchem Server läuft, ob gerade gespielt wird
und wann die nächste Sitzung ist.

[English version](README.md)

- **Live-Status** jeder Instanz: Welt, System, Foundry-Version, Spieler online, SL anwesend
- **Nächste Sitzung** direkt aus den Welteinstellungen von Foundry, das nächste Spiel wird hervorgehoben
- **Drei Themes** (Night, Tavern, Status), einfach über CSS-Variablen anpassbar
- **Deutsch und Englisch**, je nach Browsersprache, jeder Text lässt sich überschreiben
- **Klein und sicher:** ein Node-Skript ohne Abhängigkeiten plus statische Dateien.
  Keine Datenbank, kein offener Port, kein Login, kein Tracking, Schriften selbst gehostet.

![Das Theme Night mit sechs Beispiel-Servern](docs/screenshots/night.png)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/tavern.png" alt="Theme Tavern"><br><b>Tavern</b> — die nächste Runde als großes Banner</td>
    <td width="50%"><img src="docs/screenshots/status.png" alt="Theme Status"><br><b>Status</b> — hell und kompakt</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/details.png" alt="Detail-Dialog mit Weltbeschreibung"><br>Lange Weltbeschreibungen öffnen sich in einem Dialog</td>
    <td align="center"><img src="docs/screenshots/mobile.png" alt="Theme Tavern auf dem Handy" width="240"><br>Auf dem Handy</td>
  </tr>
</table>

<sub>Musterdaten und generierte Bilder, Oberfläche auf Englisch — neu erzeugen mit <code>node docs/make-screenshots.mjs</code>.</sub>

## Funktionsweise

```
Foundry-Server  ──►  Collector (Node, alle 30 s)  ──►  status.json  ──►  statische Seite
```

Der **Collector** fragt bei jeder Foundry-Instanz den öffentlichen Status ab
(`/api/status`) sowie die Daten, die auch Foundrys Login-Seite anzeigt
(Welttitel, Hintergrund, nächste Sitzung, Benutzer). Daraus schreibt er eine
gefilterte `status.json`. Die **Seite** ist reines HTML/CSS/JS und lädt diese
Datei regelmäßig neu.

In `status.json` landet nur, was du in der Config freischaltest. Spielernamen
und Weltbeschreibungen sind standardmäßig aus.

Funktioniert mit Foundry VTT **v13 und v14**.

## Voraussetzungen

- Node.js **22 oder neuer** auf einem Rechner, der deine Foundry-Server erreicht
  (Host, VM oder ein kleiner Container — Foundry selbst darf in Docker laufen)
- Ein Webserver für die statischen Dateien (Apache, nginx, Caddy, …)

## Installation

```bash
# 1. Code holen
# umask 022 hält die Dateien für Collector und Webserver lesbar
(umask 022; sudo git clone https://github.com/marcstraube/foundryvtt-signpost.git /opt/foundryvtt-signpost)

# 2. Systembenutzer für den Collector
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin signpost

# 3. Konfiguration
sudo install -d -m 755 /etc/foundryvtt-signpost /etc/foundryvtt-signpost/custom
sudo install -m 640 -g signpost /opt/foundryvtt-signpost/config.example.json /etc/foundryvtt-signpost/config.json
sudoedit /etc/foundryvtt-signpost/config.json      # Instanzen eintragen

# 4. Dienst
sudo cp /opt/foundryvtt-signpost/deploy/foundryvtt-signpost.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now foundryvtt-signpost
journalctl -u foundryvtt-signpost -f                # prüfen, ob status.json geschrieben wird
```

5. **Webserver:** `/opt/foundryvtt-signpost/public` ausliefern,
   `/status.json` auf `/var/lib/foundryvtt-signpost/status.json` und
   `/custom/` auf `/etc/foundryvtt-signpost/custom/` abbilden.
   Fertige Beispiele mit Security-Headern:
   [`deploy/apache-vhost.example.conf`](deploy/apache-vhost.example.conf),
   [`deploy/nginx.example.conf`](deploy/nginx.example.conf).
   Sie senden `X-Robots-Tag: noindex, nofollow`, damit Suchmaschinen die
   Seite nicht aufnehmen; entferne den Header, wenn sie gefunden werden soll.

**Aktualisieren:** `(umask 022; sudo git -C /opt/foundryvtt-signpost pull) && sudo systemctl restart foundryvtt-signpost`

### Lokal ausprobieren

```bash
cp config.example.json config.json
# "output": "./public/status.json" und "stateFile": "./state.json" setzen, Instanzen eintragen
node collector/collector.mjs --config config.json --once
cd public && python3 -m http.server 8000             # http://localhost:8000 öffnen
```

### Collector in Docker

Wenn du Node nicht auf dem Host installieren möchtest:

```bash
docker run -d --name signpost --restart unless-stopped \
  -v /opt/foundryvtt-signpost:/app:ro \
  -v /etc/foundryvtt-signpost/config.json:/config.json:ro \
  -v /var/lib/foundryvtt-signpost:/var/lib/foundryvtt-signpost \
  --user "$(id -u signpost):$(id -g signpost)" \
  node:22-alpine node /app/collector/collector.mjs --config /config.json
```

## Konfiguration

Alle Optionen mit Standardwerten. Pflicht ist nur `instances`.

| Option | Standard | Beschreibung |
|---|---|---|
| `output` | `./public/status.json` | Ziel für `status.json`. Relative Pfade gelten relativ zur Config-Datei. |
| `stateFile` | `null` | Merkt sich die zuletzt bekannte Welt jeder Instanz über Neustarts hinweg (wird bei Offline-Instanzen angezeigt). |
| `interval` | `30` | Sekunden zwischen zwei Aktualisierungen. Die Seite lädt im gleichen Takt neu. |
| `timeout` | `5` | Sekunden Wartezeit, bevor eine Instanz als offline gilt. |
| `adminState` | `"dim"` | Instanzen ohne geladene Welt (Setup-Bildschirm): `"dim"`, `"show"` oder `"hide"`. |
| `show.description` | `false` | Weltbeschreibung veröffentlichen (gekürzt auf der Karte, vollständig im Detail-Fenster). |
| `show.descriptionLength` | `2000` | Maximale Länge der Beschreibung. |
| `show.playerNames` | `false` | Namen der verbundenen Spieler veröffentlichen. |

### `site`

| Option | Standard | Beschreibung |
|---|---|---|
| `title` | `"Foundry VTT"` | Seitentitel. |
| `theme` | `"night"` | `"night"`, `"tavern"` oder `"status"`. |
| `language` | `"en"` | Ersatzsprache, wenn die Browsersprache nicht verfügbar ist. |
| `logo` | `"default"` | `"default"` (Wegweiser), Pfad / `https://`-URL zu einem eigenen Bild oder `false`. |
| `showTitle` | `true` | `false` zeigt nur das Logo (für Logos mit Schriftzug). |
| `favicon` | `"auto"` | `"auto"` nutzt dein Logo (bzw. den Wegweiser), oder Pfad zu einem eigenen Icon. |
| `updatedFormat` | `"time"` | `"time"` (*Stand: 19:30*) oder `"relative"` (*Aktualisiert vor 20 Sekunden*). |
| `timeFormat` | `"auto"` | Muster für Uhrzeiten, z. B. `"HH:mm"`, `"HH:mm:ss"` — siehe [Datums- und Zeitmuster](#datums--und-zeitmuster). |
| `dateFormat` | `"auto"` | Muster für Datumsangaben, z. B. `"ddd, DD.MM."`. |
| `linkTarget` | `"_self"` | `"_blank"` öffnet die Foundry-Links in einem neuen Tab. |
| `live.requireGm` | `true` | Eine Welt gilt nur als *läuft gerade*, wenn ein SL online ist … |
| `live.minPlayers` | `1` | … zusammen mit mindestens so vielen Spielern. |
| `customCss` | `null` | Pfad zu einem eigenen Stylesheet, wird nach dem Theme geladen. |
| `texts` | `{}` | Beliebige Texte überschreiben, siehe [Texte](#texte). |

### `instances`

```json
"instances": [
  { "url": "https://vtt1.example.com" },
  { "url": "https://vtt2.example.com", "label": "Donnerstagsrunde", "image": "custom/cthulhu.webp" },
  { "url": "https://vtt-test.example.com", "hidden": true }
]
```

| Option | Beschreibung |
|---|---|
| `url` | Adresse der Foundry-Instanz (Pflicht). |
| `label` | Kurzname, standardmäßig der erste Teil des Hostnamens (`vtt1`). |
| `image` | Ersetzt das Login-Hintergrundbild der Welt. |
| `hidden` | Wird weder abgefragt noch angezeigt — z. B. für einen Testserver. |
| `texts` | Text-Overrides nur für diese Karte, siehe [Texte](#texte). |

### Hervorhebung und Reihenfolge

Eine Welt wird hervorgehoben, wenn ihre **nächste Sitzung heute** ist
(*Heute wird gespielt*). Ist für heute nichts geplant, wird eine Welt
hervorgehoben, in der **SL und mindestens ein Spieler online** sind
(*Läuft gerade*). Ein SL, der allein vorbereitet, oder ein Spieler, der seinen
Charakterbogen bearbeitet, zählt nicht.

Die nächste Sitzung ist das Datum aus Foundry unter *Spielwelt bearbeiten →
Nächste Sitzung*. Sortiert wird: hervorgehoben, nächste Sitzung, Spieler
online, Admin-Modus, offline.

### Datums- und Zeitmuster

`timeFormat` und `dateFormat` akzeptieren `"auto"` (übliches Format der Besuchersprache) oder ein Muster:

| Platzhalter | Beispiel | | Platzhalter | Beispiel |
|---|---|---|---|---|
| `YYYY` / `YY` | 2026 / 26 | | `HH` / `H` | 09 / 9 (24 h) |
| `MMMM` / `MMM` | Dezember / Dez. | | `hh` / `h` | 09 / 9 (12 h) |
| `MM` / `M` | 12 / 12 | | `mm` / `m` | 05 / 5 |
| `DD` / `D` | 04 / 4 | | `ss` / `s` | 07 / 7 |
| `dddd` / `ddd` | Freitag / Fr. | | `A` / `a` | PM / pm |

Namen folgen der Sprache des Besuchers. Text in `[Klammern]` bleibt unverändert: `"H.mm [Uhr]"` → *9.05 Uhr*.

### Texte

Jeder Text der Seite lässt sich überschreiben — pro Sprache oder mit `"*"` für alle Sprachen:

```json
"site": {
  "texts": {
    "de": { "join": "Ab nach {label}!", "otherTables": "Weitere Abenteuer" },
    "en": { "join": "Enter {label}" },
    "*":  { "gm": "SL ✓" }
  }
},
"instances": [
  { "url": "https://vtt2.example.com",
    "texts": { "de": { "join": "Tritt ein, wenn du dich traust", "flagSession": "Die Sterne stehen richtig" } } }
]
```

Reihenfolge: Instanz-Texte → `site.texts` → Sprachdatei. Alle Schlüssel mit
den deutschen Standardtexten stehen in [`public/i18n/de.json`](public/i18n/de.json),
eine Übersicht findest du im [englischen README](README.md#texts).

Für eine neue Sprache `public/i18n/en.json` kopieren, übersetzen und den
Sprachcode oben in `public/app.js` bei `LANGUAGES` ergänzen.

## Anpassen

Eigene Dateien (Logo, Stylesheet, Bilder) gehören nach
`/etc/foundryvtt-signpost/custom/`. Der Webserver liefert den Ordner als
`/custom/` aus (siehe Beispiele in `deploy/`), so bleiben deine Dateien
außerhalb des Codes und überstehen Updates. Zum lokalen Ausprobieren nimmst
du stattdessen `public/custom/` — der Ordner wird von git ignoriert.

```json
"site": { "logo": "custom/logo.svg", "customCss": "custom/custom.css" }
```

### CSS-Variablen

Jedes Theme beginnt mit einem Block CSS-Variablen. Überschreibe beliebige
davon in deiner `custom.css`:

```css
:root {
  --accent: #9b59b6;
  --font-heading: "Georgia", serif;
  --radius: 4px;
}
```

| Variable | Zweck |
|---|---|
| `--bg`, `--surface`, `--surface-2`, `--border` | Seitenhintergrund, Karte, innere Kästen, Rahmen |
| `--text`, `--text-muted` | Textfarben |
| `--accent`, `--accent-contrast` | Akzentfarbe und Text darauf |
| `--ok`, `--warn`, `--off` | Statusfarben: online, Admin-Modus, offline |
| `--font-body`, `--font-heading`, `--heading-weight` | Schriften |
| `--title-size`, `--card-title-size` | Schriftgrößen |
| `--radius`, `--radius-sm` | Eckenradius |
| `--page-width`, `--gap`, `--card-min`, `--image-ratio` | Layout |
| `--logo-size`, `--logo-color` | Logo |
| `--title-lines`, `--description-lines` | Zeilen auf der Karte, bevor gekürzt wird |

Für ein komplett eigenes Theme eine der Dateien aus `public/themes/` in
deinen `custom/`-Ordner kopieren und als `customCss` einbinden.

## Datenschutz und Sicherheit

- Der Collector liest nur, was Foundry ohnehin auf seiner öffentlichen
  Login-Seite zeigt. Er braucht keine Zugangsdaten und meldet sich in keiner
  Welt an.
- `status.json` enthält nur die Felder, die du freischaltest. Spielernamen und
  Weltbeschreibungen sind opt-in.
- Die Seite ist statisch, nutzt eine strikte Content-Security-Policy, fügt alle
  Daten als Text ein und baut die Weltbeschreibung über eine Allowlist
  harmloser Elemente neu auf.
- Schriften sind mitgeliefert, es gehen keine Anfragen an Google oder andere
  Dritte. Weltbilder werden direkt von deinen Foundry-Servern geladen.

## Entwicklung

```bash
npm test     # node:test, keine Abhängigkeiten zu installieren
```

Die Tests prüfen den Collector gegen einen nachgebauten Foundry-Server
(Session-Handling von v13 und v14), die Umwandlung in `status.json`, die
Konfiguration sowie Sortierung, Hervorhebung und Datumsformate des Frontends
(`public/core.js`).

## Alternativen

- [foundry-portal](https://github.com/Daxiongmao87/foundry-portal) — ein
  Flask-basiertes Portal mit Web-Admin-Oberfläche, das zusätzlich Welten
  starten kann, wenn deine Instanzen einen gemeinsamen Datenordner nutzen.

## Lizenz

[MIT](LICENSE). Die mitgelieferten Schriften (Inter, Signika, Space Grotesk,
Cormorant Garamond) stehen unter der [SIL Open Font License](public/fonts/OFL.txt).

Foundry Virtual Tabletop ist eine Marke der Foundry Gaming LLC. Dieses Projekt
steht in keiner Verbindung zu Foundry Gaming LLC und wird nicht von ihr unterstützt.
