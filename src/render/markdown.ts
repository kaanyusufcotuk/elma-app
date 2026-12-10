// Notes rendered as Obsidian's reading view renders them, with the class names
// the Elma theme styles (.markdown-rendered, .internal-link, .callout, .tag…).
// markdown-it does CommonMark and tables; the Obsidian syntax is added here:
// [[wiki links]], ![[embeds]], > [!callouts], - [ ] tasks, #tags, ==highlights==,
// %%comments%%, and the elma-map block (a placeholder until the Maps milestone).
//
// Raw HTML in notes is not rendered (html: false): a note is data, and a script
// in one could reach the native plugin.
import MarkdownIt from "markdown-it";
import type { StateCore, StateInline, Token } from "markdown-it";
import { headingId, missingHref, noteHref, searchHref } from "../links.ts";
import { isAudio, isImage, type Note, type VaultIndex } from "../vault/index.ts";
import { isEmpty } from "../vault/parse.ts";

export interface RenderEnv {
  [key: string]: unknown;
  index: VaultIndex;
  note?: Note;
  /** Embedding depth, so a note embedding itself stops. */
  depth?: number;
}

interface WikiTarget {
  target: string;
  heading: string;
  alias: string | null;
}

function parseWiki(inner: string): WikiTarget {
  let alias: string | null = null;
  const bar = inner.search(/\\?\|/);
  let ref = inner;
  if (bar >= 0) {
    alias = inner.slice(bar).replace(/^\\?\|/, "");
    ref = inner.slice(0, bar);
  }
  const hash = ref.search(/[#^]/);
  const target = (hash >= 0 ? ref.slice(0, hash) : ref).trim();
  const heading = hash >= 0 ? ref.slice(hash + 1).replace(/^#+/, "").trim() : "";
  return { target, heading, alias };
}

function wikiRule(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  let p = state.pos;
  let embed = false;
  if (src.charCodeAt(p) === 0x21 /* ! */) {
    embed = true;
    p++;
  }
  if (src.charCodeAt(p) !== 0x5b || src.charCodeAt(p + 1) !== 0x5b) return false;
  const end = src.indexOf("]]", p + 2);
  if (end < 0 || end > state.posMax) return false;
  const inner = src.slice(p + 2, end);
  if (!inner.trim() || inner.includes("\n") || inner.includes("[[")) return false;
  if (!silent) {
    const t = state.push(embed ? "wiki_embed" : "wiki_link", "", 0);
    t.meta = parseWiki(inner) as unknown as Record<string, unknown>;
  }
  state.pos = end + 2;
  return true;
}

function tagRule(state: StateInline, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x23 /* # */) return false;
  const prev = state.pos > 0 ? state.src[state.pos - 1]! : " ";
  if (!/[\s(]/.test(prev)) return false;
  const m = /^#([\p{L}\p{N}_/-]+)/u.exec(state.src.slice(state.pos, state.posMax));
  if (!m || /^\d+$/.test(m[1]!)) return false;
  if (!silent) state.push("tag", "", 0).content = m[1]!;
  state.pos += m[0].length;
  return true;
}

function markRule(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x3d || src.charCodeAt(start + 1) !== 0x3d) return false;
  const end = src.indexOf("==", start + 2);
  if (end < 0 || end + 2 > state.posMax || end === start + 2) return false;
  if (!silent) {
    state.push("mark_open", "mark", 1);
    const max = state.posMax;
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = max;
    state.push("mark_close", "mark", -1);
  }
  state.pos = end + 2;
  return true;
}

const CALLOUT_RE = /^\[!([\w-]+)\]([+-]?)[ \t]*(.*)$/;

/** > [!type] Title → a callout; runs before inline parsing, on the paragraph's source. */
function calloutRule(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const open = tokens[i]!;
    if (open.type !== "blockquote_open") continue;
    const inline = tokens[i + 2];
    if (tokens[i + 1]?.type !== "paragraph_open" || inline?.type !== "inline") continue;
    const [first, ...rest] = inline.content.split("\n");
    const m = CALLOUT_RE.exec(first!);
    if (!m) continue;
    const type = m[1]!.toLowerCase();
    open.meta = { callout: type, title: m[3]!.trim() || type.charAt(0).toUpperCase() + type.slice(1) };
    for (let j = i + 1; j < tokens.length; j++) {
      if (tokens[j]!.type === "blockquote_close" && tokens[j]!.level === open.level) {
        tokens[j]!.meta = { callout: type };
        break;
      }
    }
    if (rest.join("").trim()) inline.content = rest.join("\n");
    else tokens.splice(i + 1, 3);
  }
}

/** - [ ] / - [x] list items, and ids on headings. Runs after inline parsing. */
function afterInlineRule(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === "heading_open") {
      const text = tokens[i + 1]?.content ?? "";
      t.attrSet("id", headingId(text));
    }
    if (t.type !== "inline" || tokens[i - 1]?.type !== "paragraph_open" || tokens[i - 2]?.type !== "list_item_open") continue;
    const first = t.children?.[0];
    if (!first || first.type !== "text") continue;
    const m = /^\[([ xX])\]\s/.exec(first.content);
    if (!m) continue;
    const checked = m[1] !== " ";
    first.content = first.content.slice(m[0].length);
    const li = tokens[i - 2]!;
    li.attrJoin("class", checked ? "task-list-item is-checked" : "task-list-item");
    li.attrSet("data-task", checked ? "x" : " ");
    const box = new state.Token("html_inline", "", 0);
    box.content = `<input type="checkbox" class="task-list-item-checkbox" disabled${checked ? " checked" : ""}> `;
    t.children!.unshift(box);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The lines of one section: from its heading to the next heading of the same or a higher level. */
export function sectionOf(body: string, heading: string): string | null {
  const lines = body.split("\n");
  const want = heading.trim().toLowerCase();
  let start = -1;
  let level = 0;
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.startsWith("```")) fence = !fence;
    const m = fence ? null : /^(#{1,6})\s+(.*?)\s*$/.exec(lines[i]!);
    if (!m) continue;
    if (start < 0) {
      if (m[2]!.toLowerCase() === want) {
        start = i;
        level = m[1]!.length;
      }
    } else if (m[1]!.length <= level) {
      return lines.slice(start, i).join("\n");
    }
  }
  return start < 0 ? null : lines.slice(start).join("\n");
}

