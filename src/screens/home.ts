import { h } from "../dom.ts";
import { href } from "../router.ts";
import { SECTIONS } from "../sections.ts";
import { lastSync, vault } from "../state.ts";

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
      const last = lastSync();
      const synced = last ? ` · ${last.ok ? "synced" : "sync stopped"} ${new Date(last.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : "";
      colophon.textContent = `${index.notes.length} notes${synced}`;
    })
    .catch((e: Error) => {
      colophon.textContent = `The vault could not be read: ${e.message}`;
    });

  return h(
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
}

function toRoman(n: number): string {
  return ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][n - 1] ?? String(n);
}
