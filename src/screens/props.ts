// The property form: the note type's template gives the fields, in its order;
// links get a note picker; lists get rows; dated lists (vault.py's year lists)
// get rows of value, from and to. Saving rewrites only the properties that
// changed, each on its own line, as written in the vault (src/edit/props.ts).
import { h, notice } from "../dom.ts";
import { noteHref } from "../links.ts";
import { editNote, vault } from "../state.ts";
import { asLink, fieldLabel, fieldsFor, formatDated, linkText, parseDated, writeProps, type Field, type PropValue } from "../edit/props.ts";
import { templateForPath } from "../edit/templates.ts";
import { loadTemplater } from "../edit/templater.ts";
import type { VaultIndex } from "../vault/index.ts";

const TITLES_ID = "elma-note-titles";

/** A plain name for `[[Name]]`; anything else (an alias, a web link, text) as written. */
const shown = (v: string, link: boolean): string => (link && /^\[\[[^\]|]+\]\]$/.test(v.trim()) ? linkText(v) : v);

/** What a field's input becomes: the original value when it was not changed. */
function stored(text: string, original: string | undefined, link: boolean): string {
  if (original !== undefined && text === shown(original, link)) return original;
  return link ? asLink(text) : text.trim();
}

interface Editor {
  el: HTMLElement;
  value(): PropValue;
}

function input(value: string, link: boolean, placeholder = ""): HTMLInputElement {
  return h("input", { type: "text", value, placeholder, list: link ? TITLES_ID : undefined, autocapitalize: link ? "words" : "sentences" });
}

function textEditor(f: Field, link: boolean): Editor {
  const original = f.value as string;
  const el = input(shown(original, link), link, link ? "Note name" : "");
  return { el, value: () => stored(el.value, original, link) || null };
}

function rowsEditor(addLabel: string, rows: HTMLElement, make: () => HTMLElement): HTMLElement {
  const add = h("button", { type: "button", class: "elma-link-button" }, addLabel);
  add.addEventListener("click", () => {
    const row = make();
    rows.append(row);
    row.querySelector("input")?.focus();
  });
  return h("div", { class: "elma-rows" }, rows, add);
}

function removable(row: HTMLElement): HTMLElement {
  const x = h("button", { type: "button", class: "elma-row-remove", "aria-label": "Remove" }, "×");
  x.addEventListener("click", () => row.remove());
  row.append(x);
  return row;
}

function listEditor(f: Field, link: boolean): Editor {
  const rows = h("div", {});
  const make = (original?: string): HTMLElement => {
    const field = input(original === undefined ? "" : shown(original, link), link, link ? "Note name" : "");
    const row = removable(h("div", { class: "elma-row" }, field));
    row.dataset.original = original ?? "";
    (row as HTMLElement & { read?: () => string }).read = () => stored(field.value, original, link);
    return row;
  };
  for (const v of f.value as string[]) rows.append(make(v));
  return {
    el: rowsEditor("+ Add", rows, () => make()),
    value: () => [...rows.children].map((r) => (r as HTMLElement & { read: () => string }).read()).filter(Boolean),
  };
}

function datedEditor(f: Field): Editor {
  const office = f.key === "offices";
  const link = f.link && !office;
  const rows = h("div", {});
  const make = (original?: string): HTMLElement => {
    const parsed = original === undefined ? { value: "", from: "", to: "", open: false } : parseDated(original, office);
    const value = input(link ? shown(parsed.value, true) : parsed.value, link, office ? "Office" : link ? "Note name" : "Value");
    const from = h("input", { type: "text", value: parsed.from, placeholder: "From", inputmode: "numeric", class: "is-year" });
    const to = h("input", { type: "text", value: parsed.to, placeholder: "To", inputmode: "numeric", class: "is-year" });
    const open = h("input", { type: "checkbox", checked: parsed.open });
    const row = removable(
      h(
        "div",
        { class: "elma-row is-dated" },
        value,
        h("div", { class: "elma-years" }, from, h("span", {}, "–"), to, h("label", { class: "elma-still" }, open, " still")),
      ),
    );
    (row as HTMLElement & { read?: () => string }).read = () => {
      const v = link ? stored(value.value, parsed.value, true) : value.value.trim();
      if (!v) return "";
      return formatDated({ value: v, from: from.value, to: open.checked ? "" : to.value, open: open.checked, original }, office);
    };
    return row;
  };
  for (const v of f.value as string[]) rows.append(make(v));
  return {
    el: rowsEditor("+ Add a period", rows, () => make()),
    value: () => [...rows.children].map((r) => (r as HTMLElement & { read: () => string }).read()).filter(Boolean),
  };
}

