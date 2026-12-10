// One of Claude's pull requests: what it says, the files it changes (with
// their diffs), and Merge (squash, then the branch is deleted) or Close.
// After a merge, Sync pulls the change onto the phone.
import { h, notice, rendered } from "../dom.ts";
import { reloadVault, setLastSync, vault } from "../state.ts";
import { isNative } from "../git/native.ts";
import type { ChangedFile, PullDetail } from "../claude/results.ts";

const STATUS: Record<string, string> = { added: "Added", removed: "Deleted", modified: "Changed", renamed: "Renamed", copied: "Copied", changed: "Changed", unchanged: "Unchanged" };

function fileView(f: ChangedFile, patchLines: (p: string) => { kind: string; text: string }[]): HTMLElement {
  const head = h(
    "summary",
    {},
    h("span", { class: "elma-file-name" }, f.filename),
    h("span", { class: "elma-file-meta" }, `${STATUS[f.status] ?? f.status} · +${f.additions} −${f.deletions}`),
  );
  const box = h("details", { class: "elma-file" }, head);
  if (f.previous_filename) box.append(h("p", { class: "elma-file-meta" }, `from ${f.previous_filename}`));
  if (f.patch) {
    const pre = h("pre", { class: "elma-diff" });
    for (const line of patchLines(f.patch)) pre.append(h("span", { class: `is-${line.kind}` }, `${line.text}\n`));
    box.append(pre);
  } else {
    box.append(h("p", { class: "elma-empty" }, "No text diff (a binary file or a large change)."));
  }
  return box;
}

/** The pull request's description, rendered as Markdown; [[links]] resolve against the vault. */
async function description(pr: PullDetail): Promise<HTMLElement | null> {
  if (!pr.body?.trim()) return null;
  const index = await vault();
  if (!index) return h("p", {}, pr.body);
  const { renderMarkdown } = await import("../render/markdown.ts");
  return rendered("div", "markdown-rendered elma-pr-body", renderMarkdown(pr.body, index));
}

export async function prScreen(params: URLSearchParams): Promise<HTMLElement> {
  const n = Number(params.get("n"));
  const back = h("a", { class: "elma-back", href: "#/claude" }, "← Claude");
  const screen = h("main", { class: "elma-screen elma-pr" }, back);
  if (!isNative() || !n) {
    screen.append(notice("On the phone only", h("p", {}, "Pull requests are read from GitHub in the Android app.")));
    return screen;
  }
  const results = await import("../claude/results.ts");
  const { pr, files } = await results.pullDetail(n);
  screen.append(
    h("p", { class: "elma-note-kind" }, `Pull request #${pr.number} · ${pr.head.ref}`),
    h("h1", { class: "inline-title" }, pr.title),
  );
  const body = await description(pr);
  if (body) screen.append(h("details", { class: "elma-properties-box" }, h("summary", {}, "Description"), body));

  screen.append(h("h2", { class: "elma-section-title" }, `${files.length} file${files.length === 1 ? "" : "s"} changed`));
  screen.append(h("div", { class: "elma-files" }, ...files.map((f) => fileView(f, results.patchLines))));

  const out = h("div", { role: "status", "aria-live": "polite" });
  const merge = h("button", { type: "button", class: "elma-button is-primary" }, "Merge");
  const close = h("button", { type: "button", class: "elma-button is-danger" }, "Close without merging");
  const busy = (on: boolean): void => {
    merge.disabled = on;
    close.disabled = on;
  };
  if (pr.mergeable === false) out.append(notice("Cannot merge here", h("p", {}, "GitHub reports a conflict with main. Ask Claude to update the branch, or merge it on github.com.")));
  merge.addEventListener("click", async () => {
    if (!confirm(`Merge “${pr.title}” into main (squashed into one commit) and delete its branch? Then Sync pulls it onto the phone.`)) return;
    busy(true);
    out.replaceChildren(h("p", { class: "elma-progress-text" }, "Merging…"));
    try {
      const { branchDeleted } = await results.mergeResult(pr);
      out.replaceChildren(h("p", { class: "elma-progress-text" }, `Merged${branchDeleted ? " and the branch deleted" : " (the branch could not be deleted)"}. Syncing…`));
      const svc = await import("../git/service.ts");
      const { describeResult } = await import("../git/sync.ts");
      try {
        const r = await svc.syncNow();
        setLastSync({ at: new Date().toISOString(), ok: true, message: describeResult(r) });
        reloadVault(false);
        out.replaceChildren(notice("Merged", h("p", {}, describeResult(r)), h("p", {}, h("a", { href: "#/claude" }, "← Back to Claude's results"))));
      } catch (e) {
        out.replaceChildren(notice("Merged, but Sync stopped", h("p", {}, (e as Error).message), h("p", {}, h("a", { href: "#/sync" }, "Open Sync →"))));
      }
    } catch (e) {
      out.replaceChildren(notice("Not merged", h("p", {}, (e as Error).message)));
      busy(false);
    }
  });
  close.addEventListener("click", async () => {
    if (!confirm(`Close “${pr.title}” without merging? Its branch stays on GitHub; the pull request can be reopened there.`)) return;
    busy(true);
    try {
      await results.closeResult(pr);
      out.replaceChildren(notice("Closed", h("p", {}, "Nothing was merged."), h("p", {}, h("a", { href: "#/claude" }, "← Back to Claude's results"))));
    } catch (e) {
      out.replaceChildren(notice("Not closed", h("p", {}, (e as Error).message)));
      busy(false);
    }
  });
  screen.append(h("div", { class: "elma-actions elma-pr-actions" }, merge, close), out, h("p", {}, h("a", { href: pr.html_url, target: "_blank", rel: "noopener" }, "Open on GitHub ↗")));
  return screen;
}
