# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-09

First release.

### Added

- Collector (Node.js 22+, no dependencies) that reads `/api/status` and the
  join data of each Foundry VTT instance over socket.io and writes a filtered
  `status.json`. Supports Foundry v13 and v14, reuses the Foundry session and
  remembers the last known world of each instance.
- Static status page with three themes: Night, Tavern and Status.
- English and German, chosen from the visitor's browser; every text can be
  overridden per site and per instance.
- Highlighting of the next session today, otherwise of tables where the GM
  and players are online (configurable).
- Optional world descriptions with a details dialog and sanitised rich text,
  optional player names.
- Custom logo, favicon, stylesheet and images; date and time patterns.
- systemd unit with hardening, Apache and nginx examples with security headers.
- Tests with `node:test` and a fake Foundry server, GitHub Actions on Node 22 and 24.

[0.1.0]: https://github.com/marcstraube/foundryvtt-signpost/releases/tag/v0.1.0
