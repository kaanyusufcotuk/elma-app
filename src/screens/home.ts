import { h } from "../dom.ts";
import { href } from "../router.ts";
import { SECTIONS } from "../sections.ts";
import { lastSync, vault } from "../state.ts";
import { pending } from "../vault/questions.ts";

export function homeScreen(): HTMLElement {
  const entries = SECTIONS.map((section, i) =>
    h(
      "li",
      {},
      h(
        "a",
        { class: "elma-entry", href: href(section.path) },
        h("span", { class: "elma-entry-number" }, toRoman(i + 1)),
        h(
          "span",
          { class: "elma-entry-text" },
          h("span", { class: "elma-entry-title" }, section.title),
          h("span", { class: "elma-entry-summary" }, section.summary),
          h("span", { class: "elma-entry-count", "data-count-for": section.path }),
        ),
      ),
    ),
  );

  const colophon = h("p", { class: "elma-colophon" }, " ");
  vault()
    .then((index) => {
      if (!index) {
        colophon.textContent = "No vault on this phone yet. Open Sync to connect to GitHub.";
        return;
      }
      // Waiting for Claude: answers and decisions, next to Questions and to Claude's "Process answers".
      const p = pending(index);
      const ready = p.answered + p.decided;
      const counts: Record<string, string> = {
        "/questions": [p.open && `${p.open} open`, ready && `${ready} to process`].filter(Boolean).join(" · "),
        "/claude": ready ? `Process answers: ${ready} waiting` : "",
      };
      for (const el of screen.querySelectorAll<HTMLElement>("[data-count-for]")) el.textContent = counts[el.dataset.countFor!] ?? "";
      const last = lastSync();
      const synced = last ? ` · ${last.ok ? "synced" : "sync stopped"} ${new Date(last.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : "";
      colophon.textContent = `${index.notes.length} notes${synced}`;
    })
    .catch((e: Error) => {
      colophon.textContent = `The vault could not be read: ${e.message}`;
    });

  const screen = h(
    "main",
    { class: "elma-screen elma-home" },
    h(
      "header",
      { class: "elma-masthead" },
      h("div", { class: "elma-moon", "aria-hidden": "true" }),
      h("h1", { class: "elma-title" }, "Elma"),
      h("p", { class: "elma-subtitle" }, "The encyclopedia of Elma"),
    ),
    h("nav", { "aria-label": "Sections" }, h("ol", { class: "elma-contents" }, ...entries)),
    h("hr", { class: "elma-ornament" }),
    colophon,
  );
  return screen;
}

function toRoman(n: number): string {
  return ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][n - 1] ?? String(n);
}
