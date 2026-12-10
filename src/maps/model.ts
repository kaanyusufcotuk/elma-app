// Elma Map (reference/plugins/elma-harita/main.js), ported: the elma-map
// block's settings, the province CSV, note positions, the period colouring,
// and distances. The plugin's internal names are Turkish; the comments name
// the function each part comes from. Drawing is in view.ts.
import { load as loadYaml, CORE_SCHEMA } from "js-yaml";
import type { Note, VaultIndex } from "../vault/index.ts";
import { fold, isEmpty } from "../vault/parse.ts";

// ------------------------------------------------------------------ settings (ayarCoz)

export interface MapConfig {
  /** The continent (or "Elma" for the world map); markers on a continental map are this continent's notes. */
  continent: string;
  /** Notes under this folder can have markers ("Canon"). */
  folder: string;
  /** "map-location" on continental maps, "world-location" on the world map. */
  field: string;
  /** Tab name → image path. */
  layers: Record<string, string>;
  /** The province image (one flat colour per province), or null. */
  provinces: string | null;
  csv: string | null;
  /** The colouring file, `<continent>_coloring.json` beside the CSV. */
  coloring: string | null;
  /** km per pixel of the province image (or first layer). */
  scale: number | null;
  unit: string;
}

const OLD_TABS: Record<string, string> = { Fiziki: "Physical", "İller": "Provinces", "Bölünmüş": "Divided", "Boş": "Blank" };

export function parseConfig(source: string): MapConfig {
  const y = (loadYaml(source, { schema: CORE_SCHEMA }) ?? {}) as Record<string, unknown>;
  let layers = (y["katmanlar"] ?? y["layers"] ?? {}) as unknown;
  if (typeof layers === "string") layers = [layers];
  if (Array.isArray(layers)) {
    layers = Object.fromEntries(layers.map((p) => [String(p).split("/").pop()!.replace(/\.\w+$/, ""), String(p)]));
  }
  const named = Object.fromEntries(Object.entries(layers as Record<string, unknown>).map(([k, v]) => [OLD_TABS[k] ?? k, String(v)]));
  const csv = (y["csv"] as string | undefined) || null;
  const scale = parseFloat(String(y["ölçek"] ?? y["scale"] ?? ""));
  return {
    continent: String(y["kıta"] ?? y["continent"] ?? "").replace(/^\[\[|\]\]$/g, ""),
    folder: String(y["klasör"] ?? y["folder"] ?? "").replace(/^\/|\/$/g, ""),
    field: String(y["alan"] || y["field"] || "map-location"),
    layers: named,
    provinces: ((y["iller"] || y["provinces"]) as string | undefined) || null,
    csv,
    coloring: ((y["coloring"] || y["boyama"]) as string | undefined) || (csv ? csv.replace(/(_provinces)?\.csv$/i, "_coloring.json") : null),
    scale: Number.isFinite(scale) ? scale : null,
    unit: String(y["birim"] || y["unit"] || "km"),
  };
}

/** The first elma-map block of a map note, or null. */
export function mapBlock(body: string): string | null {
  const m = /^```elma-(?:map|harita)[^\n]*\n([\s\S]*?)^```/m.exec(body);
  return m ? m[1]! : null;
}

// ------------------------------------------------------------------ provinces (csvOku)

export interface Province {
  no: number;
  colour: [number, number, number];
  fields: Record<string, string>;
}

/** Every colour row after the "R,G,B" header row is a province; province-no starts at 1. */
export function readCsv(text: string): { provinces: Province[]; byColour: Map<number, Province> } {
  const rows = text.split(/\r?\n/).map((s) => s.split(",").map((c) => c.trim()));
  let head = -1;
  rows.forEach((r, i) => {
    if (r[0]?.toLowerCase() === "r" && r[1]?.toLowerCase() === "g" && r[2]?.toLowerCase() === "b") head = i;
  });
  const headers = head >= 0 ? rows[head]! : [];
  const provinces: Province[] = [];
  const byColour = new Map<number, Province>();
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.length < 3 || !r.slice(0, 3).every((c) => /^\d+$/.test(c))) continue;
    const colour = r.slice(0, 3).map(Number) as [number, number, number];
    const p: Province = { no: provinces.length + 1, colour, fields: {} };
    for (let j = 3; j < headers.length; j++) if (headers[j] && r[j]) p.fields[headers[j]!] = r[j]!;
    provinces.push(p);
    byColour.set(colourKey(colour), p);
  }
  return { provinces, byColour };
}

export const colourKey = (c: readonly number[]): number => (c[0]! << 16) | (c[1]! << 8) | c[2]!;

export const CSV_LABEL: Record<string, string> = {
  "Region Name": "Name",
  "Dominant Culture": "Dominant culture",
  "Dominant Religion": "Dominant religion",
};

