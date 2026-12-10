# Elma App — Plan

An Android app that shows the vault as Obsidian shows it with the Elma plugins, edits it as the author edits it, syncs with GitHub as Elma Sync does, and hands Claude work to the Claude app.

## Decisions (author, 2026-12-10)
| Topic | Decision |
|---|---|
| Phone | Android |
| App type | Native, built with Capacitor (installable Android app, screens in web code) |
| Views | Entry view, Maps, Browse and search, Questions and drafts |
| Editing | Markdown editor, property forms, new note from template, place on map |
| Sync | Like Elma Sync: full copy on the phone, works offline, Sync = commit → pull with rebase → push to `main` |
| Claude | Hand-offs to the Claude app: process answers, check this note, link this note, status, image prompt |
| Code | New repository `kaanyusufcotuk/elma-app`; the vault repo stays notes only |
| Install | GitHub Actions builds a signed APK on each release |
| Development | In Claude Code cloud sessions on `elma-app`, one session per milestone; nothing is installed on this PC |
| Look | Elma theme (`.obsidian/themes/Elma/theme.css`) |
| Users | The author only |
| Phone commit identity (2026-12-10, milestone 2) | The GitHub account the token belongs to: its profile name (or login) and its private no-reply email `<id>+<login>@users.noreply.github.com`, read once with the token |
| Merging Claude's results from the phone (2026-12-10, milestone 4) | Squash merge (one commit on `main` per pull request, titled with its title), then the `claude/…` branch is deleted |
| A conflict made on the phone (2026-12-10, milestone 5) | After a conflict, Sync offers to push the phone's commits to a side branch `phone/conflict-<date>` (never `main`), hands Claude a ready request to merge it into `main`, and returns the phone to GitHub's `main` |
| Phone commit marker (2026-12-10, milestone 2) | The subject stays exactly as Elma Sync writes it (`Vault sync (2026-12-10 14:05): Clara`); the commit body adds `Synced from the Elma app (phone).` |

## What the vault holds today
- 129 tracked files, 26 templates, 5 map notes, 120 MB of map images, 4 MB of music; the git history packs to about 210 MB.
- Plugins: **Elma Entry** (infobox, image, epigraph, music player, gallery, plus commands to set them), **Elma Map** (layers, markers from `map-location` / `world-location`, province click via `*_provinces.png` colour → `*_provinces.csv`, period colouring from `*_coloring.json`, ruler with `scale`, "Place note here…"), **Elma Sync** (git through the PC's command line), **Templater** (folder → template pairs; the templates use only `tp.date.now("YYYY-MM-DD")`).
- Elma Map and Elma Sync are desktop-only, so their logic is rewritten for the phone; Elma Entry's rendering and Elma Map's drawing code are ported, not reinvented.

## Architecture
- **Shell:** Capacitor 9 (the current stable release when milestone 1 began; the plan first said 6) + Vite + TypeScript, one WebView. No framework is needed beyond a small router; Svelte or plain TS components.
- **Storage:** the vault lives in the app's private storage, as a git working tree with its `.git`. File operations go through the app's own native plugin (`ElmaNative`, in `android/`); reads stream through the WebView's local file route, so no file crosses the bridge as base64 except writes, which go in 4 MB slices. (Milestone 2 chose this over `@capacitor/filesystem`, which adds Kotlin and two libraries yet still passes every read as one base64 string.)
- **Git:** isomorphic-git over HTTPS with a fine-grained GitHub token (Contents: read/write and Pull requests: read/write on `elma` only), kept in the Android Keystore. First clone is shallow (depth 1) to avoid the 210 MB history. Milestone 2 findings:
  - GitHub's git endpoints send no CORS headers, and Capacitor's HTTP patch reads binary POST replies as text (corrupting packs) or returns them as one base64 string. The native plugin makes each request and streams the reply to a file, which isomorphic-git reads back through the local file route.
  - isomorphic-git holds a whole pack in memory whenever it reads an object from it: a vault-sized clone peaked at 600–800 MB. So the first clone is native and streamed (pure Java in `android/…/git/`, tested on the JVM): the pack goes to disk, is unpacked into loose objects, and the working tree and index are written; packs from later fetches are unpacked the same way. isomorphic-git then does status, commit, fetch, rebase and push, reading one object at a time.
  - The token is entered once, encrypted with an AES key held in the Android Keystore (a few lines in `TokenStore.java`, no plugin), and used only by native code, which adds it to requests to `github.com` and `api.github.com` over HTTPS; the web layer never holds it again. Capacitor's own logging is off, since it would print plugin arguments.
- **Sync:** same contract as Elma Sync: commit local changes as `Vault sync (<date>): …` (marked as from the phone), fetch, rebase, push. On a conflict: abort, keep the local commit, push nothing, and say which files clash; the author or Claude resolves it on the PC. isomorphic-git has no rebase, so the phone's unpushed commits are replayed onto GitHub's tip without touching the branch or the files; the branch moves only when all replay cleanly. After a conflict, the author can send the phone's commits to a side branch for Claude (Decisions above); nothing is ever pushed to `main` that did not rebase cleanly.
- **Index:** parse every note's YAML (js-yaml) and links on load; full-text search with MiniSearch; backlinks from the link index.
- **Rendering:** markdown-it with plugins for `[[wiki links]]`, `![[embeds]]`, callouts, tables, and the `elma-map` code block.

## Features
### 1. Browse and search
Folder tree by note type; full-text search; filters by `type`, `continent`, `culture`, year; backlinks; "links to notes not yet written" (as `vault.py missing`).

### 2. Entry view
Port Elma Entry: infobox grouped by note type, age at death, `image` and `caption` (Google Drive share links turned into direct image URLs, or vault images), `epigraph` and `epigraph-source`, `gallery` grid at the end, `music` in a docked player (vault MP3s natively; YouTube, Spotify, SoundCloud, Apple Music, Drive as embeds).

### 3. Maps
Port Elma Map: the five maps and their layers, pinch-zoom and pan, markers from `map-location` (continental) and `world-location` (world), tap a province for its CSV row, period colouring by year (view), ruler in km from `scale`, search and filter markers. **Place on map:** long-press → pick a note → write `map-location` (and an empty `continent`), as "Place note here…" does. (Milestone 6 also brought over moving and removing a marker, and "Create province note"; the map opens on the layer and colouring the PC last showed, from the plugin's `data.json`, and then remembers the phone's own.)

### 4. Questions and drafts
List every open `- [ ]` question in `Questions/` with its `ANSWER =` field to fill in place; list drafts with their status and a Decision box. Filled answers and decisions are counted on the home screen next to the "Process answers" hand-off.

### 5. Editing
- **Markdown editor:** CodeMirror 6, `[[` autocomplete from note titles, YAML highlighting.
- **Property forms:** fields generated from the note type's template, every property kept even when empty; link fields with a note picker; dated lists (`"[[Lakujen Empire]] (853–883)"`, `"500000 (900)"`) as rows of value + from + to.
- **New note from template:** choose a type; the app copies the template from the folder pairs in Templater's `data.json`, fills `tp.date.now`, and saves to `Canon/<Type>/<Title>.md`. (The pairs are read from the vault's `.obsidian/plugins/templater-obsidian/data.json`, with the copy in `reference/` as a stand-in.)
- **Entry commands:** set or remove image, add music link, add gallery picture (links and vault files; picking a file from the phone copies it into the vault: music into `Music/`, pictures into `Images/`).

