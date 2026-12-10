// Elma Entry (reference/plugins/elma-entry/main.js), ported: what the entry
// header of a Canon note shows, worked out from its properties. The rules are
// the plugin's own, kept in its words where possible; drawing is in view.ts.
import { isEmpty, type Props } from "../vault/parse.ts";
import type { Note, VaultIndex } from "../vault/index.ts";

const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif"];
const AUDIO_EXT = ["mp3", "ogg", "oga", "opus", "wav", "m4a", "aac", "flac", "webm"];

// Properties the infobox does not list as rows: shown elsewhere (title line, image, epigraph, music)
// or bookkeeping.
export const NOT_ROWS = new Set(["type", "subtype", "continent", "tags", "source", "created", "as-of",
  "map-location", "world-location", "image", "caption", "epigraph", "epigraph-source", "music", "gallery"]);
const LABELS: Record<string, string> = { aliases: "Also known as", "magic-type": "Type", "magic-families": "Families",
  family: "House", "part-of": "Part of", "located-in": "Located in", "holder-of": "Office of",
  "replaced-by": "Replaced by", "first-recorded": "First recorded" };
const TYPE_LABELS: Record<string, string> = { "true-canon": "True canon" };

type Group = [heading: string | null, keys: string[]];

// Infobox groups per note type: [heading, keys]. A null heading puts the rows at the top, unheaded.
// Properties a type has but no group names go under "Other", so nothing filled in is ever hidden.
export const GROUPS: Record<string, Group[]> = {
  person: [[null, ["aliases"]], ["Life", ["born", "died"]],
    ["Station", ["culture", "religion", "class", "occupation", "offices", "institutions"]],
    ["Family", ["family", "father", "mother", "spouse", "siblings", "children"]],
    ["Magic", ["magic-type", "magic-families"]]],
  state: [[null, ["aliases"]], ["Government", ["government", "capital", "ruler", "currency"]],
    ["People", ["culture", "religion", "population"]],
    ["History", ["founded", "ended", "predecessor", "successor", "part-of"]]],
  city: [[null, ["aliases"]], ["Government", ["state"]], ["People", ["culture", "religion", "population"]],
    ["History", ["founded"]]],
  region: [[null, ["aliases"]], ["Government", ["state", "part-of", "seat"]],
    ["People", ["culture", "religion", "population"]]],
  culture: [[null, ["aliases"]], ["Lands", ["homeland", "states"]], ["Society", ["religion", "language"]]],
  institution: [[null, ["aliases"]], ["Organisation", ["state", "seat", "leader", "part-of", "religion"]],
    ["History", ["founded", "ended"]]],
  family: [[null, ["aliases"]], ["House", ["head", "seat", "culture", "religion", "part-of"]],
    ["History", ["founder", "founded", "extinct"]]],
  belief: [[null, ["aliases"]], ["Organisation", ["head", "seat", "part-of"]], ["History", ["founder", "founded"]],
    ["Spread", ["states", "cultures"]]],
  event: [[null, ["aliases"]], ["When", ["start", "end"]], ["Where", ["places", "states"]],
    ["Who", ["parties"]], ["Context", ["part-of"]]],
  war: [[null, ["aliases"]], ["When", ["start", "end"]], ["Where", ["theatres", "states"]],
    ["Outcome", ["result", "casualties"]], ["Context", ["part-of"]]],
  document: [[null, ["aliases"]], ["Text", ["genre", "date", "author", "place"]], ["Origin", ["culture", "belief"]]],
  object: [[null, ["aliases"]], ["Making", ["maker", "made", "material"]], ["Keeping", ["owner", "location"]]],
  occupation: [[null, ["aliases"]], ["Work", ["class", "wage", "cultures", "places", "replaced-by"]],
    ["Magic", ["magic-type", "magic-families"]]],
  office: [[null, ["aliases", "title", "holder-of", "seat"]], ["History", ["established", "abolished"]]],
  place: [[null, ["aliases"]], ["Location", ["located-in", "state", "owner"]], ["History", ["built", "destroyed"]]],
  technology: [[null, ["aliases"]], ["History", ["introduced", "origin", "inventor", "lost"]],
    ["Use", ["spread", "replaces"]]],
  magic: [[null, ["aliases"]], ["Magic", ["magic-type", "magic-families"]], ["Practice", ["cultures", "first-recorded"]]],
};

