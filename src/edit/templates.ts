// New notes from templates, as Templater does in the vault: the folder → template
// pairs of .obsidian/plugins/templater-obsidian/data.json, and tp.date.now(…),
// the only Templater call the templates use.

export interface FolderTemplate {
  folder: string;
  template: string;
}

export const TEMPLATER_CONFIG = ".obsidian/plugins/templater-obsidian/data.json";

export function folderTemplates(json: string): FolderTemplate[] {
  try {
    const data = JSON.parse(json) as { folder_templates?: FolderTemplate[] };
    return (data.folder_templates ?? []).filter((p) => p.folder && p.template);
  } catch {
    return [];
  }
}

/** The template for a note in `path`: the pair whose folder is the longest prefix (vault.py's folder_template). */
export function templateForPath(pairs: FolderTemplate[], path: string): FolderTemplate | null {
  let best: FolderTemplate | null = null;
  for (const p of pairs) {
    if (path.startsWith(`${p.folder.replace(/\/$/, "")}/`) && (!best || p.folder.length > best.folder.length)) best = p;
  }
  return best;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** tp.date.now's moment.js format, for the tokens a date needs (YYYY, MM, DD, HH, mm). */
export function formatDate(format: string, d: Date): string {
  return format.replace(/YYYY|MM|DD|HH|mm/g, (t) =>
    t === "YYYY" ? String(d.getFullYear()) : t === "MM" ? pad(d.getMonth() + 1) : t === "DD" ? pad(d.getDate()) : t === "HH" ? pad(d.getHours()) : pad(d.getMinutes()),
  );
}

/** Fills a template: tp.date.now("…") becomes the date; any other Templater tag is reported. */
export function instantiate(template: string, now: Date): { text: string; unknown: string[] } {
  const unknown: string[] = [];
  const text = template.replace(/<%\*?\s*([\s\S]*?)\s*-?%>/g, (tag, code: string) => {
    const m = /^tp\.date\.now\(\s*["']([^"']*)["']\s*\)$/.exec(code.trim());
    if (m) return formatDate(m[1]!, now);
    unknown.push(tag);
    return "";
  });
  return { text, unknown };
}

const FORBIDDEN = /[\\/:*?"<>|#^[\]]/;

/** A title is the note's filename: in English, beginning with a capital letter (vault-CLAUDE.md). */
export function titleProblem(title: string): string | null {
  const t = title.trim();
  if (!t) return "Give the note a title.";
  if (FORBIDDEN.test(t)) return "A title cannot contain \\ / : * ? \" < > | # ^ [ ].";
  if (!/^\p{Lu}/u.test(t) && !/^\d/.test(t)) return "A title begins with a capital letter.";
  if (t.startsWith(".")) return "A title cannot begin with a dot.";
  return null;
}

export function newNotePath(folder: string, title: string): string {
  return `${folder.replace(/\/$/, "")}/${title.trim()}.md`;
}

/** "Person"; "Office (Canon/States/Offices)" when several folders share a template. */
export function pairLabel(p: FolderTemplate, all: FolderTemplate[]): string {
  const name = p.template.replace(/^.*\//, "").replace(/\.md$/, "");
  return all.filter((q) => q.template === p.template).length > 1 ? `${name} (${p.folder})` : name;
}