function createMarkdown() {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });
  md.inline.ruler.before("link", "wikilink", wikiRule);
  md.inline.ruler.before("link", "mark", markRule);
  md.inline.ruler.push("tag", tagRule);
  md.core.ruler.after("block", "callout", calloutRule);
  md.core.ruler.push("after_inline", afterInlineRule);

  const r = md.renderer.rules;

  r.wiki_link = (tokens, idx, _o, e) => {
    const env = e as unknown as RenderEnv;
    const { target, heading, alias } = tokens[idx]!.meta as unknown as WikiTarget;
    const label = escapeHtml(alias ?? (heading ? (target ? `${target} › ${heading}` : heading) : target));
    if (!target && heading && env.note) {
      return `<a class="internal-link" href="${escapeHtml(noteHref(env.note.path, heading))}">${label}</a>`;
    }
    const note = env.index.resolveNote(target);
    if (note) {
      return `<a class="internal-link" data-href="${escapeHtml(target)}" href="${escapeHtml(noteHref(note.path, heading || undefined))}">${label}</a>`;
    }
    const media = env.index.resolveMedia(target);
    if (media) {
      return `<a class="internal-link" href="${escapeHtml(env.index.source.mediaUrl(media))}" target="_blank" rel="noopener">${label}</a>`;
    }
    return `<a class="internal-link is-unresolved" data-href="${escapeHtml(target)}" href="${escapeHtml(missingHref(target))}">${label}</a>`;
  };

  r.wiki_embed = (tokens, idx, _o, e) => {
    const env = e as unknown as RenderEnv;
    const { target, heading, alias } = tokens[idx]!.meta as unknown as WikiTarget;
    if (isImage(target) || isAudio(target)) {
      const media = env.index.resolveMedia(target);
      if (!media) return `<span class="internal-embed is-unresolved">${escapeHtml(target)}</span>`;
      const src = escapeHtml(env.index.source.mediaUrl(media));
      if (isAudio(target)) return `<span class="internal-embed media-embed"><audio controls preload="none" src="${src}"></audio></span>`;
      const size = alias && /^(\d+)(?:x(\d+))?$/.exec(alias.trim());
      const width = size ? ` width="${size[1]}"` : "";
      const alt = escapeHtml(alias && !size ? alias : target);
      return `<span class="internal-embed image-embed"><img src="${src}" alt="${alt}" loading="lazy"${width}></span>`;
    }
    const note = env.index.resolveNote(target);
    if (!note) {
      return `<span class="internal-embed is-unresolved"><a class="internal-link is-unresolved" href="${escapeHtml(missingHref(target))}">${escapeHtml(target)}</a></span>`;
    }
    const depth = env.depth ?? 0;
    const title = `<a class="internal-link" href="${escapeHtml(noteHref(note.path, heading || undefined))}">${escapeHtml(heading ? `${note.title} › ${heading}` : note.title)}</a>`;
    if (depth >= 2 || note === env.note) {
      return `<div class="internal-embed markdown-embed"><div class="markdown-embed-title">${title}</div></div>`;
    }
    const src = heading ? (sectionOf(note.body, heading) ?? "") : note.body;
    const inner = md.render(stripComments(src), { ...env, note, depth: depth + 1 });
    return `<div class="internal-embed markdown-embed"><div class="markdown-embed-title">${title}</div><div class="markdown-embed-content">${inner}</div></div>`;
  };

  r.tag = (tokens, idx) => {
    const tag = tokens[idx]!.content;
    return `<a class="tag" href="${escapeHtml(searchHref(`#${tag}`))}">#${escapeHtml(tag)}</a>`;
  };

  const defaultBlockquoteOpen = r.blockquote_open ?? ((t, i, o, _e, self) => self.renderToken(t, i, o));
  const defaultBlockquoteClose = r.blockquote_close ?? ((t, i, o, _e, self) => self.renderToken(t, i, o));
  r.blockquote_open = (tokens, idx, opts, env, self) => {
    const meta = tokens[idx]!.meta as { callout?: string; title?: string } | null;
    if (!meta?.callout) return defaultBlockquoteOpen(tokens, idx, opts, env, self);
    const title = md.renderInline(meta.title ?? "", env);
    return `<div class="callout" data-callout="${escapeHtml(meta.callout)}"><div class="callout-title"><div class="callout-title-inner">${title}</div></div><div class="callout-content">\n`;
  };
  r.blockquote_close = (tokens, idx, opts, env, self) => {
    const meta = tokens[idx]!.meta as { callout?: string } | null;
    if (!meta?.callout) return defaultBlockquoteClose(tokens, idx, opts, env, self);
    return "</div></div>\n";
  };

  const defaultFence = r.fence!;
  r.fence = (tokens, idx, opts, env, self) => {
    const t: Token = tokens[idx]!;
    if (t.info.trim().split(/\s+/)[0] === "elma-map") {
      const continent = /^continent:\s*(.+)$/m.exec(t.content)?.[1]?.trim() ?? "the world";
      const note = (env as RenderEnv | undefined)?.note;
      const open = note ? `<p><a class="elma-button" href="${escapeHtml(`#/map?${new URLSearchParams({ p: note.path })}`)}">Open the map</a></p>` : "";
      return (
        `<div class="elma-map-placeholder"><p class="elma-map-placeholder-title">Map of ${escapeHtml(continent)}</p>` +
        `<p>Layers, markers, provinces and colouring, on the whole screen.</p>${open}</div>\n`
      );
    }
    return defaultFence(tokens, idx, opts, env, self);
  };

  const defaultLinkOpen = r.link_open ?? ((t, i, o, _e, self) => self.renderToken(t, i, o));
  r.link_open = (tokens, idx, opts, env, self) => {
    const t = tokens[idx]!;
    const href = String(t.attrGet("href") ?? "");
    if (/^https?:/i.test(href)) {
      t.attrSet("target", "_blank");
      t.attrSet("rel", "noopener");
      t.attrJoin("class", "external-link");
    }
    return defaultLinkOpen(tokens, idx, opts, env, self);
  };

  return md;
}