// ------------------------------------------------------------------ helpers

export const isUrl = (s: unknown): boolean => /^https?:\/\//i.test(String(s ?? "").trim());
const extOf = (s: string): string => (String(s).split(/[?#]/)[0]!.split(".").pop() || "").toLowerCase();
const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const listOf = (v: unknown): string[] =>
  isEmpty(v) ? [] : ([] as unknown[]).concat(v).filter((x) => !isEmpty(x)).map(String);
export const label = (key: string): string => LABELS[key] || capitalise(key.replace(/-/g, " "));
// "[[Images/Pierre.png|Pierre]]" → "Images/Pierre.png"
export const linkTarget = (s: unknown): string =>
  String(s ?? "").trim().replace(/^!?\[\[/, "").replace(/\]\]$/, "").split("|")[0]!.trim();
export const linkAlias = (s: unknown): string | null => {
  const m = /^!?\[\[[^\]|]*\|([^\]]*)\]\]$/.exec(String(s));
  return m ? m[1]!.trim() : null;
};

// Year of a date value: "Winter 19, 905" → 905, "120 B.S." → -120, 838 → 838.
const SEASONS = ["winter", "spring", "summer", "autumn"];
interface DateParts {
  year: number;
  season?: number;
  day?: number;
}
export function parseDate(v: unknown): DateParts | null {
  if (typeof v === "number") return { year: v };
  const s = String(v ?? "").trim();
  const m = /^(?:([A-Za-z]+) (\d{1,2}), )?(\d{1,4})( B\.S\.)?$/.exec(s);
  if (!m) return null;
  const year = m[4] ? -parseInt(m[3]!, 10) : parseInt(m[3]!, 10);
  const season = m[1] ? SEASONS.indexOf(m[1].toLowerCase()) : -1;
  return season >= 0 ? { year, season, day: parseInt(m[2]!, 10) } : { year };
}

// "aged 24" with full dates, "aged 23–24" with years only. There is no year 0 (D4).
export function ageText(born: unknown, died: unknown): string {
  const a = parseDate(born);
  const b = parseDate(died);
  if (!a || !b) return "";
  let years = b.year - a.year - (a.year < 0 && b.year > 0 ? 1 : 0);
  if (years < 0) return "";
  if (a.season !== undefined && b.season !== undefined) {
    if (b.season < a.season || (b.season === a.season && b.day! < a.day!)) years -= 1;
    return `aged ${years}`;
  }
  return years === 0 ? "aged 0" : `aged ${years - 1}–${years}`;
}

// Google Drive: a file's share link becomes a picture address. The file must be shared
// with "Anyone with the link".
export function driveId(url: string): string | null {
  const m = /(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?(?:.*&)?id=|uc\?(?:.*&)?id=|thumbnail\?(?:.*&)?id=)([\w-]{10,})/.exec(String(url));
  return m ? m[1]! : null;
}
export const isDriveFolder = (url: string): boolean => /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\//.test(String(url));

export const DRIVE_FAILED = "The Drive image did not load. In Drive, share it with “Anyone with the link”.";

/** One picture: the addresses to try in turn for a thumbnail and for the viewer, or why there is none. */
export interface Picture {
  thumb: string[];
  big: string[];
  drive: boolean;
  error?: string;
}

const driveAt = (id: string, w: number): string[] => [
  `https://drive.google.com/thumbnail?id=${id}&sz=w${w}`,
  `https://lh3.googleusercontent.com/d/${id}=w${w}`,
];

// One picture (a Drive share link, another web address or a vault image).
export function picture(index: VaultIndex, s: string, width: number): Picture {
  s = String(s ?? "").trim();
  if (isUrl(s) && isDriveFolder(s)) {
    return { thumb: [], big: [], drive: true, error: "This is a Drive folder link. Open the image in Drive and copy the image's own link." };
  }
  const id = isUrl(s) ? driveId(s) : null;
  if (id) return { drive: true, thumb: driveAt(id, width), big: [...driveAt(id, 3000), ...driveAt(id, width)] };
  if (isUrl(s)) return { drive: false, thumb: [s], big: [s] };
  const path = index.resolveMedia(linkTarget(s));
  if (path && IMAGE_EXT.includes(extOf(path))) {
    const src = index.source.mediaUrl(path);
    return { drive: false, thumb: [src], big: [src] };
  }
  return { thumb: [], big: [], drive: false, error: `Image not found: ${linkTarget(s)}` };
}

// One `gallery` item → { caption, ref, vault }:
//   "[Caption](https://…)", "https://…", "[[Name.png|Caption]]", "[[Name.png]]"
export function parseGallery(item: string): { caption: string; ref: string; vault: boolean } {
  const s = String(item).trim();
  const md = /^\[([^\]]*)\]\((\S+?)\)$/.exec(s);
  if (md) return { caption: md[1]!.trim(), ref: md[2]!, vault: false };
  if (isUrl(s)) return { caption: "", ref: s, vault: false };
  return { caption: linkAlias(s) || "", ref: s, vault: true };
}

