# TabKoi 🐟

A calm new-tab board for your tabs and bookmarks.

TabKoi works **out of the box with your Chrome bookmarks** — no server, no account. Optionally it can use a
self-hosted [Karakeep](https://github.com/karakeep-app/karakeep) server, and an OpenAI-compatible endpoint for
AI touches. Both are off by default.

## Features

- **Lists and spaces** — every list on one page; spaces in a collapsible, resizable side nav; a list can belong to
  several spaces; unassigned lists land in **Default**
- **All open tabs** across windows, live: idle time, close a tab in place, **Close all → Archive** per window,
  one-click **Dedupe** (keeps the copy in the current window)
- Drag tabs into lists, drag bookmarks between lists (⌥ to copy), add links by URL, right-click menus
- **Fuzzy search** over bookmarks *and* open tabs — initials work (`rgs` → `ReportGeneratorService`);
  Enter jumps to the first hit; **⌘⇧K** opens the quick-search popup anywhere
- Clicking a bookmark switches to the tab if it's already open
- System / light / dark theme
- Optional AI: list emojis, one-line descriptions, "which list?" suggestions

## Install

**Chrome extension** — from a [release](../../releases): unzip `TabKoi-chrome-<version>.zip` somewhere permanent,
then `chrome://extensions` → Developer mode → **Load unpacked** → that folder. To update, unzip the new version
over the same folder and click ⟳.

**Raycast extension** (optional, macOS) — unzip `TabKoi-raycast-<version>.zip`, then
`cd raycast && npm ci && npm run dev` (Node ≥ 22). It stays in Raycast after you stop `npm run dev`.
In its preferences choose **Chrome bookmarks** or **Karakeep server** as the data source.

## Where your data lives

| Mode | Lists | Spaces, descriptions | Needs |
|---|---|---|---|
| **Chrome bookmarks** (default) | Folders in *Other bookmarks → TabKoi* | Spaces: Chrome Sync. Descriptions: this browser | nothing |
| Karakeep server | Karakeep lists | Karakeep (synced) | a Karakeep server + API key |

TabKoi never reads or changes bookmarks outside its own `TabKoi` folder. Deleting a list moves its links to
*Other bookmarks → TabKoi (removed lists)*. Settings has two-way **merge** between Karakeep and Chrome bookmarks
(adds what's missing; never deletes, renames or overwrites).

## Optional AI

Settings → **AI features**: an OpenAI-compatible endpoint (`…/v1`), a model name and, if needed, an API key.
TabKoi only sends a bookmark's title and URL (or a list's name and a few titles). Chrome asks for permission to
reach the endpoint when you save.

## Optional Karakeep server

| Path | What it is |
|---|---|
| `docker-compose.yml` | Karakeep + headless Chrome + Meilisearch, bound to `127.0.0.1:38917` only |
| `make-env.sh` | Generates `.env` (secrets created locally, never committed) |
| `tidy.py` | Periodic job: short title + description per bookmark, emoji per list, drops screenshots |
| `import-toby.py` | Imports Toby JSON exports: each collection → a Karakeep list |
| `.llm.env.example` | Optional AI settings for the scripts — copy to `.llm.env` |

1. `bash make-env.sh && docker compose up -d`
2. Open `http://127.0.0.1:38917`, create an account, **Settings → API Keys**, save the key to `.api_key`.
3. In TabKoi ⚙ Settings choose **Karakeep server** and enter the URL and key.

## Releases

GitHub Actions (`.github/workflows/build.yml`) checks and packages both extensions on every push. To publish,
bump `version` in `newtab-extension/manifest.json`, commit, then `git tag v<version> && git push origin v<version>`.

## Privacy

All data stays in your browser (and your own Karakeep server, if you use one). TabKoi has no backend and sends
nothing anywhere except to endpoints you configure. `.env`, `.api_key`, `.llm.env` and logs are git-ignored.
