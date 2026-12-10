# Elma App — Working Instructions

An Android app (Capacitor) for the author's Elma vault (`kaanyusufcotuk/elma`): it shows the vault as Obsidian shows it with the Elma plugins, edits it, syncs it with GitHub like Elma Sync, and hands Claude work to the Claude app. Refer to its user as **the author**. The plan, with the author's decisions and the milestones, is `docs/PLAN.md`; follow it, and record any change the author decides there.

## Repository
| Path | Contents |
|---|---|
| `docs/PLAN.md` | The plan: decisions, architecture, features, milestones, open points. |
| `reference/` | Read-only copies from the vault, refreshed from the PC when they change. Never edit them; port from them. |
| `reference/plugins/` | Elma Entry, Elma Map (`elma-harita`) and Elma Sync source (`main.js`, `styles.css`), Elma Map's settings, Templater's folder → template pairs. |
| `reference/theme/theme.css` | The Elma Obsidian theme the app's look follows. |
| `reference/vault-CLAUDE.md` | The vault's conventions (properties, dated lists, tables, dates, folders): the app must read and write notes that keep them. |
| `reference/vault.py` | The vault checker; its parsing of notes, questions and drafts is the model for the app's. |
| `reference/vault/` | Sample notes, templates, questions, one map (Monsplana) and one music file, as test fixtures. |

## Rules
- The app works on the real vault at run time through git; `reference/vault/` is only for development and tests.
- Notes the app writes must keep their template: every property stays, even when empty, and empty sections stay. Never reorder or reformat what the app did not change.
- Sync follows Elma Sync's contract: commit as `Vault sync (<date>): …`, pull with rebase, push; on a conflict abort, keep the local commit, push nothing, report the files.
- The GitHub token is entered by the author in the app and kept in the Android Keystore. Never put a token, key or keystore in the repository; signing material lives only in GitHub Actions secrets.
- The interface is in English.
- One cloud session per milestone; each works on its own branch and opens a pull request into `main` for the author to merge.