### 6. Claude hand-offs
Each button syncs first, then sends a ready request to the Claude app through Android's share sheet, naming the repository and the note, for example: *In kaanyusufcotuk/elma, check `Canon/People/Clara.md` (edit skill).* Cloud sessions commit to their own `claude/…` branch; a **Claude results** screen lists Claude's open pull requests on `elma` with their changed files, to merge or close from the phone, after which Sync pulls them.

### 7. Look
Elma theme colours, fonts and callout styles carried over from `theme.css`.

## Milestones
1. **Repository and build:** `elma-app` repo, Capacitor project, GitHub Actions workflow that builds a signed APK on a version tag and attaches it to a release.
2. **Sync and reading:** token setup, shallow clone, Sync, browse, search, Markdown rendering.
3. **Entry view.**
4. **Questions, drafts and Claude hand-offs,** including the Claude results screen.
5. **Editing:** editor, property forms, templates, Entry commands.
6. **Maps,** including place on map.

## What the author does
- Create the `elma-app` repository on GitHub: **private**, initialised with a README so it has a `main` branch a cloud session can clone.
- Make sure the Claude GitHub connection can see `elma-app` (claude.ai → Code → choose the repository).
- Create the fine-grained token and enter it in the app (Claude never handles it).
- Create the APK signing key and add it to `elma-app` as Actions secrets (Claude provides the steps).
- Allow installing apps from the browser on the phone, then install each release's APK.

## Open points
- **Vault access from cloud sessions:** a session on `elma-app` clones only that repository. Its `reference/` folder holds copies of what the app ports or reads (the three Elma plugins' `main.js` and `styles.css`, `theme.css`, Templater's `data.json`, `Templates/`, one map folder, a handful of notes as test fixtures), refreshed when the plugins change. `elma-app` stays private for that reason.
- **Map colouring on the phone:** view only in the plan; painting provinces could come later.
- **Share sheet to the Claude app:** milestone 4 sends each request straight to the Claude app (package `com.anthropic.claude`) with Android's share intent, or through the share sheet if that app is not found, and always shows the request with a Copy button. Still to learn on the phone: whether a shared request opens a Code session on `elma` or only a chat; if only a chat, the author pastes the copied request into a Code session.
- **Questionnaires** (`Questions/Questionnaires/`) are not listed by the Questions screen yet, which lists the `- [ ]` questions in `Questions/*.md` as `vault.py questions` does.
