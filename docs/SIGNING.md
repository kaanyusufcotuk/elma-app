# Signing releases

Android installs an app update only if it is signed with the same key as the installed app. The **Release** workflow (`.github/workflows/release.yml`) signs every `v*` release with one key kept in the repository's GitHub Actions secrets:

| Secret | Holds |
|---|---|
| `ELMA_KEYSTORE_BASE64` | The keystore file (PKCS12), base64-encoded |
| `ELMA_KEYSTORE_PASSWORD` | The keystore's password |
| `ELMA_KEY_ALIAS` | The key's name inside the keystore, for example `elma` |
| `ELMA_KEY_PASSWORD` | The key's password; for a PKCS12 keystore it is the same as the keystore password |

If any of them is missing, the Release workflow stops at its first step with an error naming the missing secrets. The keystore and passwords never go into the repository (`.gitignore` blocks `*.keystore`, `*.jks`, `*.p12`), and the workflows give the secrets only to the steps that sign.

**If the key is lost**, nothing is exposed, but the next release cannot update the installed app: uninstall Elma and install the new release, then let it clone the vault again (sync any phone changes first). For an app with one user this is an inconvenience, not a disaster; still, keep a backup of the keystore and its password if you can.

**If the key leaks** together with its password, someone could sign an app that Android would accept as an update to Elma, but only on a phone where they could also get you to install it. Replace the key (create a new one, overwrite the secrets, reinstall).

## Creating the key without installing anything on the PC

A key is normally made with `keytool`, which comes with Java. The PC has no Java and should not need it. The author weighed these options and chose **A** (2026-12-10); its steps are at the end.

### A. A one-off manual workflow that makes the key and hands it to you as a download (chosen)

1. You choose a password and add three secrets by hand in the GitHub website: `ELMA_KEYSTORE_PASSWORD`, `ELMA_KEY_PASSWORD` (the same password), `ELMA_KEY_ALIAS` (`elma`).
2. You run a workflow **Create signing key** (Actions → Run workflow). On GitHub's runner it makes the keystore with that password, and uploads it, base64-encoded, as an artifact kept for **one day**. It refuses to run if `ELMA_KEYSTORE_BASE64` already exists, so it can never replace a key in use.
3. You download the artifact (a small text file), copy its contents into a fourth secret, `ELMA_KEYSTORE_BASE64`, keep the downloaded file as your backup, and delete the run.

- *Risks:* the keystore sits in the run's artifacts for at most a day, visible to anyone with read access to this private repository (only you). It is encrypted with your password, which is never in the artifact or the logs, so the file alone cannot sign anything. The runner is a GitHub-hosted machine discarded after the run.
- *Effort:* add three secrets, click Run, copy one text file into one secret. Notepad is enough.
- *Backup:* yes, the downloaded file (keep it with the password in a password manager or a safe place).

### B. The same workflow, writing the secret itself with a temporary token

As A, but instead of uploading the keystore, the workflow saves `ELMA_KEYSTORE_BASE64` directly with a fine-grained token you create for the occasion (repository `elma-app` only, permission *Secrets: read and write*), stored as a temporary secret and deleted afterwards.

- *Risks:* the keystore never leaves GitHub, but you create a token that can change this repository's secrets; if you forget to delete it, it stays usable until it expires. GitHub never shows a secret again, so there is **no backup**: if the secret is lost, the key is lost.
- *Effort:* more steps than A (create the token, add it, delete it afterwards), no copying.

### C. Google Cloud Shell in the browser

Cloud Shell (shell.cloud.google.com) is a Linux machine in the browser with Java preinstalled. You would run one `keytool` command there, download the keystore, and turn it into base64 with one more command.

- *Risks:* the keystore stays in your Cloud Shell home folder until you delete it; needs a Google account and Cloud Shell's terms; more command-line work for you.
- *Effort:* typing commands into a terminal; nothing installed on the PC.

### Not recommended

- **A Claude session makes the key:** the password and key would pass through the session and its transcript. Like the GitHub token, the signing key is yours alone to handle.
- **A new key for every release:** every update would need an uninstall and a fresh clone.
- **Termux or a key app on the phone:** possible, but installs tools on the phone and the file still has to reach GitHub.

## Steps (option A)

Everything is done in the GitHub website, on the PC or the phone. Do it once, after this pull request is merged into `main` (the **Create signing key** workflow can only be started from `main`).

### 1. Choose the password and add three secrets
1. Choose a password of **at least 12 characters** and save it in your password manager (or write it down somewhere safe) as *Elma signing key password*. Releases need it for as long as Elma exists.
2. Open `https://github.com/kaanyusufcotuk/elma-app/settings/secrets/actions` (repository **Settings → Secrets and variables → Actions**).
3. Click **New repository secret** three times and add:

   | Name | Secret |
   |---|---|
   | `ELMA_KEYSTORE_PASSWORD` | the password |
   | `ELMA_KEY_PASSWORD` | the **same** password |
   | `ELMA_KEY_ALIAS` | `elma` |

   Type the names exactly; paste the password without spaces or line breaks before or after it.

### 2. Run the workflow
1. Open `https://github.com/kaanyusufcotuk/elma-app/actions/workflows/create-signing-key.yml`.
2. Click **Run workflow → Run workflow** (branch `main`). Wait about a minute and open the run.
3. If it fails, its message says what to fix (a missing secret, different passwords, a short password, or a key that already exists); fix it and run again.

### 3. Store the key
1. In the finished run's summary, under **Artifacts**, download **`elma-release-keystore.base64.txt`** (it is kept for one day).
2. Open it in Notepad, select everything (**Ctrl+A**) and copy (**Ctrl+C**).
3. Back in **Settings → Secrets and variables → Actions**, add a fourth secret: name `ELMA_KEYSTORE_BASE64`, secret: paste (**Ctrl+V**).
4. Keep the downloaded file as your **backup** (for example next to the password in your password manager, or in a private cloud folder). It is useless without the password, but keep the two apart from anything public.
5. Delete the run: on the run's page, **⋯ → Delete workflow run**. This removes the artifact too.

The summary also shows the key's **SHA-256 fingerprint**. It is public; you can keep it to recognise your releases.

### 4. Make a release
Tag `main` with a version and push the tag. Without anything installed, the GitHub website can do it: **Releases → Draft a new release → Choose a tag**, type for example `v0.1.0`, **Create new tag: v0.1.0 on publish**, target `main`, then **Publish release**. Publishing creates the tag, which starts the **Release** workflow; it signs the APK and adds it to that release (a few minutes). Each release needs a higher version than the last.

The workflow attaches the APK to the release you published; if a tag is pushed without a release (for example by a Claude session you asked to release), it creates the release itself. If the signing secrets are missing, the run fails with a message naming them.

### Replacing the key
Only if the key is lost or leaked: delete `ELMA_KEYSTORE_BASE64` (and change the password secrets if the password leaked), repeat steps 1–3, publish a new release, and on the phone uninstall Elma before installing it.
