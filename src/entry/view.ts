// Drawing the entry header (infobox, epigraph) and the gallery, with Elma
// Entry's class names and styles (src/styles/entry.css, ported from its styles.css).
import { h, rendered } from "../dom.ts";
import { renderInline } from "../render/markdown.ts";
import type { Note, VaultIndex } from "../vault/index.ts";
import { closeDock, play, playingKey } from "./dock.ts";
import { DRIVE_FAILED, type Entry, type Picture } from "./model.ts";
import { showViewer, type ViewerItem } from "./viewer.ts";

/** Sets an <img>'s source, trying each address in turn; `failed` runs when none loads. */
function loadInto(img: HTMLImageElement, sources: string[], failed: () => void): void {
  let tried = 0;
  img.addEventListener("error", () => {
    if (++tried < sources.length) img.src = sources[tried]!;
    else failed();
  });
  img.src = sources[0]!;
}

const missing = (text: string): HTMLElement => h("div", { class: "elma-missing" }, text);

function inline(text: string, index: VaultIndex, note: Note, cls: string, tag: "div" | "span" = "div"): HTMLElement {
  return rendered(tag, cls, renderInline(text, index, note));
}

export function infobox(entry: Entry, note: Note, index: VaultIndex): HTMLElement {
  const box = h("aside", { class: "elma-infobox", "aria-label": "Infobox" });
  box.append(h("div", { class: "elma-infobox-name" }, entry.name));
  if (entry.kind) box.append(inline(entry.kind, index, note, "elma-infobox-kind"));

  // Image: a tap opens the viewer, with a larger copy from Drive when the image comes from there.
  if (entry.image) {
    const pic = entry.image;
    const figure = h("div", { class: "elma-infobox-image" });
    if (pic.error) figure.append(missing(pic.error));
    else {
      const img = h("img", { alt: entry.name, referrerpolicy: "no-referrer", class: "elma-zoomable" });
      loadInto(img, pic.thumb, () => {
        img.remove();
        figure.prepend(missing(pic.drive ? DRIVE_FAILED : "The image did not load."));
      });
      img.addEventListener("click", () => showViewer([{ sources: [...pic.big, img.src], title: entry.name, caption: pic.caption }]));
      figure.append(img);
    }
    if (pic.caption) figure.append(inline(pic.caption, index, note, "elma-caption"));
    box.append(figure);
  }

  // Rows, grouped under headings for the note's type
  if (entry.groups.length) {
    const table = h("table", { class: "elma-infobox-rows" });
    for (const group of entry.groups) {
      if (group.heading) table.append(h("tr", { class: "elma-group" }, h("th", { colspan: "2" }, group.heading)));
      for (const row of group.rows) {
        const td = h("td", {});
        for (const v of row.values) td.append(inline(v, index, note, "elma-value"));
        if (row.note) td.append(h("div", { class: "elma-note" }, row.note));
        table.append(h("tr", {}, h("th", { scope: "row" }, row.label), td));
      }
    }
    box.append(table);
  }

  // Music: a track plays in the dock, which stays while notes change.
  if (entry.music.length) {
    const section = h("div", { class: "elma-infobox-music" }, h("div", { class: "elma-infobox-heading" }, "Music"));
    for (const track of entry.music) {
      const row = h("div", { class: "elma-track" });
      if (track.missing) {
        row.append(missing(`♪ Not found: ${track.title}`));
        section.append(row);
        continue;
      }
      row.dataset.key = track.key ?? "";
      if (track.key && playingKey() === track.key) row.classList.add("is-playing");
      const title = h("a", { class: "elma-track-play", href: track.href ?? "#", "aria-label": track.key ? "Play" : "Open in the browser" },
        `${track.key ? "▸" : "♪"} ${track.title}`);
      if (track.key) {
        title.addEventListener("click", (e) => {
          e.preventDefault();
          if (playingKey() === track.key) closeDock();
          else play(track);
        });
      } else {
        title.setAttribute("target", "_blank");
        title.setAttribute("rel", "noopener");
      }
      const head = h("div", { class: "elma-track-head" }, title);
      if (track.href) head.append(h("a", { class: "elma-track-open", href: track.href, target: "_blank", rel: "noopener", "aria-label": "Open in the browser" }, "↗"));
      row.append(head);
      section.append(row);
    }
    box.append(section);
  }
  return box;
}

export function epigraph(entry: Entry, note: Note, index: VaultIndex): HTMLElement | null {
  if (!entry.epigraph) return null;
  const ep = h("div", { class: "elma-epigraph" });
  ep.append(rendered("div", "elma-epigraph-text", `<p>${renderInline(entry.epigraph.text, index, note)}</p>`));
  if (entry.epigraph.source) ep.append(inline(`— ${entry.epigraph.source}`, index, note, "elma-epigraph-source"));
  return ep;
}

/** The gallery, at the end of the note: a grid of pictures; a tap opens the viewer at that picture. */
export function gallery(entry: Entry): HTMLElement | null {
  if (!entry.gallery.length) return null;
  const grid = h("div", { class: "elma-gallery-grid" });
  const viewable: ViewerItem[] = [];
  for (const item of entry.gallery) {
    const pic: Picture = item.picture;
    const frame = h("div", { class: "elma-gallery-frame" });
    if (pic.error) frame.append(missing(pic.error));
    else {
      const at = viewable.length;
      viewable.push({ sources: pic.big, title: entry.name, caption: item.caption });
      const img = h("img", { class: "elma-zoomable", alt: item.caption || entry.name, referrerpolicy: "no-referrer", loading: "lazy" });
      loadInto(img, pic.thumb, () => {
        img.remove();
        frame.append(missing(pic.drive ? DRIVE_FAILED : "The image did not load."));
      });
      img.addEventListener("click", () => showViewer(viewable, at));
      frame.append(img);
    }
    grid.append(h("div", { class: "elma-gallery-item" }, frame, item.caption ? h("div", { class: "elma-gallery-caption" }, item.caption) : null));
  }
  return h("section", { class: "elma-gallery markdown-rendered" }, h("h2", { class: "elma-gallery-heading" }, "Gallery"), grid);
}