function editorFor(f: Field): Editor {
  switch (f.kind) {
    case "text":
      return textEditor(f, false);
    case "link":
      return textEditor(f, true);
    case "list":
      return listEditor(f, false);
    case "links":
      return listEditor(f, true);
    case "dated":
      return datedEditor(f);
  }
}

const same = (a: PropValue, b: string | string[]): boolean =>
  Array.isArray(b) ? Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]) : (a ?? "") === b;

function titles(index: VaultIndex): HTMLDataListElement {
  return h("datalist", { id: TITLES_ID }, ...index.notes.map((n) => h("option", { value: n.title })));
}

export async function propsScreen(params: URLSearchParams): Promise<HTMLElement> {
  const index = await vault();
  const path = params.get("p") ?? "";
  const note = index?.byPath(path);
  const back = h("a", { class: "elma-back", href: noteHref(path) }, "← Note");
  const screen = h("main", { class: "elma-screen elma-props-screen" }, back);
  if (!index || !note) {
    screen.append(notice("Note not found", h("p", {}, path)));
    return screen;
  }
  if (note.error) {
    screen.append(notice("Properties could not be read", h("p", {}, note.error), h("p", {}, h("a", { href: `#/edit?p=${encodeURIComponent(path)}` }, "Fix them in the text editor →"))));
    return screen;
  }
  const pairs = await loadTemplater(index);
  const pair = templateForPath(pairs, path);
  const template = pair && index.allFiles.includes(pair.template) ? await index.source.readText(pair.template) : null;
  const fields = fieldsFor(note.data, template);
  const editors = fields.map((f) => ({ f, ed: editorFor(f) }));

  const save = h("button", { type: "button", class: "elma-button is-primary" }, "Save");
  const status = h("span", { class: "elma-save-status", role: "status" });
  save.addEventListener("click", async () => {
    const changes = editors
      .map(({ f, ed }) => ({ key: f.key, value: ed.value(), list: f.list, before: f.value }))
      .filter((c) => !same(c.value, c.before));
    if (!changes.length) {
      status.textContent = "Nothing changed.";
      return;
    }
    save.disabled = true;
    status.textContent = "Saving…";
    try {
      await editNote(path, (text) => writeProps(text, changes));
      location.hash = noteHref(path);
    } catch (e) {
      status.textContent = (e as Error).message;
      save.disabled = false;
    }
  });

  screen.append(
    h("p", { class: "elma-note-kind" }, "Properties"),
    h("h1", { class: "inline-title" }, note.title),
    titles(index),
    ...(template ? [] : [h("p", { class: "elma-hint" }, "No template is paired with this folder; the note's own properties are shown.")]),
    h(
      "div",
      { class: "elma-prop-form" },
      ...editors.map(({ f, ed }) =>
        h("div", { class: `elma-prop is-${f.kind}` }, h("span", { class: "elma-field-label" }, `${fieldLabel(f.key)}${f.kind === "dated" ? " · with years" : ""}`), ed.el),
      ),
    ),
    h("div", { class: "elma-editor-bar" }, save, status),
    h("p", { class: "elma-hint" }, "Every property stays, even when empty. Image, music and gallery are set from the note's infobox."),
  );
  return screen;
}
