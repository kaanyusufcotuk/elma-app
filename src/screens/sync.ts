// Sync: the token, the first clone, and Sync itself (commit → pull with
// rebase → push, as Elma Sync on the PC), with what the last sync said.
import { h, notice } from "../dom.ts";
import { BRANCH, NEW_TOKEN_URL, REPO } from "../config.ts";
import { isNative, type NativeProgress } from "../git/native.ts";
import { lastSync, reloadVault, setLastSync, vaultExists, type LastSync } from "../state.ts";
import { cloneLogText, endCloneLog, logLine, readCloneLog, startCloneLog, type CloneLog } from "../git/clone-log.ts";

type Service = typeof import("../git/service.ts");
const service = (): Promise<Service> => import("../git/service.ts");

const MB = (n: number): string => `${(n / 1048576).toFixed(1)} MB`;

function describeProgress(p: NativeProgress): { text: string; ratio: number | null } {
  switch (p.phase) {
    case "connecting":
      return { text: "Connecting to GitHub: reading the repository's branches…", ratio: null };
    case "requesting":
      return { text: "Asking GitHub for the vault; GitHub prepares it first…", ratio: null };
    case "downloading":
      return { text: `Downloading the vault: ${MB(p.done)}${p.total > 0 ? ` of ${MB(p.total)}` : ""}`, ratio: p.total > 0 ? p.done / p.total : null };
    case "unpacking":
      return { text: p.total ? `Unpacking: ${p.done} of ${p.total} objects` : "Unpacking…", ratio: p.total ? p.done / p.total : null };
    case "writing":
      return { text: `Writing files: ${p.done}`, ratio: null };
    default:
      return { text: p.phase, ratio: null };
  }
}

/** The clone log, to read and copy (also after a clone that did not finish). */
function cloneLogView(log: CloneLog, open = false): HTMLElement {
  const text = cloneLogText(log);
  const copy = h("button", { type: "button", class: "elma-link-button" }, "Copy the log");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Copy failed: select the text";
    }
  });
  return h("details", { class: "elma-handoff-request", open }, h("summary", {}, "Clone log"), h("pre", { class: "elma-clone-log" }, text), copy);
}

function progressView(): { el: HTMLElement; set: (text: string, ratio?: number | null) => void; detail: (text: string) => void; stop: () => void } {
  const bar = h("progress", { class: "elma-progress" });
  const text = h("p", { class: "elma-progress-text", role: "status", "aria-live": "polite" }, "");
  const detail = h("p", { class: "elma-progress-text is-detail" }, "");
  // Seconds in the current step, so a slow step is told from a stuck one.
  let since = Date.now();
  let label = "";
  const tick = (): void => {
    const s = Math.round((Date.now() - since) / 1000);
    text.textContent = s >= 3 ? `${label} (${s} s)` : label;
  };
  const timer = window.setInterval(tick, 1000);
  return {
    el: h("div", { class: "elma-progress-box" }, bar, text, detail),
    set: (t, ratio) => {
      if (t.replace(/:.*$/, "") !== label.replace(/:.*$/, "")) since = Date.now();
      label = t;
      tick();
      if (ratio === null || ratio === undefined) bar.removeAttribute("value");
      else bar.value = Math.max(0, Math.min(1, ratio));
    },
    detail: (t) => {
      detail.textContent = t;
    },
    stop: () => window.clearInterval(timer),
  };
}