// ------------------------------------------------------------------ positions (konumOku)

/** `[y, x]` or "y, x" → {y, x}. */
export function readLocation(v: unknown): { y: number; x: number } | null {
  if (v == null) return null;
  const a = typeof v === "string" ? v.replace(/[[\]]/g, "").split(",") : v;
  if (!Array.isArray(a) || a.length < 2) return null;
  const y = parseFloat(String(a[0]));
  const x = parseFloat(String(a[1]));
  return Number.isFinite(y) && Number.isFinite(x) ? { y, x } : null;
}

const listOf = (v: unknown): string[] => (isEmpty(v) ? [] : ([] as unknown[]).concat(v)).map((s) => String(s).trim()).filter(Boolean);
const linkName = (s: string): string => s.replace(/^\[\[|\]\]$/g, "").split("|")[0]!.trim();

export interface Marker {
  note: Note;
  y: number;
  x: number;
  type: string;
  cultures: string[];
}

/** Notes the map shows (isaretleriYenile): in its folder, with a position, and on a continental map, of its continent. */
export function markersOf(index: VaultIndex, cfg: MapConfig): Marker[] {
  const prefix = cfg.folder ? `${cfg.folder}/` : "";
  const out: Marker[] = [];
  for (const note of index.notes) {
    if (!note.path.startsWith(prefix)) continue;
    const p = readLocation(note.data[cfg.field]);
    if (!p) continue;
    if (cfg.continent && cfg.field !== "world-location") {
      if (!listOf(note.data.continent).map(linkName).some((c) => fold(c) === fold(cfg.continent))) continue;
    }
    out.push({ note, y: p.y, x: p.x, type: note.type.toLowerCase(), cultures: listOf(note.data.culture).map(linkName) });
  }
  return out;
}

/** Notes that can be placed (notlar): every note in the map's folder. */
export function placeable(index: VaultIndex, cfg: MapConfig): Note[] {
  const prefix = cfg.folder ? `${cfg.folder}/` : "";
  return index.notes.filter((n) => n.path.startsWith(prefix));
}

/** Notes linked to a province (ilNotlari): by `province-no`, or by `province-colour` "r,g,b". */
export function provinceNotes(index: VaultIndex, cfg: MapConfig, no: number | null, colour: readonly number[]): Note[] {
  const rgb = colour.join(",");
  return placeable(index, cfg).filter((n) => {
    const nos = listOf(n.data["province-no"]).map((v) => parseInt(v, 10));
    const raw = n.data["province-colour"];
    const colours = Array.isArray(raw) && raw.length === 3 && raw.every((v) => typeof v === "number")
      ? [raw.join(",")]
      : listOf(raw).map((v) => v.replace(/\s/g, ""));
    return (no != null && nos.includes(no)) || colours.includes(rgb);
  });
}

/** The property line "Place note here…" writes: `[y, x]`, rounded. */
export function locationValue(p: { y: number; x: number }): [number, number] {
  return [Math.round(p.y), Math.round(p.x)];
}

// ------------------------------------------------------------------ colouring

export const COLOURING_LAYERS = ["States", "Cultures", "Denominations"] as const;
export type ColouringLayer = (typeof COLOURING_LAYERS)[number];
export const COLOURING_SINGULAR: Record<ColouringLayer, string> = { States: "State", Cultures: "Culture", Denominations: "Denomination" };
export const YEAR_FIRST = 850;
export const YEAR_LAST = 930;
export const YEAR_DEFAULT = 900;

export interface Group {
  name: string;
  colour: string;
  note?: string;
}

export interface Colouring {
  version: number;
  layers: Record<string, { groups: Record<string, Group>; periods: Record<string, Record<string, string>> }>;
}

const OLD_LAYERS: Record<string, string> = { "Ülkeler": "States", "Kültürler": "Cultures", "Mezhepler": "Denominations" };

export function emptyColouring(): Colouring {
  return { version: 1, layers: Object.fromEntries(COLOURING_LAYERS.map((k) => [k, { groups: {}, periods: {} }])) };
}