let shared: ReturnType<typeof createMarkdown> | undefined;
const markdown = (): ReturnType<typeof createMarkdown> => (shared ??= createMarkdown());

/** Obsidian comments (%%…%%) are never shown. */
export function stripComments(src: string): string {
  return src.replace(/%%[\s\S]*?%%/g, "");
}

/** A note's body as HTML (without its properties). */
export function renderBody(note: Note, index: VaultIndex): string {
  return markdown().render(stripComments(note.body), { index, note, depth: 0 } satisfies RenderEnv);
}

/** Markdown that is not a note (a pull request's description); links resolve against the vault. */
export function renderMarkdown(src: string, index: VaultIndex): string {
  return markdown().render(stripComments(src), { index, depth: 0 } satisfies RenderEnv);
}

/** Inline Markdown (a property value) as HTML: links work, blocks do not. */
export function renderInline(text: string, index: VaultIndex, note?: Note): string {
  return markdown().renderInline(text, { index, note, depth: 0 } satisfies RenderEnv);
}

/**
 * The note's non-empty properties, as Obsidian's properties view lists them.
 * Milestone 3 replaces this with Elma Entry's infobox.
 */
export function renderProperties(note: Note, index: VaultIndex): string {
  const rows: string[] = [];
  for (const [key, value] of Object.entries(note.data)) {
    if (isEmpty(value)) continue;
    const values = (Array.isArray(value) ? value : [value]).filter((v) => !isEmpty(v));
    const cells = values
      .map((v) => (typeof v === "object" ? escapeHtml(JSON.stringify(v)) : renderInline(String(v), index, note)))
      .map((html) => `<span class="elma-property-value">${html}</span>`)
      .join("");
    rows.push(`<tr><th scope="row">${escapeHtml(key)}</th><td>${cells}</td></tr>`);
  }
  if (!rows.length) return "";
  return `<table class="elma-properties"><tbody>${rows.join("")}</tbody></table>`;
}
