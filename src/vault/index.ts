// The vault, indexed for reading: every note's properties and links,
// resolution of [[names]] as Obsidian does it, backlinks, links to notes not
// yet written (as `vault.py missing`), filters, and full-text search.
import MiniSearch from "minisearch";
import { coversYear, fold, headingsOf, linksIn, parseNote, yearSpan, type Heading, type Props } from "./parse.ts";

/** Where the vault's files come from: the clone on the phone, or fixtures in tests. */
export interface VaultSource {
  /** Every file, relative to the vault root, outside .git and .obsidian. */
  list(): Promise<string[]>;
  readText(path: string): Promise<string>;
  /** A URL the WebView can load the file from (images, audio). */
  mediaUrl(path: string): string;
  /** Writes a note (the phone's own edits); absent where the vault is read-only. Creates folders as needed. */
  writeText?(path: string, text: string): Promise<void>;
  /** Writes a file from the phone (a picture, a track) into the vault. */
  writeBytes?(path: string, data: Uint8Array): Promise<void>;
}

/** Folders that hold no notes to read (vault.py's SKIP_DIRS). */
export const SKIP_DIRS = new Set([".git", ".obsidian", ".claude", ".trash", "Templates"]);
/** Folders whose links count for "not yet written" (vault.py's CONTENT_DIRS, plus World Rules). */
const CONTENT_DIRS = ["Canon", "Drafts", "Questions", "Research"];

export interface Note {
  path: string;
  title: string;
  /** First folder: Canon, Drafts, Questions, Maps… ("" at the root) */
  area: string;
  /** Canon/<Type>/ folder name, when the note is in Canon. */
  folder: string;
  data: Props;
  error: string | null;
  body: string;
  /** The whole file as read. */
  raw: string;
  type: string;
  aliases: string[];
  headings: Heading[];
  /** Link targets as written, from the body and the properties. */
  links: string[];
  span: { from: number | null; to: number | null } | null;
}

export interface Missing {
  name: string;
  count: number;
  from: Note[];
}

export interface Filters {
  type?: string;
  continent?: string;
  culture?: string;
  year?: number;
}

