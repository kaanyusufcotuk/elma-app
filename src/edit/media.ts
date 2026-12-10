// Naming and linking files the entry commands add (pure, tested in Node).
import { driveId, isDriveFolder, isUrl, linkTarget } from "../entry/model.ts";

/** The link Obsidian would write: the file name, or its path when the name is not unique. */
export function linkTo(path: string, allFiles: string[]): string {
  const name = path.replace(/^.*\//, "");
  const same = allFiles.filter((f) => f.replace(/^.*\//, "") === name).length;
  return `[[${same > 1 ? path : name}]]`;
}

/** A free path in `folder`: "Name.png", else "Name 2.png", "Name 3.png"… (as Elma Entry's saveBinary). */
export function freePath(folder: string, name: string, allFiles: string[]): string {
  const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim() || "file";
  const dot = clean.lastIndexOf(".");
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : "";
  let path = `${folder}/${clean}`;
  for (let n = 2; allFiles.includes(path); n++) path = `${folder}/${stem} ${n}${ext}`;
  return path;
}

/** The plugin's galleryItem: brackets and bars would break the link, so they leave the caption. */
export function galleryItem(caption: string, ref: string, vault: boolean): string {
  const c = String(caption || "").replace(/[[\]|]/g, "").trim();
  if (vault) return c ? `[[${linkTarget(ref)}|${c}]]` : `[[${linkTarget(ref)}]]`;
  return c ? `[${c}](${ref})` : ref;
}

/** Checks a picture link as the plugin does; returns the problem, or null. */
export function pictureLinkProblem(url: string): string | null {
  if (!isUrl(url)) return "The link should start with https://";
  if (isDriveFolder(url)) return "That is a folder link. Open the image in Drive and copy the image's own link.";
  if (/google\.com/.test(url) && !driveId(url)) return "That Google link does not name a Drive file.";
  return null;
}
