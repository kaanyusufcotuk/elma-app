# Elma App

An Android app for the Elma vault: read notes as Obsidian shows them, browse the maps, answer questions and drafts, edit notes, sync with GitHub, and hand vault work to Claude.

See `docs/PLAN.md` for the plan and milestones.

- **Install on the phone:** `docs/INSTALL.md`
- **Signed releases:** `docs/SIGNING.md`

## Stack
Capacitor 9 (Android) + Vite + TypeScript, plain TS components and a small hash router (`src/router.ts`). The look comes from the Elma Obsidian theme, imported as-is from `reference/theme/theme.css`: its Day and Night colours, its fonts, and later its note styles.

| Path | Contents |
|---|---|
| `src/` | The web app: `main.ts`, screens, styles |
| `android/` | The Android project Capacitor generated; the web build is copied into it by `npx cap sync android` |
| `src/git/` | Sync (`sync.ts`, shared with the tests), the native plugin's bridge, isomorphic-git's file system and HTTP client |
| `src/edit/` | Editing: property writes that keep every other line, form fields from templates, dated lists, new notes from templates, Elma Entry's commands |
| `src/maps/` | Elma Map, ported: the elma-map settings, provinces, markers, period colouring and ruler (`model.ts`), and the touch map (`view.ts`) |
| `src/entry/` | Elma Entry, ported: the infobox, image, epigraph, music dock, gallery and image viewer of Canon notes |
| `src/vault/`, `src/render/` | Reading notes: frontmatter, links, the index and search; Markdown rendering with Obsidian's syntax |
| `android/app/src/main/java/…/elma/` | `ElmaNativePlugin` (files, HTTP to files, clone, token), `TokenStore` (Android Keystore), `git/` (streamed shallow clone, pack unpacking: plain Java) |
| `test/` | Node tests: parsing and rendering against `reference/vault/`, sync against a local git server, and the Java clone end to end |
| `.github/workflows/build.yml` | Each pull request and push to `main`: type-check, tests, web build, debug APK as an artifact |
| `.github/workflows/release.yml` | Each `v*` tag: signed release APK attached to a GitHub Release |

## Development (cloud sessions)
Needs Node.js 24. The APK itself is built by GitHub Actions.

```bash
npm ci
npm run build      # type-check and build the web app into dist/
npm run dev        # preview in a browser
npm run sync       # copy dist/ into android/
npm test           # parsing, rendering and sync tests (needs git; the clone test also a JDK)
```

In a browser (`npm run dev`) the app reads the sample notes in `reference/vault/`; Sync works only in the Android app.

## Dependencies
Each one is there for a reason the plan names; nothing else is added without one.

| Package | Why |
|---|---|
| `@capacitor/core`, `@capacitor/android` | The app shell |
| `isomorphic-git` | Git in the WebView: status, commit, fetch, merge (for the rebase), push |
| `buffer` | isomorphic-git needs Node's `Buffer`, which the WebView lacks |
| `js-yaml` | Note properties (frontmatter) |
| `markdown-it` | Rendering notes; Obsidian's syntax is added in `src/render/markdown.ts` |
| `minisearch` | Full-text search |
| `@codemirror/*`, `@lezer/highlight` | The Markdown editor (CodeMirror 6): state, view, commands, language, Markdown and YAML modes, `[[` completion, highlighting with the theme's colours; loaded only when a note is edited |

No Capacitor plugin is used for files, HTTP or the Keystore: the app's own small native plugin does all three (see `docs/PLAN.md`, Architecture).

## Releasing
Tag `main` with `vMAJOR.MINOR.PATCH` (each part 0–99), for example `v0.1.0`, and push the tag; the Release workflow does the rest. Each release needs a higher version than the last, so the phone accepts it as an update.
