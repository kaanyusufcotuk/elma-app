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
| `.github/workflows/build.yml` | Each pull request and push to `main`: type-check, web build, debug APK as an artifact |
| `.github/workflows/release.yml` | Each `v*` tag: signed release APK attached to a GitHub Release |

## Development (cloud sessions)
Needs Node.js 24. The APK itself is built by GitHub Actions.

```bash
npm ci
npm run build      # type-check and build the web app into dist/
npm run dev        # preview in a browser
npm run sync       # copy dist/ into android/
```

## Releasing
Tag `main` with `vMAJOR.MINOR.PATCH` (each part 0–99), for example `v0.1.0`, and push the tag; the Release workflow does the rest. Each release needs a higher version than the last, so the phone accepts it as an update.
