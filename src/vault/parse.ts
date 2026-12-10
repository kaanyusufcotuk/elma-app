// Reading one note, as reference/vault.py does: frontmatter (js-yaml), body,
// [[links]], headings and the years a note covers.
import { load as loadYaml, CORE_SCHEMA } from "js-yaml";

export type Props = Record<string, unknown>;

export interface ParsedNote {
  /** null when the note has no frontmatter */
  frontmatter: string | null;
  data: Props;
  /** Why the frontmatter could not be read, if it could not. */
  error: string | null;
  body: string;
}

/** vault.py's LINK_RE: the target of [[Target]], [[Target#Heading]], [[Target|Alias]], [[Target\|Alias]]. */
export const LINK_RE = /\[\[([^\]|#^\\]+)(?:[#^][^\]|\\]*)?(?:\\?\|[^\]]*)?\]\]/g;

export function splitNote(text: string): { frontmatter: string | null; body: string } {
  const lines = text.split("\n");
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i]!.trim() === "---") {
        return { frontmatter: lines.slice(1, i).join("\n"), body: lines.slice(i + 1).join("\n") };
      }
    }
  }
  return { frontmatter: null, body: text };
}

export function parseNote(text: string): ParsedNote {
  const { frontmatter, body } = splitNote(text.replace(/\r\n/g, "\n"));
  if (frontmatter === null) return { frontmatter, data: {}, error: null, body };
  try {
    // CORE_SCHEMA keeps dates such as 2026-12-08 as text, as they are written.
    const data = loadYaml(frontmatter, { schema: CORE_SCHEMA }) ?? {};
    if (typeof data !== "object" || Array.isArray(data)) return { frontmatter, data: {}, error: "frontmatter is not a list of properties", body };
    return { frontmatter, data: data as Props, error: null, body };
  } catch (e) {
    return { frontmatter, data: {}, error: `frontmatter is not valid YAML: ${(e as Error).message.split("\n")[0]}`, body };
  }
}

/** Link targets in a value: text, or lists of text, as properties hold them. */
export function linksIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(linksIn);
  if (typeof value === "string") return [...value.matchAll(LINK_RE)].map((m) => m[1]!.trim());
  return [];
}

/** vault.py's fold(): case-insensitive and accent-insensitive, for matching names. */
export function fold(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

export interface Heading {
  level: number;
  text: string;
}

export function headingsOf(body: string): Heading[] {
  const out: Heading[] = [];
  let fence = false;
  for (const line of body.split("\n")) {
    if (line.startsWith("```")) {
      fence = !fence;
      continue;
    }
    const m = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (m && !fence) out.push({ level: m[1]!.length, text: m[2]! });
  }
  return out;
}

/** A value is empty as Elma Entry and vault.py see it: null, "", [] or a list of empties. */
export function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.every(isEmpty);
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

// ------------------------------------------------------------------ years

const YEAR = String.raw`(\d{1,4})( B\.S\.)?`;

/** '905', 'Winter 19, 905', '838–849', '120 B.S.' → the first year (B.S. negative); null if none. */
export function yearValue(text: unknown): number | null {
  if (typeof text === "number") return Number.isInteger(text) ? text : null;
  if (typeof text !== "string") return null;
  const s = text.replace(/^\s*(?:[A-Z][a-z]+ \d{1,2}|Year Day), /, "");
  const m = new RegExp(YEAR).exec(s);
  if (!m) return null;
  return m[2] ? -Number(m[1]) : Number(m[1]);
}

const START_KEYS = ["born", "start", "founded", "established", "built", "made", "introduced", "first-recorded", "date"];
const END_KEYS = ["died", "end", "ended", "abolished", "destroyed", "extinct", "lost", "date"];

/** Years in parentheses after a dated list entry: "(853–883)", "(838–)", "(900)". */
function entrySpan(entry: string): [number | null, number | null] | null {
  const m = new RegExp(String.raw`\(\s*${YEAR}\s*(?:([–-])\s*(?:${YEAR})?)?\s*\)\s*$`).exec(entry);
  if (!m) return null;
  const a = m[2] ? -Number(m[1]) : Number(m[1]);
  if (!m[3]) return [a, a];
  const b = m[4] ? (m[5] ? -Number(m[4]) : Number(m[4])) : null;
  return [a, b];
}

/**
 * The years a note covers, for the year filter: from its first start-like date
 * (born, founded, start…) to its last end-like one (died, ended…), widened by
 * dated list entries. An open end (alive, still standing) stays open.
 */
export function yearSpan(data: Props): { from: number | null; to: number | null } | null {
  let from: number | null = null;
  let to: number | null = null;
  let found = false;
  let openEnd = false;
  for (const k of START_KEYS) {
    const y = yearValue(data[k]);
    if (y !== null) {
      from = from === null ? y : Math.min(from, y);
      found = true;
    }
  }
  for (const k of END_KEYS) {
    const y = yearValue(data[k]);
    if (y !== null) {
      to = to === null ? y : Math.max(to, y);
      found = true;
    }
  }
  for (const value of Object.values(data)) {
    if (!Array.isArray(value)) continue;
    for (const entry of value) {
      if (typeof entry !== "string") continue;
      const span = entrySpan(entry);
      if (!span) continue;
      found = true;
      from = from === null ? span[0] : Math.min(from, span[0]!);
      if (span[1] === null) openEnd = true;
      else to = to === null ? span[1] : Math.max(to, span[1]);
    }
  }
  if (!found) return null;
  if (openEnd) to = null;
  return { from, to };
}

export function coversYear(span: { from: number | null; to: number | null } | null, year: number): boolean {
  if (!span) return false;
  return (span.from === null || span.from <= year) && (span.to === null || year <= span.to);
}
