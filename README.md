# WT Clan Tracker

**English** | [Русский](README.ru.md)

Activity tracker for a War Thunder squadron, built on Google Apps Script and
Google Sheets. It reads the squadron page several times a day, works out how
many activity points each member earned in every 3-day cycle, and turns that
into a report officers can act on: who carries the squadron, who has gone
quiet, and who is a kick candidate.

> Version 4.2.28. The in-sheet UI and the documentation in [`docs/`](docs/)
> are in Russian; code comments are mostly Russian.

<!-- Screenshot: 📊 Report — main table with K.eff, battles, sparkline -->
<!-- ![Report](docs/img/report.png) -->

## Features

**Core** — everything below works without any module:

- **Clan snapshots** — roster, total activity, role and join date, 7–9 times a
  day, including checkpoints right before and after each cycle boundary.
- **Points per cycle** — the in-game counter only shows an 11-cycle total that
  moves by two independent events (expiry and a login-time top-up). The
  tracker measures every top-up from the lowest and highest total inside a
  cycle, assigns it to the last cycle played (by replays and squadron rating)
  and checks the assignment when that cycle expires. What it cannot measure is
  flagged; battles without points yet get a marked estimate (battles × 15).
- **📊 Report** — K.eff (weighted activity over the last three cycles), points
  for the last cycles, battles in the window split by mode, last seen online,
  a sparkline, and a **kick candidates** block (two zero cycles in a row or
  low K.eff for players with at least two completed cycles, or a newcomer with
  no sign of play; vacation-flagged players are never listed). Each candidate shows how
  much squadron rating the squadron would lose by kicking them now; painless kicks
  come first and costly ones are greyed out at the bottom; the officer decides. View toggles: squadron players only, senior ranks (everyone but Privates), by last online, reset.
- **👤 Player Detail** — per-player history, vacation flag (excludes from the
  kick list), alt mark (whose account it is) and an officer note.
- **📋 Points Review** — cycles the engine could not measure, for an officer to
  confirm or correct; manual corrections survive recalculation.
- **Battles and last seen** — from the Replay API (needs a session cookie) and
  from player profiles fetched through a rotating pool of proxy keys
  (Firecrawl, ScraperAPI).
- **Renames and departures** — rename detection by Gaijin user id, departure
  and return tracking in 🗂️ Alumni.
- **Storage maintenance** — snapshot compression without losing information
  the engine needs, purge of long-gone players, a quarantine for suspicious
  rows.
- **⚙️ Config sheet** — actions as checkboxes (work from a phone, run as the
  trigger owner), settings, and script state.

**Modules** — optional, see below:

- **Squadron battles** (`wt_squadron.gs`) — basic squadron battle statistics:
  how many squadron battles each member played in the evening and morning
  windows, and personal and squadron ratings before and after each window with
  the change. Builds the 🏆 Squadron Seasons dashboard and can post a daily card
  and a season summary to Discord. Battle results (win/loss), vehicles and other
  per-battle details are not tracked.
- **Discord** (`wt_discord.gs`) — scans the squadron's Discord server, links
  members to players, shows a Discord badge in the Report, posts the kick list
  and the squadron reports through webhooks.

<!-- Screenshot: 🏆 Squadron Seasons dashboard -->
<!-- Screenshot: Discord daily card -->

## Core and modules

A module describes itself with a `wtModule_<name>()` function; the core looks
for it at run time. Turning a module off:

1. In **⚙️ Config**, set `module_squadron` or `module_discord` to `FALSE`
   (empty or missing row means on).
2. Menu → **🧰 Обслуживание → 🔁 Пересоздать триггеры**.

When you turn the module back on, recreate the triggers again: the ones of a
disabled module are not installed.

A disabled module has no menu, triggers or Config actions; its old triggers
exit immediately. The Report keeps its layout: the Discord column is hidden,
the squadron column shows the player's personal squadron rating from the latest snapshot. Squadron battles without the Discord module are
still collected, just not reported. You can also delete a module file from the
project entirely — the core works the same way.

**ℹ️ Версия** at the bottom of the menu shows the project version and the state
of each module.

## How it works

| Topic | Where |
|---|---|
| Game model: what the total is, how it moves, how points are assigned to cycles | [`docs/knowledge.md`](docs/knowledge.md) §1, §4 |
| Files, sheets, menu, Config, Script Properties, modules | [`docs/knowledge.md`](docs/knowledge.md) §2 |
| Replay API, battles, last seen | [`docs/knowledge.md`](docs/knowledge.md) §5 |
| Report layout and kick candidates | [`docs/knowledge.md`](docs/knowledge.md) §11 |
| Proxy key pool and rotation | [`docs/knowledge.md`](docs/knowledge.md) §12 |
| Squadron battles | [`docs/knowledge.md`](docs/knowledge.md) §13 |
| Discord module | [`docs/discord.md`](docs/discord.md) |
| Storage and cleanup | [`docs/retention.md`](docs/retention.md) |
| File history before git | [`docs/history.md`](docs/history.md) |