function when(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function lastSyncView(s: LastSync | null): HTMLElement | null {
  if (!s) return null;
  return h(
    "div",
    { class: `elma-notice ${s.ok ? "" : "is-error"}` },
    h("p", { class: "elma-notice-title" }, `${s.ok ? "Last sync" : "Sync stopped"} · ${when(s.at)}`),
    h("p", {}, s.message),
    s.conflicts?.length
      ? h("ul", { class: "elma-conflicts" }, ...s.conflicts.map((f) => h("li", {}, h("code", {}, f))))
      : null,
  );
}

function button(label: string, attrs: Record<string, string | boolean> = {}): HTMLButtonElement {
  return h("button", { type: "button", class: "elma-button", ...attrs }, label);
}

/** The first visit: how to make the token, and where to enter it. */
function tokenForm(onSaved: () => void, native: boolean): HTMLElement {
  const input = h("input", {
    type: "password",
    name: "token",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    placeholder: "github_pat_…",
    "aria-label": "GitHub token",
    disabled: !native,
  });
  const save = h("button", { type: "submit", class: "elma-button is-primary", disabled: !native }, "Save token");
  const message = h("div", {});
  const form = h(
    "form",
    { class: "elma-token-form" },
    h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, "Token"), input),
    save,
    message,
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = input.value.trim();
    if (!token) return;
    save.disabled = true;
    message.replaceChildren(h("p", { class: "elma-progress-text" }, "Checking the token with GitHub…"));
    try {
      const account = await (await service()).saveToken(token);
      input.value = "";
      if (!account.canPush) {
        message.replaceChildren(notice("Read only", h("p", {}, `The token can read ${REPO} but not write to it. Give it Contents: Read and write, then enter it again.`)));
      }
      onSaved();
    } catch (err) {
      message.replaceChildren(notice("Token not saved", h("p", {}, (err as Error).message)));
    } finally {
      save.disabled = false;
    }
  });

  return h(
    "section",
    { class: "elma-setup" },
    h("h2", { class: "elma-section-title" }, "Connect to GitHub"),
    h("p", {}, `The app syncs with ${REPO} using a fine-grained token that you make on GitHub. It is kept in the phone's Android Keystore and is never shown again.`),
    h(
      "ol",
      { class: "elma-steps" },
      h("li", {}, "Open ", h("a", { href: NEW_TOKEN_URL, target: "_blank", rel: "noopener" }, "GitHub → Fine-grained tokens → Generate new token"), "."),
      h("li", {}, "Name it, for example, ", h("em", {}, "Elma phone"), ", and choose an expiration."),
      h("li", {}, "Repository access: ", h("strong", {}, "Only select repositories"), " → ", h("code", {}, REPO.split("/")[1]!), "."),
      h("li", {}, "Repository permissions: ", h("strong", {}, "Contents: Read and write"), " and ", h("strong", {}, "Pull requests: Read and write"), "."),
      h("li", {}, "Generate the token, copy it, and paste it here."),
    ),
    form,
    native ? null : notice("On the phone only", h("p", {}, "This browser shows the sample vault; the token and Sync work in the Android app.")),
  );
}

export async function syncScreen(): Promise<HTMLElement> {
  const screen = h("main", { class: "elma-screen elma-sync" }, h("a", { class: "elma-back", href: "#/" }, "← Contents"), h("h1", { class: "elma-page-title" }, "Sync"));
  const body = h("div", {});
  screen.append(body);
  const native = isNative();

  const draw = async (): Promise<void> => {
    const svc = native ? await service() : null;
    const hasToken = svc ? await svc.hasToken() : false;
    const hasVault = native && (await vaultExists());
    body.replaceChildren();

    if (!hasToken) {
      body.append(tokenForm(() => void draw(), native));
      return;
    }

    // The account the token belongs to (checked again each visit: tokens expire).
    const who = h("p", { class: "elma-account" }, "Checking the token…");
    svc!
      .account()
      .then((a) => {
        who.replaceChildren(
          "Signed in to GitHub as ",
          h("strong", {}, a.login),
          `. Commits from the phone: ${a.identity.name} <${a.identity.email}>.`,
          a.canPush ? "" : " The token cannot write to the repository.",
        );
      })
      .catch((e: Error) => who.replaceChildren(h("span", { class: "elma-error" }, e.message)));

    if (!hasVault) {
      const progress = progressView();
      const start = button("Clone the vault", { class: "elma-button is-primary" });
      const out = h("div", {});
      start.addEventListener("click", async () => {
        start.disabled = true;
        out.replaceChildren(progress.el);
        progress.set("Starting…");
        startCloneLog();
        let lastPhase = "";
        const listener = await svc!.onProgress((p) => {
          if (p.operation !== "clone") return;
          if (p.phase === "server") {
            progress.detail(`GitHub: ${p.message ?? ""}`);
            logLine(`GitHub: ${p.message ?? ""}`, true);
            return;
          }
          const d = describeProgress(p);
          progress.set(d.text, d.ratio);
          if (p.phase !== lastPhase) {
            lastPhase = p.phase;
            logLine(d.text);
          }
        });
        try {
          const res = await svc!.cloneVault();
          endCloneLog(true, `Done: ${res.files} files.`);
          setLastSync({ at: new Date().toISOString(), ok: true, message: `Cloned the vault: ${res.files} files.` });
          reloadVault();
          await draw();
        } catch (e) {
          endCloneLog(false, `Failed: ${(e as Error).message}`);
          out.replaceChildren(notice("Clone failed", h("p", {}, (e as Error).message), h("p", {}, "Nothing was kept; try again.")), cloneLogView(readCloneLog()!, true));
          start.disabled = false;
        } finally {
          progress.stop();
          await listener.remove();
        }
      });
      // A clone that was running when the app closed (or crashed) left its log.
      const previous = readCloneLog();
      if (previous?.state === "running") {
        out.append(
          notice("The last clone did not finish", h("p", {}, `It stopped at: ${previous.lines[previous.lines.length - 1]?.slice(10) ?? "the start"}. The app may have been closed or run out of memory.`)),
          cloneLogView(previous),
        );
      } else if (previous?.state === "failed") {
        out.append(cloneLogView(previous));
      }
      body.append(
        who,
        h("p", {}, `The vault is not on this phone yet. Cloning downloads ${REPO} (branch ${BRANCH}) without its history: about 150 MB, mostly map images. Use Wi-Fi.`),
        start,
        out,
      );
      body.append(accountActions(svc!, draw, false));
      return;
    }

    const syncButton = button("Sync now", { class: "elma-button is-primary elma-sync-button" });
    const status = h("div", {});
    const showStatus = (): void => {
      const last = lastSync();
      status.replaceChildren(...[lastSyncView(last), last?.conflicts?.length ? conflictActions(svc!, showStatus) : null].filter((x): x is HTMLElement => x !== null));
    };
    showStatus();
    syncButton.addEventListener("click", async () => {
      syncButton.disabled = true;
      syncButton.textContent = "Syncing…";
      const progress = progressView();
      progress.set("Committing, pulling and pushing…");
      status.replaceChildren(progress.el);
      try {
        const result = await svc!.syncNow();
        const { describeResult } = await import("../git/sync.ts");
        setLastSync({ at: new Date().toISOString(), ok: true, message: describeResult(result) });
        if (result.pulled || result.committed) reloadVault();
      } catch (e) {
        const err = e as { step?: string; message: string; conflicts?: string[] };
        setLastSync({
          at: new Date().toISOString(),
          ok: false,
          message: err.step ? `Stopped ${err.step}: ${err.message}` : err.message,
          conflicts: err.conflicts,
        });
      } finally {
        showStatus();
        syncButton.disabled = false;
        syncButton.textContent = "Sync now";
      }
    });
    body.append(
      who,
      h("p", {}, `Sync commits what changed on the phone, pulls ${REPO} with rebase, then pushes — as Elma Sync does on the PC. On a conflict it stops, keeps your commit on the phone and pushes nothing.`),
      syncButton,
      status,
      accountActions(svc!, draw, true),
    );
  };

  await draw();
  return screen;
}

