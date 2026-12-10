// Maps: the vault's map notes (each with an elma-map block), and one map on the
// whole screen.
import fallbackView from "../../reference/plugins/elma-harita/data.json?raw";
import { backLink, h, notice } from "../dom.ts";
import { noteHref } from "../links.ts";
import { vault } from "../state.ts";
import { MAP_PLUGIN_CONFIG, mapBlock, mapsOf, markersOf, parseConfig, savedView } from "../maps/model.ts";
import { MapView } from "../maps/view.ts";

export const mapHref = (path: string): string => `#/map?${new URLSearchParams({ p: path })}`;

export async function mapsScreen(): Promise<HTMLElement> {
  const index = await vault();
  const screen = h("main", { class: "elma-screen elma-maps" }, backLink(), h("h1", { class: "elma-page-title" }, "Maps"));
  if (!index) {
    screen.append(notice("No vault yet", h("p", {}, h("a", { href: "#/sync" }, "Open Sync →"))));
    return screen;
  }
  const maps = mapsOf(index);
  if (!maps.length) {
    screen.append(h("p", { class: "elma-empty" }, "No map notes (with an elma-map block) in the vault."));
    return screen;
  }
  screen.append(
    h("p", { class: "elma-lede" }, "Pinch to zoom, tap a province for its details, long-press to place a note."),
    h(
      "ul",
      { class: "elma-note-list" },
      ...maps.map((m) => {
        const n = markersOf(index, m.config).length;
        return h(
          "li",
          {},
          h(
            "a",
            { class: "elma-note-row", href: mapHref(m.note.path) },
            h("span", { class: "elma-note-row-title" }, m.note.title),
            h("span", { class: "elma-note-row-meta" }, `${Object.keys(m.config.layers).join(" · ")} · ${n} note${n === 1 ? "" : "s"} placed`),
          ),
        );
      }),
    ),
  );
  return screen;
}

export async function mapScreen(params: URLSearchParams): Promise<HTMLElement> {
  const index = await vault();
  const path = params.get("p") ?? "";
  const note = index?.byPath(path);
  const block = note ? mapBlock(note.body) : null;
  if (!index || !note || !block) {
    return h("main", { class: "elma-screen" }, h("a", { class: "elma-back", href: "#/maps" }, "← Maps"), notice("Map not found", h("p", {}, path)));
  }
  const config = parseConfig(block);
  const pluginData = index.allFiles.includes(MAP_PLUGIN_CONFIG) ? await index.source.readText(MAP_PLUGIN_CONFIG) : fallbackView;
  const view = new MapView(index, note, config, savedView(pluginData, config.continent || note.path));
  view.setReload(() => vault());
  const screen = h("main", { class: "elma-map-screen" });
  try {
    await view.load();
    screen.append(view.el);
  } catch (e) {
    screen.append(h("div", { class: "elma-screen" }, h("a", { class: "elma-back", href: noteHref(path) }, "← Note"), notice("The map could not load", h("p", {}, (e as Error).message))));
  }
  return screen;
}
