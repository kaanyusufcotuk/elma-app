// Elma Entry's commands, for the phone: set or remove the image, add or remove
// music, add, caption, reorder or remove gallery pictures, from web links (Drive
// share links), vault files, or files picked on the phone, which are copied into
// the vault. Each writes one property line, as the plugin's writeProp does.
import { h } from "../dom.ts";
import { createFile, editNote, reloadVault } from "../state.ts";
import { isAudio, isImage, type Note, type VaultIndex } from "../vault/index.ts";
import { isUrl, linkTarget, listOf, parseGallery } from "../entry/model.ts";
import { freePath, galleryItem, linkTo, pictureLinkProblem } from "./media.ts";
import { writeProp, type PropValue } from "./props.ts";
import { openSheet, pickFile, type Sheet } from "./sheet.ts";

const MUSIC_FOLDER = "Music";
/** Pictures picked on the phone are copied here (docs/PLAN.md). */
export const IMAGE_FOLDER = "Images";

async function setProp(note: Note, key: string, value: PropValue, list: boolean): Promise<void> {
  await editNote(note.path, (text) => writeProp(text, key, value, list));
}

async function fromPhone(accept: string, folder: string, index: VaultIndex): Promise<string | null> {
  const file = await pickFile(accept);
  if (!file) return null;
  const path = freePath(folder, file.name, index.allFiles);
  await createFile(path, new Uint8Array(await file.arrayBuffer()));
  return linkTo(path, [...index.allFiles, path]);
}

// ------------------------------------------------------------------ sheet parts

function field(label: string, input: HTMLElement): HTMLElement {
  return h("label", { class: "elma-field" }, h("span", { class: "elma-field-label" }, label), input);
}

function section(title: string, ...children: (Node | null)[]): HTMLElement {
  return h("section", { class: "elma-sheet-section" }, h("h3", {}, title), ...children.filter((c): c is Node => c !== null));
}

/** Runs an action with the sheet's status line; on success closes the sheet and redraws the note. */
function action(sheet: Sheet, status: HTMLElement, run: () => Promise<boolean | void>): () => Promise<void> {
  return async () => {
    status.textContent = "Saving…";
    try {
      if ((await run()) === false) {
        status.textContent = "";
        return;
      }
      sheet.close();
      reloadVault();
    } catch (e) {
      status.textContent = (e as Error).message;
    }
  };
}

function button(label: string, run: () => void, cls = "elma-button"): HTMLButtonElement {
  const b = h("button", { type: "button", class: cls }, label);
  b.addEventListener("click", run);
  return b;
}

/** A list of vault files to choose from, filtered by typing. */
function vaultPicker(index: VaultIndex, test: (p: string) => boolean, choose: (path: string) => void): HTMLElement {
  const files = index.files.filter(test);
  const filter = h("input", { type: "search", placeholder: `Filter ${files.length} files`, autocomplete: "off" });
  const list = h("ul", { class: "elma-pick-list" });
  const draw = (): void => {
    const q = filter.value.toLowerCase();
    list.replaceChildren(
      ...files
        .filter((f) => f.toLowerCase().includes(q))
        .slice(0, 60)
        .map((f) => h("li", {}, button(f, () => choose(f), "elma-pick"))),
    );
  };
  filter.addEventListener("input", draw);
  draw();
  return h("div", {}, filter, list);
}

// ------------------------------------------------------------------ image

export function imageSheet(note: Note, index: VaultIndex): void {
  const sheet = openSheet("Image");
  const status = h("p", { class: "elma-save-status", role: "status" });
  const current = listOf(note.data.image)[0];
  const url = h("input", { type: "url", placeholder: "https://drive.google.com/file/d/…/view", value: current && isUrl(current) ? current : "" });
  sheet.body.append(
    section(
      "Google Drive link",
      h("p", { class: "elma-hint" }, "In Google Drive, share the image with “Anyone with the link”, then copy its link."),
      field("Link", url),
      button("Save link", () => void action(sheet, status, async () => {
        const problem = pictureLinkProblem(url.value.trim());
        if (problem) throw new Error(problem);
        await setProp(note, "image", url.value.trim(), false);
      })(), "elma-button is-primary"),
    ),
    section("From the phone", h("p", { class: "elma-hint" }, `Copied into the vault's ${IMAGE_FOLDER}/ folder.`), button("Choose a picture…", () => void action(sheet, status, async () => {
      const link = await fromPhone("image/*", IMAGE_FOLDER, index);
      if (!link) return false;
      await setProp(note, "image", link, false);
    })())),
    section("From the vault", vaultPicker(index, isImage, (path) => void action(sheet, status, () => setProp(note, "image", linkTo(path, index.allFiles), false))())),
    current ? section("Remove", button("Remove the image", () => void action(sheet, status, () => setProp(note, "image", null, false))(), "elma-button is-danger")) : "",
    status,
  );
}