/**
 * After a conflict (the author's choice): send the phone's commits to a side
 * branch on GitHub, then ask Claude to merge it. The phone returns to GitHub's main.
 */
function conflictActions(svc: Service, redraw: () => void): HTMLElement {
  const send = button("Send my changes to a branch for Claude", { class: "elma-button is-primary" });
  const out = h("div", { role: "status" });
  send.addEventListener("click", async () => {
    if (!confirm("Push the phone's changes to a new branch on GitHub (not main) for Claude to merge? The phone then returns to GitHub's main; your changes come back once Claude has merged them.")) return;
    send.disabled = true;
    out.replaceChildren(h("p", { class: "elma-progress-text" }, "Pushing to a side branch…"));
    try {
      const r = await svc.sendConflictToBranch();
      setLastSync({ at: new Date().toISOString(), ok: true, message: `Your changes (${r.commits} commit${r.commits === 1 ? "" : "s"}) are on GitHub in the branch ${r.branch}. The phone is back on GitHub's main.` });
      reloadVault();
      redraw();
      const { mergeConflict } = await import("../claude/handoff.ts");
      const { handOffButton } = await import("../claude/send.ts");
      out.replaceChildren(handOffButton(mergeConflict(r.branch, r.files)));
    } catch (e) {
      out.replaceChildren(notice("Not sent", h("p", {}, (e as Error).message)));
      send.disabled = false;
    }
  });
  return h("div", { class: "elma-conflict-actions" }, h("p", {}, "The PC and Claude cannot see a commit that stays on the phone. Send it to a side branch; Claude merges it into main without discarding anyone's work."), send, out);
}

/** Replacing or removing the token, and removing the clone from the phone. */
function accountActions(svc: Service, redraw: () => Promise<void>, hasVault: boolean): HTMLElement {
  const remove = button("Remove token");
  remove.addEventListener("click", async () => {
    if (!confirm("Remove the GitHub token from this phone? The vault stays; Sync needs a token again.")) return;
    await svc.removeToken();
    await redraw();
  });
  const actions = h("div", { class: "elma-actions" }, remove);
  if (hasVault) {
    const del = button("Delete the vault from this phone", { class: "elma-button is-danger" });
    del.addEventListener("click", async () => {
      if (!confirm("Delete the vault from this phone? Changes not yet synced are lost. It can be cloned again from GitHub.")) return;
      del.disabled = true;
      await svc.removeVault();
      reloadVault();
      await redraw();
    });
    actions.append(del);
  }
  return h("details", { class: "elma-more" }, h("summary", {}, "Token and storage"), actions);
}