/** Reads a colouring file, the old Turkish schema included (boyamaGoc). */
export function readColouring(json: string): Colouring {
  const v = JSON.parse(json) as Record<string, unknown>;
  let out: Colouring;
  if (v && typeof v === "object" && v.katmanlar) {
    const layers: Colouring["layers"] = {};
    for (const [name, k] of Object.entries(v.katmanlar as Record<string, { gruplar?: Record<string, { ad?: string; renk?: string; not?: string }>; "dönemler"?: Record<string, Record<string, string>> }>)) {
      const groups: Record<string, Group> = {};
      for (const [id, g] of Object.entries(k.gruplar ?? {})) {
        groups[id] = { name: g.ad ?? "", colour: g.renk ?? "#9a4334", ...(g.not ? { note: g.not } : {}) };
      }
      layers[OLD_LAYERS[name] ?? name] = { groups, periods: k["dönemler"] ?? {} };
    }
    out = { version: Number(v["sürüm"] ?? 1), layers };
  } else {
    out = v as unknown as Colouring;
  }
  const base = emptyColouring();
  for (const [k, layer] of Object.entries(out.layers ?? {})) base.layers[k] = { groups: layer?.groups ?? {}, periods: layer?.periods ?? {} };
  return base;
}

export const clampYear = (y: unknown): number => Math.min(YEAR_LAST, Math.max(YEAR_FIRST, Math.round(Number(y) || YEAR_DEFAULT)));

/** The period in force in a year (donemAnahtari): the latest period key up to that year. */
export function periodKey(c: Colouring, layer: string, year: number): string | null {
  let best: number | null = null;
  for (const k of Object.keys(c.layers[layer]?.periods ?? {})) {
    const n = Number(k);
    if (n <= year && (best === null || n > best)) best = n;
  }
  return best === null ? null : String(best);
}

/** province-no → group id in that year (boyaAtama). */
export function assignment(c: Colouring, layer: string, year: number): Record<string, string> {
  const k = periodKey(c, layer, year);
  return k ? (c.layers[layer]!.periods[k] ?? {}) : {};
}

export function groupOf(c: Colouring, layer: string, year: number, no: number): Group | null {
  const gid = assignment(c, layer, year)[String(no)];
  return gid ? (c.layers[layer]!.groups[gid] ?? null) : null;
}

export function hexRgb(h: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ""));
  const n = m ? parseInt(m[1]!, 16) : 0x8a8a8a;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ------------------------------------------------------------------ the plugin's saved view (data.json)

export const MAP_PLUGIN_CONFIG = ".obsidian/plugins/elma-harita/data.json";

export interface SavedView {
  /** The tab shown last. */
  layer?: string;
  colouring?: { layer: ColouringLayer | null; year: number; names: boolean };
}

/** The view the PC last showed for a map (`katman`, `boyama`): the phone opens on it. */
export function savedView(json: string | null, id: string): SavedView {
  if (!json) return {};
  try {
    const v = JSON.parse(json) as { katman?: Record<string, string>; boyama?: Record<string, { katman?: string; yil?: number; adlar?: boolean }> };
    const b = v.boyama?.[id];
    const layer = b ? (OLD_LAYERS[b.katman ?? ""] ?? b.katman) : undefined;
    return {
      layer: v.katman?.[id] ? (OLD_TABS[v.katman[id]!] ?? v.katman[id]) : undefined,
      colouring: b
        ? { layer: (COLOURING_LAYERS as readonly string[]).includes(layer ?? "") ? (layer as ColouringLayer) : null, year: clampYear(b.yil), names: b.adlar !== false }
        : undefined,
    };
  } catch {
    return {};
  }
}

// ------------------------------------------------------------------ distances

const number = (n: number): string => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });

/** A distance in pixels of the base image, in km by the map's scale (mesafe). */
export function distance(px: number, cfg: Pick<MapConfig, "scale" | "unit">): string {
  return cfg.scale ? `${number(px * cfg.scale)} ${cfg.unit}` : `${number(px)} px`;
}

export function pathLength(points: { x: number; y: number }[]): { total: number; last: number } {
  let total = 0;
  let last = 0;
  for (let i = 1; i < points.length; i++) {
    last = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
    total += last;
  }
  return { total, last };
}

// ------------------------------------------------------------------ maps in the vault

export interface MapNote {
  note: Note;
  config: MapConfig;
}

/** Map notes: notes with an elma-map block (the five in Maps/). */
export function mapsOf(index: VaultIndex): MapNote[] {
  const out: MapNote[] = [];
  for (const note of index.notes) {
    const block = mapBlock(note.body);
    if (!block) continue;
    try {
      out.push({ note, config: parseConfig(block) });
    } catch {
      // A block that cannot be read is shown on the note itself.
    }
  }
  return out.sort((a, b) => (a.config.field === "world-location" ? -1 : b.config.field === "world-location" ? 1 : a.note.title.localeCompare(b.note.title)));
}

/** A vault file named by a path or a [[link]] (dosyaBul). */
export function resolveFile(index: VaultIndex, ref: string | null): string | null {
  if (!ref) return null;
  const r = ref.replace(/^\[\[|\]\]$/g, "").split("|")[0]!.trim();
  if (index.allFiles.includes(r)) return r;
  return index.resolveMedia(r) ?? null;
}
