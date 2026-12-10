// Writing properties as the vault keeps them (reference/vault-CLAUDE.md):
// one property line rewritten in place (Elma Entry's writeProp), every other
// line as written; lists in the vault's ["…", "…"] style; empty properties
// kept (`key:` or `key: []`); dated lists as value + years.
import { load as loadYaml, CORE_SCHEMA } from "js-yaml";
import { isEmpty, type Props } from "../vault/parse.ts";

/** A property's new value: text, a list, or empty (null). */
export type PropValue = string | string[] | null;

function yamlValue(value: PropValue, list: boolean): string {
  if (Array.isArray(value)) {
    const items = value.map((v) => v.trim()).filter(Boolean);
    return items.length ? `[${items.map((v) => JSON.stringify(v)).join(", ")}]` : list ? "[]" : "";
  }
  if (value === null || value.trim() === "") return list ? "[]" : "";
  return JSON.stringify(value.trim());
}

/**
 * Rewrites one property line (and its indented continuation) in place, keeping
 * every other line of the properties as written. A property not yet in the note
 * goes before `aliases:` (as Elma Entry does). `list` writes an empty value as `[]`.
 */
export function writeProp(text: string, key: string, value: PropValue, list = Array.isArray(value)): string {
  return writeRawProp(text, key, yamlValue(value, list));
}

/**
 * The same, with the YAML value as given: `[300, 812]` for a map position,
 * whose numbers stay numbers; "" leaves the property empty (`key:`).
 */
export function writeRawProp(text: string, key: string, yaml: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) throw new Error("This note has no properties block.");
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const line = yaml ? `${key}: ${yaml}` : `${key}:`;
  const lines = m[1]!.split(/\r?\n/);
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (i >= 0) {
    let j = i + 1;
    while (j < lines.length && /^\s+\S/.test(lines[j]!)) j++;
    lines.splice(i, j - i, line);
  } else {
    const at = lines.findIndex((l) => l.startsWith("aliases:"));
    lines.splice(at >= 0 ? at : lines.length, 0, line);
  }
  return `---${nl}${lines.join(nl)}${nl}---${text.slice(m[0].length)}`;
}

/** Writes several properties; each is one in-place line change. */
export function writeProps(text: string, changes: { key: string; value: PropValue; list: boolean }[]): string {
  return changes.reduce((t, c) => writeProp(t, c.key, c.value, c.list), text);
}

// ------------------------------------------------------------------ fields

/** Properties whose values are links to notes (vault-CLAUDE.md and the templates). */
export const LINK_KEYS = new Set([
  "continent", "culture", "religion", "father", "mother", "spouse", "siblings", "children", "family",
  "institutions", "state", "capital", "seat", "part-of", "located-in", "owner", "leader", "head", "founder",
  "predecessor", "successor", "homeland", "states", "cultures", "language", "belief", "author", "place",
  "places", "parties", "theatres", "maker", "inventor", "related", "holder-of", "replaces", "replaced-by",
  "ruler",
]);

