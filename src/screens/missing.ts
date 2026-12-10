// Links to notes not yet written (as `vault.py missing`): the whole list, most
// linked first, or one name and the notes that link to it.
import { h, notice } from "../dom.ts";
import { missingHref, noteHref } from "../links.ts";
import { vault } from "../state.ts";

export async function missingScreen(params: URLSearchParams): Promise<HTMLElement> {
  const index = await vault();
  const name = params.get("n");
  const screen = h("main", { class: "elma-screen elma-missing" }, h("a", { class: "elma-back", href: name ? "#/missing" : "#/browse" }, name ? "← Not yet written" : "← Browse"));
  if (!index) {
    screen.append(notice("No vault yet", h("p", {}, h("a", { href: "#/sync" }, "Open Sync →"))));
    return screen;
  }
  if (name) {
    const from = index.linkingTo(name);
    screen.append(
      h("p", { class: "elma-note-kind" }, "Not yet written"),
      h("h1", { class: "inline-title" }, name),
      h("p", { class: "elma-lede" }, `No note has this name yet. ${from.length === 1 ? "One note links" : `${from.length} notes link`} to it.`),
      index.source.writeText ? h("p", {}, h("a", { class: "elma-button", href: `#/new?${new URLSearchParams({ title: name })}` }, "Write this note")) : "",
      h("ul", { class: "elma-note-list" }, ...from.map((n) => h("li", {}, h("a", { class: "elma-note-row", href: noteHref(n.path) }, h("span", { class: "elma-note-row-title" }, n.title))))),
    );
    return screen;
  }
  const missing = index.missing();
  screen.append(
    h("h1", { class: "elma-page-title" }, "Not yet written"),
    h("p", { class: "elma-lede" }, "Links to notes that do not exist yet, most linked first."),
  );
  if (!missing.length) {
    screen.append(h("p", { class: "elma-empty" }, "Every link resolves."));
    return screen;
  }
  screen.append(
    h(
      "ul",
      { class: "elma-note-list" },
      ...missing.map((m) =>
        h(
          "li",
          {},
          h(
            "a",
            { class: "elma-note-row", href: missingHref(m.name) },
            h("span", { class: "elma-note-row-title" }, m.name),
            h("span", { class: "elma-note-row-meta" }, `${m.count} link${m.count === 1 ? "" : "s"} · from ${m.from.slice(0, 3).map((n) => n.title).join(", ")}${m.from.length > 3 ? "…" : ""}`),
          ),
        ),
      ),
    ),
  );
  return screen;
}
