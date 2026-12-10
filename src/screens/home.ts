import { h } from "../dom";
import { href } from "../router";
import { SECTIONS } from "../sections";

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
    h("p", { class: "elma-colophon" }, "No vault yet. Sync arrives in milestone 2."),
  );
}

function toRoman(n: number): string {
  return ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][n - 1] ?? String(n);
}