/** The property's name as a label: "magic-type" → "Magic type" (the infobox's shorter labels would be ambiguous here). */
export function fieldLabel(key: string): string {
  if (key === "aliases") return "Aliases (also known as)";
  const words = key.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** vault.py's YEAR_LIST_KEYS: properties that change over time; every entry carries its years. */
export const YEAR_LIST_KEYS: Record<string, string[]> = {
  person: ["offices", "institutions", "family"],
  city: ["state", "population"],
  state: ["government", "capital", "ruler", "culture", "religion", "population", "part-of", "currency"],
  region: ["state", "part-of", "seat", "culture", "religion", "population"],
  institution: ["state", "seat", "leader", "part-of", "religion"],
  object: ["owner", "location"],
  place: ["located-in", "state", "owner"],
  technology: ["spread"],
};

/** Set elsewhere: by the entry commands (image, music, gallery), the maps (positions) or the template (type, created). */
export const NOT_IN_FORM = new Set(["type", "created", "image", "music", "gallery", "map-location", "world-location"]);

export type FieldKind = "text" | "link" | "list" | "links" | "dated";

export interface Field {
  key: string;
  kind: FieldKind;
  /** Whether the template keeps it as a list (`key: []`). */
  list: boolean;
  /** As the note has it now: text, or the list's items. */
  value: string | string[];
  /** Its values are links to notes (a typed name becomes [[Name]]). */
  link: boolean;
}

/** The template's properties, in order, and whether each is a list. Templater tags are left out. */
export function templateKeys(template: string): { key: string; list: boolean }[] {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(template.replace(/<%[\s\S]*?%>/g, ""));
  if (!m) return [];
  let data: Props = {};
  try {
    data = (loadYaml(m[1]!, { schema: CORE_SCHEMA }) as Props) ?? {};
  } catch {
    return [];
  }
  return Object.entries(data).map(([key, v]) => ({ key, list: Array.isArray(v) }));
}

const asItems = (v: unknown): string[] => (Array.isArray(v) ? v : isEmpty(v) ? [] : [v]).filter((x) => !isEmpty(x)).map(String);

/**
 * The form for a note: its template's properties in template order, then any
 * the note has beyond them, so nothing is hidden or dropped.
 */
export function fieldsFor(data: Props, template: string | null): Field[] {
  const type = String(data.type ?? "");
  const dated = new Set(YEAR_LIST_KEYS[type] ?? []);
  const keys = template ? templateKeys(template) : [];
  const seen = new Set(keys.map((k) => k.key));
  for (const key of Object.keys(data)) {
    if (!seen.has(key)) keys.push({ key, list: Array.isArray(data[key]) });
  }
  return keys
    .filter(({ key }) => !NOT_IN_FORM.has(key))
    .map(({ key, list }) => {
      const raw = data[key];
      const isList = list || Array.isArray(raw);
      const items = asItems(raw);
      const linky = LINK_KEYS.has(key) || items.some((v) => v.includes("[["));
      const kind: FieldKind = dated.has(key) ? "dated" : isList ? (linky ? "links" : "list") : linky ? "link" : "text";
      return { key, kind, list: isList, value: isList ? items : (items[0] ?? ""), link: linky };
    });
}

// ------------------------------------------------------------------ links

/** "Clara" → "[[Clara]]"; text already holding a link stays as typed. */
export function asLink(text: string): string {
  const t = text.trim();
  if (!t || t.includes("[[") || /^https?:\/\//.test(t)) return t;
  return `[[${t}]]`;
}

/** "[[Clara]]" → "Clara", for editing in a plain field. */
export function linkText(value: string): string {
  const m = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(value.trim());
  return m ? m[1]!.trim() : value;
}

// ------------------------------------------------------------------ dated lists

const YEAR = String.raw`\d{1,4}(?: B\.S\.)?`;

export interface DatedRow {
  value: string;
  from: string;
  to: string;
  /** "(838–)": still holds. */
  open: boolean;
  /** The entry as written, kept when the row is not changed. */
  original?: string;
}

/**
 * One dated entry: `"[[Lakujen Empire]] (853–883)"`, `"[[Ardencourt]] (838–)"`,
 * `"500000 (900)"`, or an office: `"Crown-Bearer: 900–"`.
 */
export function parseDated(entry: string, office = false): DatedRow {
  if (office) {
    const m = new RegExp(String.raw`^(.*?):\s*(${YEAR})?\s*([–-])?\s*(${YEAR})?\s*$`).exec(entry);
    if (m) return { value: m[1]!.trim(), from: m[2] ?? "", to: m[4] ?? "", open: !!m[3] && !m[4], original: entry };
  } else {
    const m = new RegExp(String.raw`^(.*?)\s*\(\s*(${YEAR})\s*(?:([–-])\s*(${YEAR})?)?\s*\)\s*$`).exec(entry);
    if (m) {
      const to = m[3] ? (m[4] ?? "") : m[2]!;
      return { value: m[1]!.trim(), from: m[2]!, to, open: !!m[3] && !m[4], original: entry };
    }
  }
  return { value: entry, from: "", to: "", open: false, original: entry };
}

/** Back to the vault's form; an unchanged row keeps its original text. */
export function formatDated(row: DatedRow, office = false): string {
  const from = row.from.trim();
  const to = row.to.trim();
  const value = row.value.trim();
  if (row.original !== undefined) {
    const again = parseDated(row.original, office);
    if (again.value === value && again.from === from && again.to === to && again.open === row.open) return row.original;
  }
  if (!from && !to) return value;
  if (office) return `${value}: ${from}–${to}`;
  if (from && (to === from) && !row.open) return `${value} (${from})`;
  return `${value} (${from}–${to})`;
}
