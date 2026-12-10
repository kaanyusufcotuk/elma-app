// A new note from its type's template, as Templater does on the PC: the
// template is copied with tp.date.now filled in, every property and empty
// section kept, into the folder the template is paired with.
import { h, notice } from "../dom.ts";
import { createFile, vault } from "../state.ts";
import { loadTemplater } from "../edit/templater.ts";
import { instantiate, newNotePath, pairLabel, titleProblem } from "../edit/templates.ts";

export async function newNoteScreen(params: URLSearchParams): Promise<HTMLElement> {
  const index = await vault();
  const screen = h("main", { class: "elma-screen elma-new-note" }, h("a", { class: "elma-back", href: "#/browse" }, "← Browse"), h("h1", { class: "elma-page-title" }, "New note"));
  if (!index) {
    screen.append(notice("No vault yet", h("p", {}, h("a", { href: "#/sync" }, "Open Sync →"))));
    return screen;
  }
  const pairs = await loadTemplater(index);
  if (!pairs.length) {
    screen.append(notice("No templates", h("p", {}, "The vault has no Templater folder templates.")));
    return screen;
  }
  const type = h("select", { name: "type" }, ...pairs.map((p, i) => h("option", { value: String(i), selected: p.folder === params.get("folder") }, pairLabel(p, pairs))));
  const title = h("input", { type: "text", name: "title", value: params.get("title") ?? "", placeholder: "The note's name, in English", autocapitalize: "words" });
  const where = h("p", { class: "elma-hint" });
  const showWhere = (): void => {
    const p = pairs[Number(type.value)]!;
    where.textContent = `Saved as ${newNotePath(p.folder, title.value.trim() || "Title")}, from ${p.template}.`;
  };
  type.addEventListener("change", showWhere);
  title.addEventListener("input", showWhere);
  showWhere();

  const create = h("button", { type: "submit", class: "elma-button is-primary" }, "Create");
  const status = h("div", { role: "status" });
  const form = h(
    "form",
    { class: "elma-token-form" },
    h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, "Type"), type),
    h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, "Title"), title),
    where,
    create,
    status,
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const problem = titleProblem(title.value);
    if (problem) {
      status.replaceChildren(h("p", { class: "elma-error" }, problem));
      return;
    }
    const pair = pairs[Number(type.value)]!;
    const path = newNotePath(pair.folder, title.value);
    if (index.resolveNote(title.value.trim())) {
      status.replaceChildren(h("p", { class: "elma-error" }, `A note named ${title.value.trim()} already exists.`));
      return;
    }
    create.disabled = true;
    try {
      const { text, unknown } = instantiate(await index.source.readText(pair.template), new Date());
      await createFile(path, text);
      if (unknown.length) alert(`The template has Templater code the app does not run; it was left out: ${unknown.join(", ")}`);
      location.hash = `#/props?p=${encodeURIComponent(path)}`;
    } catch (err) {
      status.replaceChildren(h("p", { class: "elma-error" }, (err as Error).message));
      create.disabled = false;
    }
  });
  screen.append(h("p", { class: "elma-lede" }, "The note starts from its type's template; its properties open next."), form);
  return screen;
}
