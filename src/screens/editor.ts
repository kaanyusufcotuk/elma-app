// The Markdown editor: the whole note, properties included, in CodeMirror 6,
// with YAML highlighting for the properties and [[ completion from note titles.
// Save writes exactly what is in the editor (line endings as the file had them).
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { yamlFrontmatter } from "@codemirror/lang-yaml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";
import { h, notice } from "../dom.ts";
import { noteHref } from "../links.ts";
import { editNote, vault } from "../state.ts";
import type { VaultIndex } from "../vault/index.ts";

/** The Elma theme's colours, through its variables, for the editor's text. */
const elmaHighlight = HighlightStyle.define([
  { tag: t.heading, color: "var(--h2-color)", fontFamily: "var(--elma-display)" },
  { tag: t.heading1, fontSize: "1.25em" },
  { tag: t.heading2, letterSpacing: "0.06em" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.link, color: "var(--link-color)" },
  { tag: t.url, color: "var(--link-external-color)" },
  { tag: t.monospace, fontFamily: "var(--elma-type)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: "var(--text-faint)" },
  { tag: t.quote, fontStyle: "italic", color: "var(--blockquote-color)" },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: "var(--metadata-label-text-color)", fontFamily: "var(--elma-type)" },
  { tag: [t.string, t.special(t.string)], color: "var(--text-normal)" },
  { tag: [t.number, t.bool, t.null], color: "var(--elma-rubric)" },
  { tag: [t.punctuation, t.separator, t.squareBracket], color: "var(--text-faint)" },
]);

const elmaTheme = EditorView.theme({
  "&": { backgroundColor: "var(--background-primary-alt)", color: "var(--text-normal)", border: "1px solid var(--background-modifier-border)", borderRadius: "2px" },
  "&.cm-focused": { outline: "none", borderColor: "var(--background-modifier-border-focus)" },
  ".cm-content": { fontFamily: "var(--elma-serif)", fontSize: "16px", lineHeight: "1.55", caretColor: "var(--caret-color)", padding: "10px 0" },
  ".cm-line": { padding: "0 12px" },
  ".cm-cursor": { borderLeftColor: "var(--caret-color)", borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--text-selection)" },
  ".cm-tooltip": { backgroundColor: "var(--background-primary)", border: "1px solid var(--background-modifier-border)" },
  ".cm-tooltip-autocomplete > ul > li": { padding: "8px 12px", fontFamily: "var(--elma-serif)" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--elma-rubric)", color: "var(--background-primary)" },
});

/** [[ completion: note titles and aliases, closing the link. */
function linkCompletion(index: VaultIndex) {
  const options = index.notes.flatMap((n) => [
    { label: n.title, detail: n.type || n.area, apply: `${n.title}]]` },
    ...n.aliases.map((a) => ({ label: a, detail: `alias of ${n.title}`, apply: `${n.title}|${a}]]` })),
  ]);
  return (ctx: CompletionContext): CompletionResult | null => {
    const before = ctx.matchBefore(/\[\[[^\]|#\n]*/);
    if (!before) return null;
    const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2);
    return {
      from: before.from + 2,
      options: after === "]]" ? options.map((o) => ({ ...o, apply: o.apply.slice(0, -2) })) : options,
      validFor: /^[^\]|#\n]*$/,
    };
  };
}

export async function editorScreen(params: URLSearchParams): Promise<HTMLElement> {
  const index = await vault();
  const path = params.get("p") ?? "";
  const note = index?.byPath(path);
  const back = h("a", { class: "elma-back", href: noteHref(path) }, "← Note");
  const screen = h("main", { class: "elma-screen elma-editor-screen" }, back);
  if (!index || !note) {
    screen.append(notice("Note not found", h("p", {}, path)));
    return screen;
  }
  if (!index.source.writeText) {
    screen.append(notice("Read only", h("p", {}, "The vault cannot be edited here.")));
    return screen;
  }
  const original = await index.source.readText(path);
  const crlf = original.includes("\r\n");
  const status = h("span", { class: "elma-save-status", role: "status" });
  const save = h("button", { type: "button", class: "elma-button is-primary", disabled: true }, "Save");

  const view = new EditorView({
    state: EditorState.create({
      doc: original.replace(/\r\n/g, "\n"),
      extensions: [
        history(),
        drawSelection(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        yamlFrontmatter({ content: markdown() }),
        syntaxHighlighting(elmaHighlight),
        autocompletion({ override: [linkCompletion(index)], icons: false }),
        EditorView.lineWrapping,
        elmaTheme,
        EditorView.contentAttributes.of({ autocapitalize: "sentences", spellcheck: "true", "aria-label": `Text of ${note.title}` }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            save.disabled = false;
            status.textContent = "";
          }
        }),
      ],
    }),
  });
  const text = (): string => {
    const s = view.state.doc.toString();
    return crlf ? s.replace(/\n/g, "\r\n") : s;
  };
  const dirty = (): boolean => text() !== original;
  save.addEventListener("click", async () => {
    save.disabled = true;
    status.textContent = "Saving…";
    try {
      // The file is replaced only if it is still as it was opened.
      await editNote(path, (now) => {
        if (now !== original) throw new Error("The note changed since it was opened (a sync?). Copy your text, reopen the note and edit again.");
        return text();
      });
      location.hash = noteHref(path);
    } catch (e) {
      status.textContent = (e as Error).message;
      save.disabled = false;
    }
  });
  back.addEventListener("click", (e) => {
    if (dirty() && !confirm("Leave without saving? Your changes to this note are lost.")) e.preventDefault();
  });

  screen.append(
    h("p", { class: "elma-note-kind" }, "Editing"),
    h("h1", { class: "inline-title" }, note.title),
    h("div", { class: "elma-editor-bar" }, save, status),
    view.dom,
    h("p", { class: "elma-hint" }, "Type [[ to link a note. The next Sync sends the change to GitHub."),
  );
  return screen;
}
