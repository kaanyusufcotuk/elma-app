// One note in reading view: its properties, its body as Obsidian renders it,
// and the notes that link to it.
import { h, notice, rendered } from "../dom.ts";
import { headingId, noteHref } from "../links.ts";
import { renderBody, renderProperties } from "../render/markdown.ts";
import { vault } from "../state.ts";
import { typeLabel } from "../vault/index.ts";
import { entryOf, hasEntry } from "../entry/model.ts";
import { epigraph, gallery, infobox } from "../entry/view.ts";
import { noteHandOffs } from "../claude/handoff.ts";
import { gallerySheet, imageSheet, musicSheet } from "../edit/entry-commands.ts";
import type { Note, VaultIndex } from "../vault/index.ts";

/** "+ Image · + Music · + Gallery", as at the foot of Elma Entry's infobox. */
function entryCommandBar(note: Note, index: VaultIndex, hasImage: boolean): HTMLElement {
  const bar = h("div", { class: "elma-infobox-add" });
  const add = (text: string, open: () => void): void => {
    if (bar.childElementCount) bar.append(h("span", {}, " · "));
    const b = h("button", { type: "button", class: "elma-add-button" }, text);
    b.addEventListener("click", open);
    bar.append(b);
  };
  add(hasImage ? "Image…" : "+ Image", () => imageSheet(note, index));
  add("+ Music", () => musicSheet(note, index));
  add("+ Gallery", () => gallerySheet(note, index));
  return bar;
}
import { handOffButton } from "../claude/send.ts";

/** Back through the WebView history when there is somewhere to go back to. */
function backButton(): HTMLAnchorElement {
  const a = h("a", { class: "elma-back", href: "#/browse" }, "← Back");
  a.addEventListener("click", (e) => {
    if (history.length > 1) {
      e.preventDefault();
      history.back();
    }
  });
  return a;
}

export async function noteScreen(params: URLSearchParams): Promise<HTMLElement> {
  const index = await vault();
  const path = params.get("p") ?? "";
  const note = index?.byPath(path);
  const screen = h("main", { class: "elma-screen elma-note-screen" }, backButton());
  if (!index || !note) {
    screen.append(notice("Note not found", h("p", {}, `There is no note at ${path || "this address"} in the vault on this phone.`)));
    return screen;
  }

  const kind = note.type ? typeLabel(note.type) : note.area || "Vault";
  screen.append(
    h("p", { class: "elma-note-kind" }, kind),
    h("h1", { class: "inline-title" }, note.title),
  );
  if (index.source.writeText) {
    const q = encodeURIComponent(note.path);
    screen.append(
      h(
        "nav",
        { class: "elma-note-actions", "aria-label": "Edit" },
        h("a", { class: "elma-button", href: `#/edit?p=${q}` }, "Edit text"),
        note.data && !note.error && note.raw.startsWith("---") ? h("a", { class: "elma-button", href: `#/props?p=${q}` }, "Properties") : null,
      ),
    );
  }
  if (note.error) screen.append(notice("Properties could not be read", h("p", {}, note.error)));
  // Canon notes get Elma Entry's header, which lists the properties itself;
  // other notes keep the plain properties card.
  const entry = hasEntry(note) ? entryOf(note, index) : null;
  const props = entry ? "" : renderProperties(note, index);
  if (entry) {
    screen.classList.add("elma-note-has-entry");
    const box = infobox(entry, note, index);
    if (index.source.writeText) box.append(entryCommandBar(note, index, !!entry.image));
    screen.append(h("div", { class: "elma-entry-float" }, box));
    const ep = epigraph(entry, note, index);
    if (ep) screen.append(ep);
  }
  if (props) {
    const box = h("details", { class: "elma-properties-box" }, h("summary", {}, "Properties"));
    box.append(rendered("div", "elma-properties-wrap", props));
    screen.append(box);
  }
  screen.append(rendered("div", "markdown-rendered elma-note-body", renderBody(note, index)));
  const pictures = entry ? gallery(entry) : null;
  if (pictures) screen.append(pictures);

  // Hand-offs for this note.
  screen.append(
    h(
      "details",
      { class: "elma-more elma-note-claude" },
      h("summary", {}, "Ask Claude about this note"),
      ...noteHandOffs(note.path).map((ho) => handOffButton(ho)),
    ),
  );

  const backlinks = index.backlinks(note);
  if (backlinks.length) {
    screen.append(
      h(
        "section",
        { class: "elma-backlinks" },
        h("h2", {}, "Linked from"),
        h(
          "ul",
          { class: "elma-note-list" },
          ...backlinks.map((b) => h("li", {}, h("a", { class: "elma-note-row", href: noteHref(b.path) }, h("span", { class: "elma-note-row-title" }, b.title)))),
        ),
      ),
    );
  }
  const heading = params.get("h");
  if (heading) screen.dataset.scrollTo = headingId(heading);
  return screen;
}
