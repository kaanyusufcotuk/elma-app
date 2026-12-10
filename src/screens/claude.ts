// Claude: hand-offs to the Claude app, and Claude results, the open pull
// requests Claude's cloud sessions made on the vault, to merge or close.
import { backLink, h, notice } from "../dom.ts";
import { REPO } from "../config.ts";
import { isNative } from "../git/native.ts";
import { vault } from "../state.ts";
import { pending } from "../vault/questions.ts";
import { processAnswers, status } from "../claude/handoff.ts";
import { handOffButton } from "../claude/send.ts";

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

async function resultsList(): Promise<HTMLElement> {
  if (!isNative()) return notice("On the phone only", h("p", {}, "Claude's pull requests are read from GitHub with the token, in the Android app."));
  const svc = await import("../git/service.ts");
  if (!(await svc.hasToken())) return notice("No token", h("p", {}, h("a", { href: "#/sync" }, "Set up Sync →"), " to see Claude's results."));
  const { listResults } = await import("../claude/results.ts");
  const prs = await listResults();
  if (!prs.length) return h("p", { class: "elma-empty" }, `No open pull requests from Claude on ${REPO}.`);
  return h(
    "ul",
    { class: "elma-note-list" },
    ...prs.map((pr) =>
      h(
        "li",
        {},
        h(
          "a",
          { class: "elma-note-row", href: `#/pr?n=${pr.number}` },
          h("span", { class: "elma-note-row-title" }, pr.title),
          h("span", { class: "elma-note-row-meta" }, `#${pr.number} · ${pr.head.ref} · ${when(pr.created_at)}${pr.draft ? " · draft" : ""}`),
        ),
      ),
    ),
  );
}

export async function claudeScreen(): Promise<HTMLElement> {
  const index = await vault();
  const screen = h("main", { class: "elma-screen elma-claude" }, backLink(), h("h1", { class: "elma-page-title" }, "Claude"));
  screen.append(
    h("p", { class: "elma-lede" }, "Each hand-off syncs first, then sends a ready request to the Claude app. Notes have their own: Check, Link, Image prompt."),
  );
  const p = index ? pending(index) : null;
  const ready = p ? p.answered + p.decided : 0;
  screen.append(handOffButton(processAnswers(), ready ? ` (${ready})` : ""), handOffButton(status()));

  screen.append(h("h2", { class: "elma-section-title" }, "Claude results"));
  const results = h("div", {}, h("p", { class: "elma-progress-text" }, "Reading Claude's pull requests…"));
  screen.append(results);
  resultsList()
    .then((el) => results.replaceChildren(el))
    .catch((e: Error) => results.replaceChildren(notice("Could not read the pull requests", h("p", {}, e.message))));
  return screen;
}
