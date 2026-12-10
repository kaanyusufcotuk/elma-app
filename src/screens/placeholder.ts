import { h } from "../dom.ts";
import { href } from "../router.ts";
import type { Section } from "../sections.ts";

export function placeholderScreen(section: Section): HTMLElement {
  return h(
    "main",
    { class: "elma-screen" },
    h("a", { class: "elma-back", href: href("/") }, "← Contents"),
    h("h1", { class: "elma-page-title" }, section.title),
    h("p", { class: "elma-lede" }, section.summary),
    h(
      "div",
      { class: "elma-notice" },
      h("p", { class: "elma-notice-title" }, "Not yet written"),
      h("p", {}, `This section arrives in milestone ${section.milestone ?? "?"}.`),
    ),
  );
}