// A readable name for a streaming or other link.
export function siteName(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Listen";
  }
  const known: Record<string, string> = { "youtube.com": "YouTube", "youtu.be": "YouTube", "music.youtube.com": "YouTube Music",
    "open.spotify.com": "Spotify", "spotify.com": "Spotify", "soundcloud.com": "SoundCloud",
    "music.apple.com": "Apple Music", "bandcamp.com": "Bandcamp" };
  if (known[host]) return known[host];
  if (host.endsWith(".bandcamp.com")) return "Bandcamp";
  return host;
}

// A player for a streaming link: { src, height } or null.
export function embedFor(url: string): { src: string; height: number } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\./, "");
  const path = u.pathname;
  if (host === "youtu.be" || host.endsWith("youtube.com")) {
    const list = u.searchParams.get("list");
    const id = host === "youtu.be" ? path.slice(1).split("/")[0]
      : u.searchParams.get("v") || (/^\/(?:embed|shorts|live)\/([\w-]+)/.exec(path) || [])[1];
    if (id) return { src: `https://www.youtube.com/embed/${id}?rel=0${list ? `&list=${list}` : ""}`, height: 190 };
    if (list) return { src: `https://www.youtube.com/embed/videoseries?list=${list}`, height: 190 };
    return null;
  }
  if (host === "open.spotify.com") {
    const m = /^\/(?:intl-[\w-]+\/)?(track|album|playlist|episode|show|artist)\/(\w+)/.exec(path);
    return m ? { src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, height: m[1] === "track" || m[1] === "episode" ? 152 : 352 } : null;
  }
  if (host === "soundcloud.com") {
    const many = /\/sets\//.test(path);
    return { src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&visual=false&show_comments=false`, height: many ? 300 : 166 };
  }
  if (host === "music.apple.com") {
    return { src: `https://embed.music.apple.com${path}${u.search}`, height: u.searchParams.get("i") || /\/song\//.test(path) ? 175 : 450 };
  }
  const drive = driveId(url);
  if (drive) return { src: `https://drive.google.com/file/d/${drive}/preview`, height: 120 };
  return null;
}

/** One music item: what plays (in the dock) or opens (in the browser). */
export interface Track {
  title: string;
  /** Identifies the track in the dock; null when it only opens outside. */
  key: string | null;
  audio?: string;
  embed?: { src: string; height: number };
  href?: string;
  missing?: boolean;
}