// ------------------------------------------------------------------ music

export function musicSheet(note: Note, index: VaultIndex): void {
  const sheet = openSheet("Music");
  const status = h("p", { class: "elma-save-status", role: "status" });
  const list = listOf(note.data.music);
  const save = (next: string[]): Promise<void> => setProp(note, "music", next, true);
  const title = h("input", { type: "text", placeholder: "Lament for Fourneval" });
  const url = h("input", { type: "url", placeholder: "https://" });
  sheet.body.append(
    list.length
      ? section(
          "Tracks",
          h("ul", { class: "elma-pick-list" }, ...list.map((item, i) => h("li", { class: "elma-item-row" }, h("span", {}, item), button("×", () => void action(sheet, status, () => save(list.filter((_, k) => k !== i)))(), "elma-row-remove")))),
        )
      : "",
    section(
      "Add a link",
      h("p", { class: "elma-hint" }, "YouTube, Spotify, SoundCloud, Apple Music and Google Drive links play in the dock; others open in the browser."),
      field("Title", title),
      field("Link", url),
      button("Add", () => void action(sheet, status, async () => {
        const u = url.value.trim();
        if (!isUrl(u)) throw new Error("The link should start with http:// or https://");
        const t = title.value.trim().replace(/[[\]]/g, "");
        await save([...list, t ? `[${t}](${u})` : u]);
      })(), "elma-button is-primary"),
    ),
    section("From the phone", h("p", { class: "elma-hint" }, `Copied into the vault's ${MUSIC_FOLDER}/ folder.`), button("Choose a track…", () => void action(sheet, status, async () => {
      const link = await fromPhone("audio/*", MUSIC_FOLDER, index);
      if (!link) return false;
      await save([...list, link]);
    })())),
    section("From the vault", vaultPicker(index, isAudio, (path) => void action(sheet, status, () => save([...list, linkTo(path, index.allFiles)]))())),
    status,
  );
}

// ------------------------------------------------------------------ gallery

export function gallerySheet(note: Note, index: VaultIndex): void {
  const sheet = openSheet("Gallery");
  const status = h("p", { class: "elma-save-status", role: "status" });
  const list = listOf(note.data.gallery);
  const save = (next: string[]): Promise<void> => setProp(note, "gallery", next, true);
  const caption = h("input", { type: "text", placeholder: "Optional: Fourneval in winter" });
  const url = h("input", { type: "url", placeholder: "https://drive.google.com/file/d/…/view" });
  const move = (i: number, step: number): string[] => {
    const next = [...list];
    [next[i], next[i + step]] = [next[i + step]!, next[i]!];
    return next;
  };
  sheet.body.append(
    list.length
      ? section(
          "Pictures",
          h(
            "ul",
            { class: "elma-pick-list" },
            ...list.map((item, i) =>
              h(
                "li",
                { class: "elma-item-row" },
                h("span", {}, parseGallery(item).caption || linkTarget(parseGallery(item).ref)),
                i > 0 ? button("↑", () => void action(sheet, status, () => save(move(i, -1)))(), "elma-row-remove") : null,
                i < list.length - 1 ? button("↓", () => void action(sheet, status, () => save(move(i, 1)))(), "elma-row-remove") : null,
                button("×", () => void action(sheet, status, () => save(list.filter((_, k) => k !== i)))(), "elma-row-remove"),
              ),
            ),
          ),
        )
      : "",
    section("Caption", h("p", { class: "elma-hint" }, "For the picture you add next."), field("Caption", caption)),
    section("Google Drive link", field("Link", url), button("Add", () => void action(sheet, status, async () => {
      const problem = pictureLinkProblem(url.value.trim());
      if (problem) throw new Error(problem);
      await save([...list, galleryItem(caption.value, url.value.trim(), false)]);
    })(), "elma-button is-primary")),
    section("From the phone", h("p", { class: "elma-hint" }, `Copied into the vault's ${IMAGE_FOLDER}/ folder.`), button("Choose a picture…", () => void action(sheet, status, async () => {
      const link = await fromPhone("image/*", IMAGE_FOLDER, index);
      if (!link) return false;
      await save([...list, galleryItem(caption.value, link, true)]);
    })())),
    section("From the vault", vaultPicker(index, isImage, (path) => void action(sheet, status, () => save([...list, galleryItem(caption.value, linkTo(path, index.allFiles), true)]))())),
    status,
  );
}
