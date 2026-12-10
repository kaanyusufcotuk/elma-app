# Installing Elma on an Android phone

Elma is not in the Play Store. Its APK (the Android app file) is built by GitHub Actions and installed by downloading it on the phone. Everything below is done **on the phone**; the PC is not needed.

There are two kinds of APK:

| | Release APK | Debug APK |
|---|---|---|
| Where | A GitHub **Release** (`v1.2.3` tags) | A **workflow artifact** of a Build run (every pull request and every push to `main`) |
| Name on the phone | **Elma** | **Elma debug** (a separate app; it never replaces Elma) |
| Signed with | The Elma key (`docs/SIGNING.md`) | A temporary key made by each run |
| Updates | Installs over the previous release and keeps its data | Each build has a different key: uninstall *Elma debug* before installing a newer one |
| Use it for | Every day | Trying a pull request before merging it |

The repository is private, so the browser must be **signed in to GitHub** (github.com in Chrome or another browser; the GitHub mobile app does not download these files).

## 1. Allow installs from the browser (once)

Android asks for this the first time you open a downloaded APK:

1. Open the downloaded APK (step 2 or 3).
2. Android says *"For your security, your phone is not allowed to install unknown apps from this source."* Tap **Settings**.
3. Turn on **Allow from this source** for the browser you used (for example Chrome), then go back.
4. Tap **Install**.

If no prompt appears, set it by hand: **Settings → Apps → Special app access → Install unknown apps → (your browser) → Allow from this source.** (On some phones: *Settings → Security → Install unknown apps*.) You can turn it off again after installing.

## 2. Install a release (the usual way)

1. On the phone, open `https://github.com/kaanyusufcotuk/elma-app/releases`.
2. Under the newest release, open **Assets** and tap **`elma-<version>.apk`**.
3. When the download finishes, tap **Open** (or open it from the browser's Downloads).
4. Tap **Install**, then **Open**.

A newer release installs over the old one (**Update**), keeping the vault and the GitHub token on the phone.

If Google Play Protect warns that the app is from an unknown developer, choose **More details → Install anyway**. It warns because the app is not from the Play Store; the APK is the one built from this repository.

## 3. Install a debug build from a workflow artifact

1. On the phone, open the pull request (or `https://github.com/kaanyusufcotuk/elma-app/actions`) and open the **Build** run (on a pull request: **Checks → Build → Summary**).
2. At the bottom of the run's summary, under **Artifacts**, tap **`elma-debug-<commit>.apk`**.
3. Open the download and **Install**, as above.

Artifacts are kept for 30 days. Because each run signs with its own temporary key, Android refuses to install a newer debug build over an older one (*"App not installed as package conflicts with an existing package"*): long-press **Elma debug → App info → Uninstall**, then install the new one. This never touches the release app *Elma*.

## Troubleshooting

- **"App not installed"** when updating **Elma**: the APK was signed with a different key than the installed app. This happens only if the signing key was replaced; uninstall Elma and install again (the vault is cloned again from GitHub; first sync any changes made on the phone).
- **"There was a problem parsing the package"**: the download is incomplete; download it again.
- **Nothing happens when tapping the download**: open the browser's **Downloads**, or the phone's **Files → Downloads**, and tap the `.apk` there.
