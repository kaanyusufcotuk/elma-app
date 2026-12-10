import { h } from "../dom";
import { href } from "../router";
import type { Section } from "../sections";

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
      h("p", {}, `This section arrives in milestone ${section.milestone}.`),
    ),
  );
}