export interface SearchHit {
  note: Note;
  score: number;
  snippet: string;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i;
export const isImage = (p: string): boolean => IMAGE_EXT.test(p);
export const isAudio = (p: string): boolean => AUDIO_EXT.test(p);

const basename = (p: string): string => p.replace(/^.*\//, "");
const stem = (p: string): string => basename(p).replace(/\.md$/i, "");

function skipped(path: string): boolean {
  return SKIP_DIRS.has(path.split("/")[0]!);
}

/** Plain text of a note body for search: markup and link brackets removed. */
export function plainText(body: string): string {
  return body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/%%[\s\S]*?%%/g, " ")
    .replace(/!?\[\[([^\]|]*?)(?:\\?\|([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => alias ?? target.replace(/#.*/, ""))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\|?[-:| ]+\|?\s*$/gm, " ")
    .replace(/[*_=~]+/g, "")
    .replace(/[#>`|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function propertyText(data: Props): string {
  const parts: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "string" || typeof v === "number") parts.push(String(v));
  };
  for (const [k, v] of Object.entries(data)) if (!["tags", "source", "created", "type"].includes(k)) walk(v);
  return plainText(parts.join(" · "));
}

export class VaultIndex {
  readonly notes: Note[] = [];
  /** Files to read: everything outside .git, .obsidian, .claude, .trash and Templates. */
  readonly files: string[] = [];
  /** Every file, Templates and .obsidian included (for templates and their configuration). */
  readonly allFiles: string[] = [];
  private readonly byName = new Map<string, Note>();
  private readonly media = new Map<string, string>();
  private readonly backlinkMap = new Map<Note, Set<Note>>();
  private readonly search: MiniSearch<{ id: number; title: string; aliases: string; headings: string; text: string }>;
  private readonly texts: string[] = [];

  readonly source: VaultSource;

  private constructor(source: VaultSource) {
    this.source = source;
    this.search = new MiniSearch({
      fields: ["title", "aliases", "headings", "text"],
      searchOptions: { boost: { title: 4, aliases: 3, headings: 1.5 }, prefix: true, fuzzy: 0.2, combineWith: "AND" },
    });
  }

  static async build(source: VaultSource): Promise<VaultIndex> {
    const index = new VaultIndex(source);
    const all = (await source.list()).sort((a, b) => a.localeCompare(b));
    index.allFiles.push(...all);
    const files = all.filter((p) => !skipped(p));
    index.files.push(...files);
    const mdFiles = files.filter((p) => p.toLowerCase().endsWith(".md"));
    const texts = await Promise.all(mdFiles.map((p) => source.readText(p)));
    mdFiles.forEach((path, i) => index.add(path, texts[i]!));
    for (const f of files) {
      if (f.toLowerCase().endsWith(".md")) continue;
      if (!index.media.has(fold(basename(f)))) index.media.set(fold(basename(f)), f);
      index.media.set(fold(f), f);
    }
    for (const note of index.notes) {
      for (const name of note.links) {
        const target = index.resolveNote(name);
        if (target && target !== note) {
          if (!index.backlinkMap.has(target)) index.backlinkMap.set(target, new Set());
          index.backlinkMap.get(target)!.add(note);
        }
      }
    }
    return index;
  }

  private add(path: string, source: string): void {
    const parsed = parseNote(source);
    const parts = path.split("/");
    const data = parsed.data;
    const aliases = (Array.isArray(data.aliases) ? data.aliases : data.aliases ? [data.aliases] : [])
      .filter((a): a is string => typeof a === "string" && a.trim() !== "");
    const note: Note = {
      path,
      title: stem(path),
      area: parts.length > 1 ? parts[0]! : "",
      folder: parts[0] === "Canon" && parts.length > 2 ? parts[1]! : "",
      data,
      error: parsed.error,
      body: parsed.body,
      raw: source,
      type: typeof data.type === "string" && data.type ? data.type : "",
      aliases,
      headings: headingsOf(parsed.body),
      links: [...linksIn(parsed.body), ...linksIn(Object.values(data))],
      span: yearSpan(data),
    };
    const id = this.notes.length;
    this.notes.push(note);
    // Obsidian resolves a name to the first note with that file name.
    if (!this.byName.has(fold(note.title))) this.byName.set(fold(note.title), note);
    this.byName.set(fold(path.replace(/\.md$/i, "")), note);
    const text = plainText(parsed.body);
    this.texts.push(text);
    this.search.add({
      id,
      title: note.title,
      aliases: aliases.join(" "),
      headings: note.headings.map((h) => h.text).join(" "),
      text: `${text} ${propertyText(data)}`,
    });
  }

  /** The note a [[name]] points to (by file name or path, ignoring case and accents). */
  resolveNote(name: string): Note | undefined {
    const key = fold(name.trim().replace(/\.md$/i, ""));
    return this.byName.get(key);
  }

  /** The vault file an embed points to (images, audio), by file name or path. */
  resolveMedia(name: string): string | undefined {
    const key = fold(name.trim());
    return this.media.get(key);
  }

  byPath(path: string): Note | undefined {
    return this.notes.find((n) => n.path === path);
  }

  backlinks(note: Note): Note[] {
    return [...(this.backlinkMap.get(note) ?? [])].sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Links to notes not yet written, most-linked first (vault.py missing). */
  missing(): Missing[] {
    const counts = new Map<string, Missing>();
    for (const note of this.notes) {
      if (!CONTENT_DIRS.includes(note.area) && note.path !== "World Rules.md") continue;
      for (const name of note.links) {
        if (this.resolveNote(name) || this.resolveMedia(name)) continue;
        const key = fold(name);
        const m = counts.get(key) ?? { name, count: 0, from: [] };
        m.count++;
        if (!m.from.includes(note)) m.from.push(note);
        counts.set(key, m);
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || fold(a.name).localeCompare(fold(b.name)));
  }

  /** Notes linking to a name not yet written. */
  linkingTo(name: string): Note[] {
    const key = fold(name);
    return this.notes.filter((n) => n.links.some((l) => fold(l) === key)).sort((a, b) => a.title.localeCompare(b.title));
  }

  /** The values a filter offers: note types, and the continents and cultures notes link to. */
  facets(): { types: string[]; continents: string[]; cultures: string[] } {
    const types = new Set<string>();
    const continents = new Map<string, string>();
    const cultures = new Map<string, string>();
    for (const n of this.notes) {
      if (n.type) types.add(n.type);
      for (const c of linksIn(n.data.continent)) continents.set(fold(c), c);
      for (const c of linksIn(n.data.culture)) cultures.set(fold(c), c);
    }
    const sorted = (m: Map<string, string>): string[] => [...m.values()].sort((a, b) => a.localeCompare(b));
    return { types: [...types].sort(), continents: sorted(continents), cultures: sorted(cultures) };
  }

  matches(note: Note, f: Filters): boolean {
    if (f.type && note.type !== f.type) return false;
    if (f.continent && !linksIn(note.data.continent).some((c) => fold(c) === fold(f.continent!))) return false;
    if (f.culture && !linksIn(note.data.culture).some((c) => fold(c) === fold(f.culture!))) return false;
    if (f.year !== undefined && !coversYear(note.span, f.year)) return false;
    return true;
  }

  filter(f: Filters): Note[] {
    return this.notes.filter((n) => this.matches(n, f));
  }

  query(text: string, f: Filters = {}, limit = 60): SearchHit[] {
    const q = text.trim();
    if (!q) return [];
    const hits = this.search.search(q);
    const out: SearchHit[] = [];
    for (const h of hits) {
      const note = this.notes[h.id as number]!;
      if (!this.matches(note, f)) continue;
      out.push({ note, score: h.score, snippet: snippet(this.texts[h.id as number]!, h.terms) });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Notes grouped for Browse: Canon by note type, then the other folders. */
  groups(notes: Note[] = this.notes): { title: string; notes: Note[] }[] {
    const byType = new Map<string, Note[]>();
    const others = new Map<string, Note[]>();
    for (const n of notes) {
      if (n.area === "Canon") {
        const key = n.type || n.folder || "Other";
        if (!byType.has(key)) byType.set(key, []);
        byType.get(key)!.push(n);
      } else {
        const key = n.area || "Vault";
        if (!others.has(key)) others.set(key, []);
        others.get(key)!.push(n);
      }
    }
    const order = (m: Map<string, Note[]>, label: (k: string) => string): { title: string; notes: Note[] }[] =>
      [...m.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, list]) => ({ title: label(k), notes: list.sort((a, b) => a.title.localeCompare(b.title)) }));
    return [...order(byType, typeLabel), ...order(others, (k) => k)];
  }
}

/** "person" → "Person", "true-canon" → "True canon": one note's type, in words. */
export function typeName(type: string): string {
  const words = type.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "person" → "People", "true-canon" → "True canon": the type's name as a heading. */
export function typeLabel(type: string): string {
  const plural: Record<string, string> = {
    person: "People",
    city: "Cities",
    technology: "Technology",
    magic: "Magic",
    family: "Families",
    deity: "Deities",
    "true-canon": "True canon",
    moods: "Moods",
    being: "Beings",
  };
  if (plural[type]) return plural[type];
  const words = type.replace(/-/g, " ");
  const cap = words.charAt(0).toUpperCase() + words.slice(1);
  return cap.endsWith("y") ? `${cap.slice(0, -1)}ies` : cap.endsWith("s") ? cap : `${cap}s`;
}

function snippet(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return text.slice(0, 160);
  const start = Math.max(0, at - 60);
  return `${start > 0 ? "…" : ""}${text.slice(start, start + 180)}${start + 180 < text.length ? "…" : ""}`;
}