## Installation

You need Node.js and a Google account.

1. Create a Google Sheet, open **Extensions → Apps Script** and copy the
   script ID from **Project Settings**.
2. Install and log in to clasp:
   ```bash
   npm install -g @google/clasp
   clasp login
   ```
   Enable the Apps Script API at <https://script.google.com/home/usersettings>.
3. Clone this repository, copy `.clasp.example.json` to `.clasp.json` and put
   your script ID into `"scriptId"` (`.clasp.json` is in `.gitignore`).
4. Secrets: copy `src/wt_secrets.example.gs` to `src/wt_secrets.gs` and fill in
   the proxy keys (Firecrawl / ScraperAPI) and the Gaijin cookie. This file is
   in `.gitignore` and must never be committed.
5. Push the code: `clasp push`.
6. Reload the sheet. Menu **🎮 WT Tracker → 🧰 Обслуживание → ⚙️ Первоначальная
   настройка** creates the sheets and triggers (authorize the script when
   asked).
7. Menu **🧰 Обслуживание → 🙈 Листы и Config: прибраться**, then in **⚙️ Config**
   set `clan_url` to your squadron page on warthunder.com (the squadron name
   is read from the page). Adjust `goal_target` and `kick_keff_threshold` if
   needed.
8. Discord module (optional): create a bot and webhooks, then enter them from
   the menu **💬 Discord → 🔑 Токен и вебхук admin-chat** and **📣 Вебхук
   полковых**. They are stored in Script Properties, not in code.

The project time zone is UTC (`src/appsscript.json`); cycle boundaries are at
00:00 UTC.

`docs/references.md` (in-game reference values for our squadron) is kept
locally and is not part of the repository.

## Maintenance

- **Gaijin cookie** expires after days or weeks. When it does, the Report shows
  a red “REPLAY НЕ РАБОТАЕТ” banner. Copy a fresh `Cookie` header from the
  browser's DevTools (any request to warthunder.com) into `GAIJIN_COOKIES` in
  `src/wt_secrets.gs`, then push.
- **Proxy keys** — add or remove entries in `PROXY_KEYS` in `wt_secrets.gs`.
  Never reuse an `id`. `resetDay` is the day of month the service resets
  credits. Status: `reportProxyKeys()` from the editor.
- **Before every `clasp push`** — `clasp pull` into a temporary folder and
  compare it with `src/`: the live script may have been edited in the browser.
  `wt_secrets.gs` lives only in Google, so on a fresh clone run `clasp pull`
  first; pushing without it deletes the secrets from the project.
- **Tests without Google** — a Node harness with Apps Script mocks:
  ```bash
  cd tools/harness && npm install
  node golden.js    # points engine golden scenarios, 58/58
  node modules.js   # core with every combination of modules
  ```
- **Releases** — the project version is `VERSION` in `src/wt_config.gs`; it
  is bumped on `clasp push` together with a git tag and a
  [`CHANGELOG.md`](CHANGELOG.md) entry.

## Repository layout

```
src/                    Apps Script project (pushed by clasp)
  Code.gs               core: schema, snapshots, Report, Config, menu, triggers, modules
  wt_config.gs          VERSION and settings
  wt_collector.gs       data collection: squadron page, profiles, Replay API, proxy pool
  wt_points.gs          player points: input, result, window balance check
  wt_points_ledger.gs   points engine (ledger of top-ups)
  wt_maintenance.gs     storage and cleanup
  wt_manual.gs          tools run by hand from the editor
  wt_golden.gs          golden scenarios for the points engine
  wt_squadron.gs        module: squadron battles
  wt_discord.gs         module: Discord
  wt_secrets.example.gs template for wt_secrets.gs (not pushed)
  appsscript.json       manifest
tools/
  harness/              Node test harness (mocks, golden, module scenarios, AST diff)
  wt_backfill_once.gs   one-off backfill, not part of the project
docs/                   documentation (Russian)
.clasp.example.json     template for .clasp.json (your script ID)
CHANGELOG.md
```

## License

This project is available under the [PolyForm Noncommercial License 1.0.0](LICENSE). See [NOTICE](NOTICE) for attribution.

This tracker is provided “as is”, without warranty. Use it at your own risk.