// One `music` item → a track.
export function parseMusic(item: string, index: VaultIndex): Track {
  const s = String(item).trim();
  const md = /^\[([^\]]*)\]\((\S+?)\)$/.exec(s);
  const web = (title: string, url: string): Track => {
    if (AUDIO_EXT.includes(extOf(url))) return { title, key: url, audio: url };
    const embed = embedFor(url);
    return embed ? { title, key: embed.src, embed, href: url } : { title, key: null, href: url };
  };
  if (md) {
    const [, title, url] = md;
    return web(title || (AUDIO_EXT.includes(extOf(url!)) ? url! : siteName(url!)), url!);
  }
  if (isUrl(s)) {
    if (!AUDIO_EXT.includes(extOf(s))) return web(siteName(s), s);
    const last = s.split(/[?#]/)[0]!.split("/").pop()!.replace(/\.[^.]+$/, "");
    let title = last;
    try {
      title = decodeURIComponent(last);
    } catch {
      // keep
    }
    return { title, key: s, audio: s };
  }
  const path = index.resolveMedia(linkTarget(s));
  if (path && AUDIO_EXT.includes(extOf(path))) {
    const src = index.source.mediaUrl(path);
    return { title: linkAlias(s) || path.replace(/^.*\//, "").replace(/\.[^.]+$/, ""), key: src, audio: src };
  }
  return { title: linkAlias(s) || linkTarget(s), key: null, missing: true };
}

// ------------------------------------------------------------------ the entry

export interface InfoboxRow {
  key: string;
  label: string;
  /** Inline Markdown, one per list item. */
  values: string[];
  /** "(aged 24)" after a person's death date. */
  note?: string;
}

export interface Entry {
  name: string;
  /** Inline Markdown: "Person · [[Monsplana]]". */
  kind: string;
  image: (Picture & { caption: string | null }) | null;
  groups: { heading: string | null; rows: InfoboxRow[] }[];
  music: Track[];
  epigraph: { text: string; source: string | null } | null;
  gallery: { caption: string; picture: Picture }[];
}

/** Elma Entry draws the header on Canon notes only, and not on registers (type: agenda). */
export function hasEntry(note: Note): boolean {
  return note.path.startsWith("Canon/") && note.data.type !== "agenda";
}

export function entryOf(note: Note, index: VaultIndex): Entry {
  const fm: Props = note.data;
  const type = String(fm.type ?? "");
  const kindParts = [fm.subtype, TYPE_LABELS[type] || (type && capitalise(type))].filter((x) => !isEmpty(x)).map(String);
  const top = [kindParts.length ? capitalise(kindParts[0]!) : ""];
  const continent = listOf(fm.continent)[0];
  if (continent && linkTarget(continent) !== note.title) top.push(continent);

  const imageRef = listOf(fm.image)[0];
  const image = imageRef ? { ...picture(index, imageRef, 1200), caption: isEmpty(fm.caption) ? null : String(fm.caption) } : null;

  const filled = Object.keys(fm).filter((k) => !NOT_ROWS.has(k) && !isEmpty(fm[k]));
  const groups: Group[] = (GROUPS[type] || [[null, ["aliases"]]]).map(([h, ks]) => [h, ks.filter((k) => filled.includes(k))]);
  const named = new Set(groups.flatMap(([, ks]) => ks));
  const rest = filled.filter((k) => !named.has(k));
  if (rest.length) groups.push([groups.some(([h]) => h) ? "Other" : null, rest]);

  const epigraph = isEmpty(fm.epigraph)
    ? null
    : { text: String(fm.epigraph), source: isEmpty(fm["epigraph-source"]) ? null : String(fm["epigraph-source"]) };

  return {
    name: note.title,
    kind: top.filter(Boolean).join(" · "),
    image,
    groups: groups
      .filter(([, keys]) => keys.length)
      .map(([heading, keys]) => ({
        heading,
        rows: keys.map((key) => {
          const row: InfoboxRow = { key, label: label(key), values: listOf(fm[key]) };
          if (key === "died" && type === "person") {
            const age = ageText(fm.born, fm.died);
            if (age) row.note = `(${age})`;
          }
          return row;
        }),
      })),
    music: listOf(fm.music).map((m) => parseMusic(m, index)),
    epigraph,
    gallery: listOf(fm.gallery).map((item) => {
      const g = parseGallery(item);
      return { caption: g.caption, picture: picture(index, g.ref, 800) };
    }),
  };
}
