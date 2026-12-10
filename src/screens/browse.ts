// Browse and search: notes by type, full-text search, filters by type,
// continent, culture and year, and the way to links not yet written.
import { backLink, h, notice } from "../dom.ts";
import { noteHref } from "../links.ts";
import { vault } from "../state.ts";
import { typeLabel, typeName, type Filters, type Note, type VaultIndex } from "../vault/index.ts";
import { yearValue } from "../vault/parse.ts";

function filtersFrom(params: URLSearchParams): Filters {
  const year = yearValue(params.get("year") ?? "");
  return {
    type: params.get("type") || undefined,
    continent: params.get("continent") || undefined,
    culture: params.get("culture") || undefined,
    year: year ?? undefined,
  };
}

function noteRow(note: Note, extra?: Node | string): HTMLLIElement {
  const meta = [note.type ? typeName(note.type) : note.area || "Note"];
  const folder = note.path.replace(/\/?[^/]*$/, "");
  if (note.area !== "Canon" && folder && folder !== meta[0]) meta.push(folder);
  return h(
    "li",
    {},
    h(
      "a",
      { class: "elma-note-row", href: noteHref(note.path) },
      h("span", { class: "elma-note-row-title" }, note.title),
      h("span", { class: "elma-note-row-meta" }, meta.join(" · ")),
      extra ? h("span", { class: "elma-note-row-snippet" }, extra) : null,
    ),
  );
}

function select(name: string, label: string, values: string[], current: string | undefined, show: (v: string) => string = (v) => v): HTMLLabelElement {
  const s = h("select", { name }, h("option", { value: "" }, `Any ${label.toLowerCase()}`));
  for (const v of values) s.append(h("option", { value: v, selected: v === current }, show(v)));
  return h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, label), s);
}

function results(index: VaultIndex, query: string, f: Filters): HTMLElement {
  const filtered = Boolean(f.type || f.continent || f.culture || f.year !== undefined);
  if (query.trim()) {
    const hits = index.query(query, f);
    if (!hits.length) return h("p", { class: "elma-empty" }, `Nothing found for “${query.trim()}”.`);
    return h(
      "div",
      {},
      h("p", { class: "elma-count" }, `${hits.length}${hits.length === 60 ? "+" : ""} note${hits.length === 1 ? "" : "s"}`),
      h("ul", { class: "elma-note-list" }, ...hits.map((hit) => noteRow(hit.note, hit.snippet))),
    );
  }
  const notes = filtered ? index.filter(f) : index.notes;
  if (!notes.length) return h("p", { class: "elma-empty" }, "No note matches these filters.");
  const groups = index.groups(notes);
  return h(
    "div",
    {},
    filtered ? h("p", { class: "elma-count" }, `${notes.length} note${notes.length === 1 ? "" : "s"}`) : null,
    ...groups.map((g) =>
      h(
        "details",
        { class: "elma-type-group", open: filtered || groups.length <= 3 },
        h("summary", {}, h("span", { class: "elma-type-group-title" }, g.title), h("span", { class: "elma-type-group-count" }, String(g.notes.length))),
        h("ul", { class: "elma-note-list" }, ...g.notes.map((n) => noteRow(n))),
      ),
    ),
  );
}

export async function browseScreen(params: URLSearchParams): Promise<HTMLElement> {
  const index = await vault();
  const screen = h("main", { class: "elma-screen elma-browse" }, backLink(), h("h1", { class: "elma-page-title" }, "Browse"));
  if (!index) {
    screen.append(notice("No vault yet", h("p", {}, "Set up Sync to bring the vault onto the phone. "), h("p", {}, h("a", { href: "#/sync" }, "Open Sync →"))));
    return screen;
  }

  const facets = index.facets();
  let query = params.get("q") ?? "";
  let f = filtersFrom(params);
  const search = h("input", {
    type: "search",
    name: "q",
    value: query,
    placeholder: `Search ${index.notes.length} notes`,
    autocomplete: "off",
    enterkeyhint: "search",
    "aria-label": "Search the vault",
  });
  const year = h("input", { type: "text", name: "year", value: params.get("year") ?? "", placeholder: "e.g. 883", inputmode: "numeric" });
  const form = h(
    "form",
    { class: "elma-search", role: "search" },
    search,
    h(
      "div",
      { class: "elma-filters" },
      select("type", "Type", facets.types, f.type, (t) => typeLabel(t)),
      select("continent", "Continent", facets.continents, f.continent),
      select("culture", "Culture", facets.cultures, f.culture),
      h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, "Year"), year),
    ),
  );
  const out = h("div", { class: "elma-results" });
  const missingCount = index.missing().length;

  const update = (): void => {
    const data = new FormData(form);
    const next = new URLSearchParams();
    for (const [k, v] of data.entries()) if (typeof v === "string" && v.trim()) next.set(k, v.trim());
    query = next.get("q") ?? "";
    f = filtersFrom(next);
    // The address follows the search without a new history entry or a redraw.
    history.replaceState(null, "", `#/browse${next.size ? `?${next}` : ""}`);
    out.replaceChildren(results(index, query, f));
  };
  let timer: number | undefined;
  search.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(update, 150);
  });
  form.addEventListener("change", update);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    search.blur();
    update();
  });

  out.append(results(index, query, f));
  screen.append(
    form,
    out,
    h("hr", { class: "elma-ornament" }),
    h(
      "p",
      { class: "elma-browse-footer" },
      h("a", { href: "#/missing" }, `Links to notes not yet written (${missingCount})`),
    ),
    index.source.writeText ? h("p", { class: "elma-browse-footer" }, h("a", { class: "elma-button", href: "#/new" }, "+ New note")) : "",
  );
  return screen;
}
