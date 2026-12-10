"use strict";
// Elma Entry: the top of a Canon note in reading view.
//   - an infobox on the right, built from the note's non-empty properties in their template order;
//   - `image`, a Google Drive share link (or a vault image), shown at the head of the infobox, and `caption`;
//   - `epigraph` and `epigraph-source`, set as an epigraph beside the infobox;
//   - `music`, a list of vault audio files and links; YouTube, Spotify, SoundCloud, Apple Music and Drive links
//     play in a dock at the bottom right of the window, which stays while the note scrolls or changes;
//     other links open in a Web viewer tab (or the browser):
//       music: ["[[Fourneval Theme.mp3]]", "[Lament for Fourneval](https://…)", "https://…"]
//   - `gallery`, a list of pictures (Drive share links or vault images, each with an optional caption),
//     shown as a grid at the end of the note; a click opens the viewer, which steps through them:
//       gallery: ["[Fourneval in winter](https://drive.google.com/file/d/…/view)", "[[Fourneval.png|The harbour]]"]
// Notes are never rewritten except by the commands and menus below, which change one property line
// and keep the rest of the properties exactly as written.
// No build step; no dependency other than the Obsidian API.

const { Plugin, MarkdownRenderChild, MarkdownRenderer, MarkdownView, TFile, Menu, Modal, Notice, FuzzySuggestModal,
  PluginSettingTab, Setting, Keymap, normalizePath, debounce } = require("obsidian");

const MUSIC_FOLDER = "Music";
const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "avif"];
const AUDIO_EXT = ["mp3", "ogg", "oga", "opus", "wav", "m4a", "aac", "flac", "webm"];

// Properties the infobox does not list as rows: shown elsewhere (title line, image, epigraph, music)
// or bookkeeping.
const NOT_ROWS = new Set(["type", "subtype", "continent", "tags", "source", "created", "as-of",
  "map-location", "world-location", "image", "caption", "epigraph", "epigraph-source", "music", "gallery"]);
const LABELS = { aliases: "Also known as", "magic-type": "Type", "magic-families": "Families", family: "House",
  "part-of": "Part of", "located-in": "Located in", "holder-of": "Office of", "replaced-by": "Replaced by",
  "first-recorded": "First recorded" };
const TYPE_LABELS = { "true-canon": "True canon" };

// Infobox groups per note type: [heading, keys]. A null heading puts the rows at the top, unheaded.
// Properties a type has but no group names go under "Other", so nothing filled in is ever hidden.
const GROUPS = {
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

// Year of a date value: "Winter 19, 905" → 905, "120 B.S." → -120, 838 → 838.
const SEASONS = ["winter", "spring", "summer", "autumn"];
function parseDate(v) {
  if (typeof v === "number") return { year: v };
  const s = String(v ?? "").trim();
  const m = s.match(/^(?:([A-Za-z]+) (\d{1,2}), )?(\d{1,4})( B\.S\.)?$/);
  if (!m) return null;
  const year = m[4] ? -parseInt(m[3], 10) : parseInt(m[3], 10);
  const season = m[1] ? SEASONS.indexOf(m[1].toLowerCase()) : -1;
  return season >= 0 ? { year, season, day: parseInt(m[2], 10) } : { year };
}
// "aged 24" with full dates, "aged 23–24" with years only. There is no year 0 (D4).
function ageText(born, died) {
  const a = parseDate(born), b = parseDate(died);
  if (!a || !b) return "";
  let years = b.year - a.year - (a.year < 0 && b.year > 0 ? 1 : 0);
  if (years < 0) return "";
  if (a.season != null && b.season != null) {
    if (b.season < a.season || (b.season === a.season && b.day < a.day)) years -= 1;
    return `aged ${years}`;
  }
  return years === 0 ? "aged 0" : `aged ${years - 1}–${years}`;
}

// Google Drive: a file's share link becomes a picture address. The file must be shared
// with "Anyone with the link".
function driveId(url) {
  const m = String(url).match(/(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?(?:.*&)?id=|uc\?(?:.*&)?id=|thumbnail\?(?:.*&)?id=)([\w-]{10,})/);
  return m ? m[1] : null;
}
const isDriveFolder = (url) => /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\//.test(String(url));

const DRIVE_FAILED = "The Drive image did not load. In Drive, share it with “Anyone with the link”.";

// One picture (a Drive share link, another web address or a vault image) → { thumb, big, drive }, the
// addresses to try in turn, or { error }.
function picture(app, s, sourcePath, width) {
  s = String(s ?? "").trim();
  if (isUrl(s) && isDriveFolder(s)) return { error: "This is a Drive folder link. Open the image in Drive and copy the image's own link." };
  const id = isUrl(s) ? driveId(s) : null;
  if (id) {
    const at = (w) => [`https://drive.google.com/thumbnail?id=${id}&sz=w${w}`, `https://lh3.googleusercontent.com/d/${id}=w${w}`];
    return { drive: true, thumb: at(width), big: [...at(3000), ...at(width)] };
  }
  if (isUrl(s)) return { thumb: [s], big: [s] };
  const file = app.metadataCache.getFirstLinkpathDest(linkTarget(s), sourcePath);
  if (file instanceof TFile && IMAGE_EXT.includes(file.extension.toLowerCase())) {
    const src = app.vault.getResourcePath(file);
    return { thumb: [src], big: [src] };
  }
  return { error: `Image not found: ${linkTarget(s)}` };
}

// Sets an <img>'s source, trying each address in turn; `failed` runs when none loads.
function loadInto(img, sources, failed) {
  let tried = 0;
  img.addEventListener("error", () => { if (++tried < sources.length) img.src = sources[tried]; else failed(); });
  img.src = sources[0];
}

// One `gallery` item → { caption, ref, vault }:
//   "[Caption](https://…)", "https://…", "[[Name.png|Caption]]", "[[Name.png]]"
function parseGallery(item) {
  const s = String(item).trim();
  const md = s.match(/^\[([^\]]*)\]\((\S+?)\)$/);
  if (md) return { caption: md[1].trim(), ref: md[2] };
  if (isUrl(s)) return { caption: "", ref: s };
  return { caption: linkAlias(s) || "", ref: s, vault: true };
}
// The other way round. Brackets and bars would break the link, so they are left out of the caption.
function galleryItem(caption, ref, vault) {
  const c = String(caption || "").replace(/[[\]|]/g, "").trim();
  if (vault) return c ? `[[${linkTarget(ref)}|${c}]]` : `[[${linkTarget(ref)}]]`;
  return c ? `[${c}](${ref})` : ref;
}

const DEFAULTS = { hideProperties: true };

const isUrl = (s) => /^https?:\/\//i.test(String(s ?? "").trim());
const extOf = (s) => (String(s).split(/[?#]/)[0].split(".").pop() || "").toLowerCase();
const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const empty = (v) => v == null || (typeof v === "string" && v.trim() === "")
  || (Array.isArray(v) && v.every(empty));
const listOf = (v) => (empty(v) ? [] : [].concat(v).filter((x) => !empty(x)).map(String));
const label = (key) => LABELS[key] || capitalise(key.replace(/-/g, " "));
// "[[Images/Pierre.png|Pierre]]" → "Images/Pierre.png"
const linkTarget = (s) => String(s ?? "").trim().replace(/^!?\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim();
const linkAlias = (s) => { const m = String(s).match(/^!?\[\[[^\]|]*\|([^\]]*)\]\]$/); return m ? m[1].trim() : null; };

// A readable name for a streaming or other link.
function siteName(url) {
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return "Listen"; }
  const known = { "youtube.com": "YouTube", "youtu.be": "YouTube", "music.youtube.com": "YouTube Music",
    "open.spotify.com": "Spotify", "spotify.com": "Spotify", "soundcloud.com": "SoundCloud",
    "music.apple.com": "Apple Music", "bandcamp.com": "Bandcamp" };
  if (known[host]) return known[host];
  if (host.endsWith(".bandcamp.com")) return "Bandcamp";
  return host;
}

// A player that can sit inside the infobox for a streaming link: { src, height } or null.
function embedFor(url) {
  let u;
  try { u = new URL(url); } catch (e) { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, "");
  const path = u.pathname;
  if (host === "youtu.be" || host.endsWith("youtube.com")) {
    const list = u.searchParams.get("list");
    const id = host === "youtu.be" ? path.slice(1).split("/")[0]
      : u.searchParams.get("v") || (path.match(/^\/(?:embed|shorts|live)\/([\w-]+)/) || [])[1];
    if (id) return { src: `https://www.youtube.com/embed/${id}?rel=0${list ? `&list=${list}` : ""}`, height: 190 };
    if (list) return { src: `https://www.youtube.com/embed/videoseries?list=${list}`, height: 190 };
    return null;
  }
  if (host === "open.spotify.com") {
    const m = path.match(/^\/(?:intl-[\w-]+\/)?(track|album|playlist|episode|show|artist)\/(\w+)/);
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

// One `music` item → { title, src (playable), href (opened outside) }
function parseMusic(item, plugin, sourcePath) {
  const s = String(item).trim();
  const md = s.match(/^\[([^\]]*)\]\((\S+?)\)$/);
  if (md) {
    const [, title, url] = md;
    return AUDIO_EXT.includes(extOf(url)) ? { title: title || url, src: url } : { title: title || siteName(url), href: url };
  }
  if (isUrl(s)) {
    if (!AUDIO_EXT.includes(extOf(s))) return { title: siteName(s), href: s };
    const last = s.split(/[?#]/)[0].split("/").pop().replace(/\.[^.]+$/, "");
    let title = last;
    try { title = decodeURIComponent(last); } catch (e) { /* keep */ }
    return { title, src: s };
  }
  const file = plugin.app.metadataCache.getFirstLinkpathDest(linkTarget(s), sourcePath);
  if (file instanceof TFile && AUDIO_EXT.includes(file.extension.toLowerCase())) {
    return { title: linkAlias(s) || file.basename, src: plugin.app.vault.getResourcePath(file) };
  }
  return { title: linkAlias(s) || linkTarget(s), missing: true };
}

// `part` is "infobox" (drawn in its own layer beside the page, see syncView) or "epigraph" (drawn in the
// note's first section, which reading view may take off the page once it has scrolled away).
class Entry extends MarkdownRenderChild {
  constructor(plugin, el, path, part) {
    super(el);
    this.plugin = plugin;
    this.app = plugin.app;
    this.path = path;
    this.part = part;
    this.no = 0;
    this.hoverPopover = null; // for page previews of the infobox's links
  }

  // The infobox sits outside the reading view's sections, where Obsidian's own link handling does not
  // reach, so its links are handled here: a click opens the note (Ctrl/Cmd-click or middle-click in a new
  // tab), Ctrl/Cmd-hover shows a page preview, and web links open as the music links do.
  handleLinks(el) {
    const linkOf = (e) => {
      const a = e.target instanceof Element ? e.target.closest("a") : null;
      return a && el.contains(a) ? a : null;
    };
    const open = (e, a, newTab) => {
      if (a.classList.contains("internal-link")) {
        e.preventDefault();
        const target = a.dataset.href || a.getAttribute("href");
        if (target) this.app.workspace.openLinkText(target, this.path, newTab ? "tab" : Keymap.isModEvent(e));
      } else if (a.classList.contains("external-link")) {
        e.preventDefault();
        const url = a.getAttribute("href");
        if (url) this.plugin.openLink(url);
      }
    };
    el.addEventListener("click", (e) => { const a = linkOf(e); if (a && e.button === 0) open(e, a, false); });
    el.addEventListener("auxclick", (e) => { const a = linkOf(e); if (a && e.button === 1) open(e, a, true); });
    el.addEventListener("mouseover", (e) => {
      const a = linkOf(e);
      if (!a || !a.classList.contains("internal-link")) return;
      this.app.workspace.trigger("hover-link", { event: e, source: "preview", hoverParent: this, targetEl: a,
        linktext: a.dataset.href || a.getAttribute("href"), sourcePath: this.path });
    });
  }

  onload() {
    this.refresh();
    this.registerEvent(this.app.metadataCache.on("changed", (f) => { if (f.path === this.path) this.refresh(); }));
  }

  file() { return this.app.vault.getAbstractFileByPath(this.path); }

  // Renders markdown (links included) and drops the wrapping <p>.
  async md(text, target) {
    const tmp = createDiv();
    await MarkdownRenderer.render(this.app, String(text), tmp, this.path, this);
    const p = tmp.children.length === 1 && tmp.firstElementChild.tagName === "P" ? tmp.firstElementChild : tmp;
    while (p.firstChild) target.appendChild(p.firstChild);
  }

  // Renders into a detached box, then swaps it in; with overlapping refreshes only the last one stays.
  async refresh() {
    const no = ++this.no;
    const box = createDiv();
    await this.render(box);
    if (no !== this.no) return;
    this.containerEl.empty();
    while (box.firstChild) this.containerEl.appendChild(box.firstChild);
  }

  async render(el) {
    const f = this.file();
    if (!(f instanceof TFile)) return;
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter || {};
    if (fm.type === "agenda") return; // registers such as the Technology Timeline
    if (this.part === "epigraph") return this.renderEpigraph(el, fm);
    if (this.part === "gallery") return this.renderGallery(el, fm, f);

    const box = el.createDiv({ cls: "elma-infobox" });
    box.addEventListener("contextmenu", (e) => { e.preventDefault(); this.plugin.entryMenu(f).showAtMouseEvent(e); });
    this.handleLinks(box);

    box.createDiv({ cls: "elma-infobox-name", text: f.basename });
    const type = String(fm.type ?? "");
    const kind = [fm.subtype, TYPE_LABELS[type] || (type && capitalise(type))].filter((x) => !empty(x)).map(String);
    const top = [kind.length ? capitalise(kind[0]) : ""];
    const continent = listOf(fm.continent)[0];
    if (continent && linkTarget(continent) !== f.basename) top.push(continent);
    if (top.filter(Boolean).length) await this.md(top.filter(Boolean).join(" · "), box.createDiv({ cls: "elma-infobox-kind" }));

    // Image
    const image = listOf(fm.image)[0];
    if (image) {
      const figure = box.createDiv({ cls: "elma-infobox-image" });
      const id = isUrl(image) ? driveId(image) : null;
      if (isUrl(image) && isDriveFolder(image)) {
        figure.createDiv({ cls: "elma-missing", text: "This is a Drive folder link. Open the image in Drive and copy the image's own link." });
      } else if (id) {
        // Two Drive addresses for the same file; the second is tried if the first fails.
        const sources = [`https://drive.google.com/thumbnail?id=${id}&sz=w1200`, `https://lh3.googleusercontent.com/d/${id}=w1200`];
        const img = figure.createEl("img", { attr: { src: sources[0], alt: f.basename, referrerpolicy: "no-referrer" } });
        let tried = 0;
        img.addEventListener("error", () => {
          if (++tried < sources.length) { img.src = sources[tried]; return; }
          img.remove();
          figure.prepend(createDiv({ cls: "elma-missing", text: DRIVE_FAILED }));
        });
      } else {
        const src = isUrl(image) ? image : (() => {
          const file = this.app.metadataCache.getFirstLinkpathDest(linkTarget(image), this.path);
          return file instanceof TFile ? this.app.vault.getResourcePath(file) : null;
        })();
        if (src) figure.createEl("img", { attr: { src, alt: f.basename } });
        else figure.createDiv({ cls: "elma-missing", text: `Image not found: ${linkTarget(image)}` });
      }
      // Click: the viewer, with a larger copy from Drive when the image comes from there.
      const shown = figure.querySelector("img");
      if (shown) {
        shown.addClass("elma-zoomable");
        shown.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const big = id ? [`https://drive.google.com/thumbnail?id=${id}&sz=w3000`, `https://lh3.googleusercontent.com/d/${id}=w3000`, shown.src] : [shown.src];
          this.plugin.zoom([{ sources: big, title: f.basename, caption: fm.caption }]);
        });
      }
      if (!empty(fm.caption)) await this.md(String(fm.caption), figure.createDiv({ cls: "elma-caption" }));
    }

    // Rows, grouped under headings for the note's type
    const filled = Object.keys(fm).filter((k) => !NOT_ROWS.has(k) && !empty(fm[k]));
    const groups = (GROUPS[type] || [[null, ["aliases"]]]).map(([h, ks]) => [h, ks.filter((k) => filled.includes(k))]);
    const named = new Set(groups.flatMap(([, ks]) => ks));
    const rest = filled.filter((k) => !named.has(k));
    if (rest.length) groups.push([groups.some(([h]) => h) ? "Other" : null, rest]);
    if (filled.length) {
      const table = box.createEl("table", { cls: "elma-infobox-rows" });
      for (const [heading, keys] of groups) {
        if (!keys.length) continue;
        if (heading) table.createEl("tr", { cls: "elma-group" }).createEl("th", { text: heading, attr: { colspan: 2 } });
        for (const key of keys) {
          const tr = table.createEl("tr");
          tr.createEl("th", { text: label(key) });
          const td = tr.createEl("td");
          for (const v of listOf(fm[key])) await this.md(v, td.createDiv({ cls: "elma-value" }));
          if (key === "died" && type === "person") {
            const age = ageText(fm.born, fm.died);
            if (age) td.createDiv({ cls: "elma-note", text: `(${age})` });
          }
        }
      }
    }

    // Music: a track plays in the dock (bottom right), which stays while the note scrolls or changes.
    const music = listOf(fm.music);
    if (music.length) {
      const section = box.createDiv({ cls: "elma-infobox-music" });
      section.createDiv({ cls: "elma-infobox-heading", text: "Music" });
      for (const item of music) {
        const m = parseMusic(item, this.plugin, this.path);
        const row = section.createDiv({ cls: "elma-track" });
        if (m.missing) { row.createDiv({ cls: "elma-missing", text: `♪ Not found: ${m.title}` }); continue; }
        const embed = m.href ? embedFor(m.href) : null;
        const track = embed ? { key: embed.src, title: m.title, embed: embed.src, height: embed.height, href: m.href }
          : m.src ? { key: m.src, title: m.title, audio: m.src } : null;
        row.dataset.key = track ? track.key : "";
        if (track && this.plugin.playing === track.key) row.addClass("is-playing");
        const head = row.createDiv({ cls: "elma-track-head" });
        const title = head.createEl("a", { cls: "elma-track-play", text: `${track ? "▸" : "♪"} ${m.title}`, href: m.href || "#",
          attr: { "aria-label": track ? "Play" : "Open in a tab" } });
        title.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!track) this.plugin.openLink(m.href);
          else if (this.plugin.playing === track.key) this.plugin.closeDock();
          else this.plugin.play(track);
        });
        if (m.href) {
          const open = head.createEl("a", { cls: "elma-track-open", text: "↗", href: m.href,
            attr: { "aria-label": this.plugin.webViewer() ? "Open in an Obsidian tab" : "Open in the browser" } });
          open.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); this.plugin.openLink(m.href); });
        }
      }
    }

    // What the infobox still lacks
    const bar = box.createDiv({ cls: "elma-infobox-add" });
    const add = (text, menu) => {
      if (bar.childElementCount) bar.createSpan({ text: " · " });
      const b = bar.createSpan({ cls: "elma-add-button", text });
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); menu().showAtMouseEvent(e); });
    };
    if (!image) add("+ Image", () => this.plugin.imageMenu(f));
    add("+ Music", () => this.plugin.musicMenu(f));
    add("+ Gallery", () => this.plugin.galleryMenu(f));
  }

  // Gallery, at the end of the note: a grid of pictures; a click opens the viewer at that picture.
  async renderGallery(el, fm, f) {
    const items = listOf(fm.gallery);
    if (!items.length) return;
    const section = el.createDiv({ cls: "elma-gallery" });
    section.createEl("h2", { cls: "elma-gallery-heading", text: "Gallery" });
    const grid = section.createDiv({ cls: "elma-gallery-grid" });
    const viewable = [];
    items.forEach((item, n) => {
      const g = parseGallery(item);
      const pic = picture(this.app, g.ref, this.path, 800);
      const fig = grid.createDiv({ cls: "elma-gallery-item" });
      fig.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.plugin.galleryItemMenu(f, n).showAtMouseEvent(e);
      });
      const frame = fig.createDiv({ cls: "elma-gallery-frame" });
      if (pic.error) frame.createDiv({ cls: "elma-missing", text: pic.error });
      else {
        const at = viewable.length;
        viewable.push({ sources: pic.big, title: f.basename, caption: g.caption });
        const img = frame.createEl("img", { cls: "elma-zoomable",
          attr: { alt: g.caption || f.basename, referrerpolicy: "no-referrer", loading: "lazy" } });
        loadInto(img, pic.thumb, () => {
          img.remove();
          frame.createDiv({ cls: "elma-missing", text: pic.drive ? DRIVE_FAILED : "The image did not load." });
        });
        img.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); this.plugin.zoom(viewable, at); });
      }
      if (g.caption) fig.createDiv({ cls: "elma-gallery-caption", text: g.caption });
    });
    const add = section.createDiv({ cls: "elma-gallery-add" }).createSpan({ cls: "elma-add-button", text: "+ Add a picture" });
    add.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); this.plugin.galleryMenu(f).showAtMouseEvent(e); });
  }

  // Epigraph, beside the infobox
  async renderEpigraph(el, fm) {
    if (!empty(fm.epigraph)) {
      const ep = el.createDiv({ cls: "elma-epigraph" });
      await this.md(String(fm.epigraph), ep.createDiv({ cls: "elma-epigraph-text" }));
      if (!empty(fm["epigraph-source"])) await this.md(`— ${fm["epigraph-source"]}`, ep.createDiv({ cls: "elma-epigraph-source" }));
    }
  }
}

class FilePicker extends FuzzySuggestModal {
  constructor(app, extensions, placeholder, choose) {
    super(app);
    this.extensions = extensions;
    this.choose = choose;
    this.setPlaceholder(placeholder);
  }
  getItems() { return this.app.vault.getFiles().filter((f) => this.extensions.includes(f.extension.toLowerCase())); }
  getItemText(f) { return f.path; }
  onChooseItem(f) { this.choose(f); }
}

class LinkModal extends Modal {
  constructor(app, save) { super(app); this.save = save; }
  onOpen() {
    const { contentEl } = this;
    this.titleEl.setText("Add a music link");
    let title = "", url = "";
    new Setting(contentEl).setName("Title").addText((t) => t.setPlaceholder("Lament for Fourneval").onChange((v) => (title = v.trim())));
    new Setting(contentEl).setName("Link").setDesc("YouTube, Spotify, SoundCloud, Apple Music and Google Drive links play inside the note; others open in a tab")
      .addText((t) => t.setPlaceholder("https://").onChange((v) => (url = v.trim())));
    new Setting(contentEl).addButton((b) => b.setButtonText("Add").setCta().onClick(() => {
      if (!isUrl(url)) { new Notice("The link should start with http:// or https://"); return; }
      this.close();
      this.save(title ? `[${title.replace(/[[\]]/g, "")}](${url})` : url);
    }));
  }
  onClose() { this.contentEl.empty(); }
}

class ImageLinkModal extends Modal {
  constructor(app, current, save) { super(app); this.current = current; this.save = save; }
  onOpen() {
    const { contentEl } = this;
    this.titleEl.setText("Set the image link");
    contentEl.createEl("p", { cls: "setting-item-description",
      text: "In Google Drive, right-click the image, choose Share, set General access to “Anyone with the link”, then Copy link." });
    let url = this.current || "";
    new Setting(contentEl).setName("Link").addText((t) => {
      t.setPlaceholder("https://drive.google.com/file/d/…/view").setValue(url).onChange((v) => (url = v.trim()));
      t.inputEl.style.width = "22em";
    });
    new Setting(contentEl).addButton((b) => b.setButtonText("Save").setCta().onClick(() => {
      if (!isUrl(url)) { new Notice("The link should start with https://"); return; }
      if (isDriveFolder(url)) { new Notice("That is a folder link. Open the image in Drive and copy the image's own link."); return; }
      if (/google\.com/.test(url) && !driveId(url)) { new Notice("That Google link does not name a Drive file."); return; }
      this.close();
      this.save(url);
    }));
  }
  onClose() { this.contentEl.empty(); }
}

// A gallery picture: its caption and, for a web picture, its link.
class GalleryModal extends Modal {
  constructor(app, { heading, caption = "", url = "", vault = false }, save) {
    super(app);
    Object.assign(this, { heading, caption, url, vault, save });
  }
  onOpen() {
    const { contentEl } = this;
    this.titleEl.setText(this.heading);
    let caption = this.caption, url = this.url;
    new Setting(contentEl).setName("Caption").setDesc("Optional").addText((t) => {
      t.setPlaceholder("Fourneval in winter").setValue(caption).onChange((v) => (caption = v.trim()));
      t.inputEl.style.width = "22em";
    });
    if (!this.vault) {
      contentEl.createEl("p", { cls: "setting-item-description",
        text: "In Google Drive, right-click the image, choose Share, set General access to “Anyone with the link”, then Copy link." });
      new Setting(contentEl).setName("Link").addText((t) => {
        t.setPlaceholder("https://drive.google.com/file/d/…/view").setValue(url).onChange((v) => (url = v.trim()));
        t.inputEl.style.width = "22em";
      });
    }
    new Setting(contentEl).addButton((b) => b.setButtonText("Save").setCta().onClick(() => {
      if (!this.vault) {
        if (!isUrl(url)) { new Notice("The link should start with https://"); return; }
        if (isDriveFolder(url)) { new Notice("That is a folder link. Open the image in Drive and copy the image's own link."); return; }
        if (/google\.com/.test(url) && !driveId(url)) { new Notice("That Google link does not name a Drive file."); return; }
      }
      this.close();
      this.save(caption, url);
    }));
  }
  onClose() { this.contentEl.empty(); }
}

class SettingsTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Hide the properties panel in reading view")
      .setDesc("The infobox lists the same properties. Editing view always shows the panel.")
      .addToggle((t) => t.setValue(this.plugin.settings.hideProperties).onChange(async (v) => {
        this.plugin.settings.hideProperties = v;
        await this.plugin.saveData(this.plugin.settings);
        this.plugin.applySettings();
      }));
  }
}

module.exports = class ElmaEntry extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.applySettings();
    this.addSettingTab(new SettingsTab(this.app, this));

    this.requestSync = debounce(() => this.syncViews(), 60, true);

    // The frontmatter section of a Canon note carries the epigraph.
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (!String(ctx.sourcePath).startsWith("Canon/")) return;
      if (!(el.classList.contains("mod-frontmatter") || el.querySelector(":scope > pre.frontmatter, :scope > .frontmatter"))) return;
      const host = el.createDiv({ cls: "elma-entry" });
      ctx.addChild(new Entry(this, host, ctx.sourcePath, "epigraph"));
      this.requestSync();
    });

    // The infobox lives in a layer of its own beside each reading view, so it stays whole while the page scrolls.
    this.hosts = new Map(); // MarkdownView → { path, host, holder, spacer, child, observer, header }
    this.registerEvent(this.app.workspace.on("layout-change", () => this.requestSync()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.requestSync()));
    this.registerEvent(this.app.workspace.on("file-open", () => this.requestSync()));
    this.registerEvent(this.app.workspace.on("resize", () => this.requestSync()));
    this.app.workspace.onLayoutReady(() => this.syncViews());

    const withNote = (run) => (checking) => {
      const f = this.app.workspace.getActiveFile();
      if (!f || f.extension !== "md" || !f.path.startsWith("Canon/")) return false;
      if (!checking) run(f);
      return true;
    };
    this.addCommand({ id: "image-link", name: "Set image link (Google Drive)…", checkCallback: withNote((f) => this.setImageLink(f)) });
    this.addCommand({ id: "image-vault", name: "Set image from vault…", checkCallback: withNote((f) => this.chooseImage(f)) });
    this.addCommand({ id: "image-remove", name: "Remove image", checkCallback: withNote((f) => this.writeProp(f, "image", null)) });
    this.addCommand({ id: "music-link", name: "Add music link…", checkCallback: withNote((f) => this.addMusicLink(f)) });
    this.addCommand({ id: "music-upload", name: "Add music file from computer…", checkCallback: withNote((f) => this.uploadMusic(f)) });
    this.addCommand({ id: "music-vault", name: "Add music file from vault…", checkCallback: withNote((f) => this.chooseMusic(f)) });
    this.addCommand({ id: "gallery-link", name: "Add gallery picture link (Google Drive)…", checkCallback: withNote((f) => this.addGalleryLink(f)) });
    this.addCommand({ id: "gallery-vault", name: "Add gallery picture from vault…", checkCallback: withNote((f) => this.chooseGalleryImage(f)) });
  }

  onunload() {
    document.body.classList.remove("elma-entry-hide-properties");
    this.closeDock();
    this.closeZoom();
    for (const view of [...this.hosts.keys()]) this.dropHost(view);
  }

  // ---------- The infobox layer
  // A float placed before the reading view's sizer, outside the sections that reading view adds and
  // removes while scrolling. The text still wraps around it. A zero-width spacer above it keeps the
  // title and the properties header at full width.

  syncViews() {
    const views = new Set();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView) { views.add(leaf.view); this.syncView(leaf.view); }
    }
    for (const view of [...this.hosts.keys()]) if (!views.has(view)) this.dropHost(view);
  }

  syncView(view) {
    const f = view.file;
    const scroller = view.containerEl.querySelector(".markdown-reading-view .markdown-preview-view");
    const sizer = scroller?.querySelector(":scope > .markdown-preview-sizer");
    const fm = f ? this.app.metadataCache.getFileCache(f)?.frontmatter : null;
    const wanted = !!(f && f.path.startsWith("Canon/") && sizer && fm && fm.type !== "agenda");
    let st = this.hosts.get(view);
    if (st && (!wanted || st.path !== f.path || st.host.parentElement !== scroller)) { this.dropHost(view); st = null; }
    if (!wanted) return;
    if (!st) {
      const host = createDiv({ cls: "elma-infobox-host" });
      const spacer = host.createDiv({ cls: "elma-infobox-spacer" });
      const holder = host.createDiv({ cls: "elma-infobox-float" });
      scroller.insertBefore(host, sizer);
      const child = new Entry(this, holder, f.path, "infobox");
      child.load();
      const gallery = createDiv({ cls: "elma-gallery-host" });
      const galleryChild = new Entry(this, gallery, f.path, "gallery");
      galleryChild.load();
      st = { path: f.path, host, spacer, holder, child, observer: null, header: null, gallery, galleryChild };
      st.observer = new ResizeObserver(() => this.placeSpacer(st));
      this.hosts.set(view, st);
    }
    // Follow the header (title and properties): reading view may replace it.
    const header = sizer.querySelector(":scope > .mod-header");
    if (header !== st.header) {
      st.observer.disconnect();
      st.header = header;
      if (header) st.observer.observe(header);
    }
    this.placeSpacer(st);
    this.placeGallery(st, sizer);
  }

  // The gallery goes at the end of the note: first in the sizer's footer (where backlinks in the document
  // also go), which reading view keeps while it adds and removes sections; or else just after the sizer.
  placeGallery(st, sizer) {
    const footer = sizer.querySelector(":scope > .mod-footer");
    if (footer) { if (footer.firstChild !== st.gallery) footer.prepend(st.gallery); }
    else if (sizer.nextSibling !== st.gallery) sizer.after(st.gallery);
  }

  placeSpacer(st) {
    const h = st.header;
    if (!h || !h.isConnected || !h.offsetParent) return; // hidden or scrolled off: keep the last height
    // The infobox starts where the note's first section (the epigraph) starts: below the header and the
    // title's bottom margin, which collapses out of the header box.
    const top = st.host.getBoundingClientRect().top;
    const next = h.nextElementSibling;
    const bottom = next && next.offsetParent
      ? next.getBoundingClientRect().top
      : h.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(h).marginBottom) || 0);
    const height = Math.max(0, Math.round(bottom - top));
    st.spacer.style.height = `${height}px`;
  }

  dropHost(view) {
    const st = this.hosts.get(view);
    if (!st) return;
    st.observer?.disconnect();
    st.child.unload();
    st.host.remove();
    st.galleryChild.unload();
    st.gallery.remove();
    this.hosts.delete(view);
  }

  // ---------- The image viewer: fitted to the window; wheel or double-click to zoom, drag to move,
  // ← and → (or the arrows at the sides) for the other pictures, Esc or a click outside the image to close.
  // `items`: [{ sources, title, caption }], each picture's addresses tried in turn.

  zoom(items, start = 0) {
    this.closeZoom();
    const overlay = (this.zoomEl = document.body.createDiv({ cls: "elma-zoom" }));
    const stage = overlay.createDiv({ cls: "elma-zoom-stage" });
    const img = stage.createEl("img", { attr: { referrerpolicy: "no-referrer", draggable: "false" } });
    const bar = overlay.createDiv({ cls: "elma-zoom-bar" });
    const titleEl = bar.createSpan({ cls: "elma-zoom-title" });
    const captionEl = bar.createSpan({ cls: "elma-zoom-caption" });
    const countEl = bar.createSpan({ cls: "elma-zoom-count" });
    const many = items.length > 1;
    bar.createSpan({ cls: "elma-zoom-hint",
      text: `Wheel or double-click to zoom · drag to move${many ? " · ← → for the other pictures" : ""} · Esc to close` });

    let index = 0, current = null, tried = 0;
    let scale = 1, x = 0, y = 0, drag = null, moved = false;
    const apply = () => { img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; overlay.toggleClass("is-zoomed", scale > 1); };
    img.addEventListener("error", () => { if (current && ++tried < current.sources.length) img.src = current.sources[tried]; });
    const show = (i) => {
      index = (i + items.length) % items.length;
      current = items[index];
      tried = 0;
      scale = 1; x = 0; y = 0;
      apply();
      img.alt = current.title;
      img.src = current.sources[0];
      titleEl.setText(current.title);
      captionEl.setText(empty(current.caption) ? "" : ` · ${String(current.caption).replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")}`);
      countEl.setText(many ? ` · ${index + 1} / ${items.length}` : "");
    };
    if (many) {
      const arrow = (cls, text, step) => {
        const b = overlay.createDiv({ cls: `elma-zoom-arrow ${cls}`, text, attr: { "aria-label": step < 0 ? "Previous" : "Next" } });
        b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); show(index + step); });
      };
      arrow("is-prev", "‹", -1);
      arrow("is-next", "›", 1);
    }

    const zoomAt = (factor, cx, cy) => {
      const next = Math.min(8, Math.max(1, scale * factor));
      const r = stage.getBoundingClientRect();
      const px = cx - (r.left + r.width / 2), py = cy - (r.top + r.height / 2);
      x = px - ((px - x) * next) / scale;
      y = py - ((py - y) * next) / scale;
      scale = next;
      if (scale === 1) { x = 0; y = 0; }
      apply();
    };
    overlay.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY); }, { passive: false });
    img.addEventListener("dblclick", (e) => { e.preventDefault(); scale > 1 ? zoomAt(1 / scale, e.clientX, e.clientY) : zoomAt(2.5, e.clientX, e.clientY); });
    img.addEventListener("pointerdown", (e) => { drag = { sx: e.clientX - x, sy: e.clientY - y }; moved = false; img.setPointerCapture(e.pointerId); });
    img.addEventListener("pointermove", (e) => {
      if (!drag || scale === 1) return;
      x = e.clientX - drag.sx; y = e.clientY - drag.sy; moved = true; apply();
    });
    img.addEventListener("pointerup", () => { drag = null; });
    overlay.addEventListener("click", (e) => { if (e.target !== img && !moved) this.closeZoom(); moved = false; });
    this.zoomKeys = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.closeZoom(); }
      else if (many && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();
        show(index + (e.key === "ArrowLeft" ? -1 : 1));
      }
    };
    document.addEventListener("keydown", this.zoomKeys, true);
    show(start);
  }

  closeZoom() {
    this.zoomEl?.remove();
    this.zoomEl = null;
    if (this.zoomKeys) document.removeEventListener("keydown", this.zoomKeys, true);
    this.zoomKeys = null;
  }

  // ---------- The dock: one track at a time, fixed at the bottom right of the window

  play(track) {
    this.closeDock();
    const dock = (this.dock = document.body.createDiv({ cls: "elma-dock" }));
    const head = dock.createDiv({ cls: "elma-dock-head" });
    head.createSpan({ cls: "elma-dock-title", text: `♪ ${track.title}` });
    const button = (text, label, run) => {
      const b = head.createEl("button", { cls: "elma-dock-button clickable-icon", text, attr: { "aria-label": label } });
      b.addEventListener("click", (e) => { e.preventDefault(); run(b); });
      return b;
    };
    if (track.href) button("↗", "Open in a tab", () => this.openLink(track.href));
    button("–", "Fold", (b) => { dock.toggleClass("is-folded", !dock.hasClass("is-folded")); b.setText(dock.hasClass("is-folded") ? "+" : "–"); });
    button("×", "Stop and close", () => this.closeDock());
    const body = dock.createDiv({ cls: "elma-dock-body" });
    if (track.embed) {
      const src = track.embed.includes("youtube.com/embed/") ? `${track.embed}${track.embed.includes("?") ? "&" : "?"}autoplay=1` : track.embed;
      body.createEl("iframe", { attr: { src, height: String(track.height), frameborder: "0", allowfullscreen: "",
        allow: "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture",
        referrerpolicy: "strict-origin-when-cross-origin" } });
    } else {
      body.createEl("audio", { attr: { src: track.audio, controls: "", autoplay: "" } });
    }
    this.playing = track.key;
    this.markPlaying();
  }

  closeDock() {
    this.dock?.remove();
    this.dock = null;
    this.playing = null;
    this.markPlaying();
  }

  markPlaying() {
    for (const row of document.querySelectorAll(".elma-track[data-key]")) {
      row.toggleClass("is-playing", !!this.playing && row.dataset.key === this.playing);
    }
  }

  // Obsidian's Web viewer (a core plugin) opens links in a tab of the vault; without it, the browser.
  webViewer() { return !!this.app.internalPlugins?.getEnabledPluginById?.("webviewer"); }

  async openLink(url) {
    if (this.webViewer()) {
      try {
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.setViewState({ type: "webviewer", state: { url, navigate: true }, active: true });
        return;
      } catch (e) { /* fall back to the browser */ }
    }
    window.open(url, "_blank");
  }

  applySettings() { document.body.classList.toggle("elma-entry-hide-properties", !!this.settings.hideProperties); }

  // ---------- Menus

  imageMenu(f) {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Set image link (Google Drive)…").setIcon("link").onClick(() => this.setImageLink(f)));
    menu.addItem((i) => i.setTitle("Choose image from vault…").setIcon("image").onClick(() => this.chooseImage(f)));
    return menu;
  }

  musicMenu(f) {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Add music link…").setIcon("link").onClick(() => this.addMusicLink(f)));
    menu.addItem((i) => i.setTitle("Add music file from computer…").setIcon("upload").onClick(() => this.uploadMusic(f)));
    menu.addItem((i) => i.setTitle("Add music file from vault…").setIcon("music").onClick(() => this.chooseMusic(f)));
    return menu;
  }

  entryMenu(f) {
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter || {};
    const menu = new Menu();
    menu.addItem((i) => i.setTitle(empty(fm.image) ? "Set image link (Google Drive)…" : "Change image link…").setIcon("link")
      .onClick(() => this.setImageLink(f)));
    menu.addItem((i) => i.setTitle("Choose image from vault…").setIcon("image").onClick(() => this.chooseImage(f)));
    if (!empty(fm.image)) menu.addItem((i) => i.setTitle("Remove image").setIcon("trash").onClick(() => this.writeProp(f, "image", null)));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle("Add music link…").setIcon("link").onClick(() => this.addMusicLink(f)));
    menu.addItem((i) => i.setTitle("Add music file from computer…").setIcon("upload").onClick(() => this.uploadMusic(f)));
    menu.addItem((i) => i.setTitle("Add music file from vault…").setIcon("music").onClick(() => this.chooseMusic(f)));
    for (const item of listOf(fm.music)) {
      const m = parseMusic(item, this, f.path);
      menu.addItem((i) => i.setTitle(`Remove music: ${m.title}`).setIcon("trash").onClick(() => this.removeMusic(f, item)));
    }
    menu.addSeparator();
    this.addGalleryItems(menu, f);
    return menu;
  }

  galleryMenu(f) {
    const menu = new Menu();
    this.addGalleryItems(menu, f);
    return menu;
  }

  addGalleryItems(menu, f) {
    menu.addItem((i) => i.setTitle("Add gallery picture link (Google Drive)…").setIcon("link").onClick(() => this.addGalleryLink(f)));
    menu.addItem((i) => i.setTitle("Add gallery picture from vault…").setIcon("image").onClick(() => this.chooseGalleryImage(f)));
  }

  // Right-click on a gallery picture.
  galleryItemMenu(f, n) {
    const list = this.galleryList(f);
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Edit caption and link…").setIcon("pencil").onClick(() => this.editGalleryItem(f, n)));
    if (n > 0) menu.addItem((i) => i.setTitle("Move earlier").setIcon("arrow-left").onClick(() => this.moveGalleryItem(f, n, -1)));
    if (n < list.length - 1) menu.addItem((i) => i.setTitle("Move later").setIcon("arrow-right").onClick(() => this.moveGalleryItem(f, n, 1)));
    menu.addItem((i) => i.setTitle("Remove from gallery").setIcon("trash")
      .onClick(() => this.writeProp(f, "gallery", list.filter((_, k) => k !== n))));
    menu.addSeparator();
    this.addGalleryItems(menu, f);
    return menu;
  }

  // ---------- Image

  setImageLink(f) {
    const current = listOf(this.app.metadataCache.getFileCache(f)?.frontmatter?.image)[0];
    new ImageLinkModal(this.app, isUrl(current) ? current : "", (url) => this.writeProp(f, "image", url)).open();
  }

  chooseImage(f) {
    new FilePicker(this.app, IMAGE_EXT, "Choose an image", (img) => this.writeProp(f, "image", this.linkTo(img, f))).open();
  }

  // ---------- Music

  musicList(f) { return listOf(this.app.metadataCache.getFileCache(f)?.frontmatter?.music); }

  async appendMusic(f, item) { await this.writeProp(f, "music", [...this.musicList(f), item]); }

  async removeMusic(f, item) { await this.writeProp(f, "music", this.musicList(f).filter((x) => x !== String(item))); }

  addMusicLink(f) { new LinkModal(this.app, (item) => this.appendMusic(f, item)).open(); }

  async uploadMusic(f) {
    const picked = await this.pickFromComputer("audio/*");
    if (!picked) return;
    const file = await this.saveBinary(MUSIC_FOLDER, picked.name, await picked.arrayBuffer());
    await this.appendMusic(f, this.linkTo(file, f));
  }

  chooseMusic(f) {
    new FilePicker(this.app, AUDIO_EXT, "Choose a music file", (a) => this.appendMusic(f, this.linkTo(a, f))).open();
  }

  // ---------- Gallery

  galleryList(f) { return listOf(this.app.metadataCache.getFileCache(f)?.frontmatter?.gallery); }

  addGalleryLink(f) {
    new GalleryModal(this.app, { heading: "Add a gallery picture" },
      (caption, url) => this.writeProp(f, "gallery", [...this.galleryList(f), galleryItem(caption, url)])).open();
  }

  chooseGalleryImage(f) {
    new FilePicker(this.app, IMAGE_EXT, "Choose an image for the gallery", (img) => {
      const ref = this.linkTo(img, f);
      new GalleryModal(this.app, { heading: `Caption for ${img.name}`, vault: true },
        (caption) => this.writeProp(f, "gallery", [...this.galleryList(f), galleryItem(caption, ref, true)])).open();
    }).open();
  }

  editGalleryItem(f, n) {
    const list = this.galleryList(f);
    if (n >= list.length) return;
    const g = parseGallery(list[n]);
    new GalleryModal(this.app, { heading: "Edit gallery picture", caption: g.caption, url: g.vault ? "" : g.ref, vault: g.vault },
      (caption, url) => {
        const now = this.galleryList(f);
        if (now[n] !== list[n]) { new Notice("The gallery changed meanwhile; try again."); return; }
        now[n] = galleryItem(caption, g.vault ? g.ref : url, g.vault);
        this.writeProp(f, "gallery", now);
      }).open();
  }

  moveGalleryItem(f, n, step) {
    const list = this.galleryList(f);
    const m = n + step;
    if (m < 0 || m >= list.length) return;
    [list[n], list[m]] = [list[m], list[n]];
    this.writeProp(f, "gallery", list);
  }

  // ---------- Files

  linkTo(file, from) {
    const path = this.app.metadataCache.fileToLinktext(file, from.path, false);
    return `[[${path}]]`;
  }

  pickFromComputer(accept) {
    return new Promise((resolve) => {
      const input = createEl("input", { attr: { type: "file", accept } });
      input.addEventListener("change", () => resolve(input.files?.[0] || null));
      input.click();
    });
  }

  // Saves into `folder`, adding " 2", " 3"… when the name is taken.
  async saveBinary(folder, name, data) {
    if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
    let path = normalizePath(`${folder}/${name}`), n = 2;
    while (this.app.vault.getAbstractFileByPath(path)) path = normalizePath(`${folder}/${stem} ${n++}${ext}`);
    return this.app.vault.createBinary(path, data);
  }

  // Rewrites one property line (and its indented continuation) in place, keeping every other
  // line of the properties as written. `null` leaves the property empty; arrays are written as
  // ["…", "…"], the vault's list style.
  async writeProp(f, key, value) {
    const yaml = value == null ? "" : Array.isArray(value)
      ? `[${value.map((v) => JSON.stringify(String(v))).join(", ")}]` : JSON.stringify(String(value));
    const line = yaml ? `${key}: ${yaml}` : `${key}:`;
    await this.app.vault.process(f, (text) => {
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) return text;
      const nl = text.includes("\r\n") ? "\r\n" : "\n";
      const lines = m[1].split(/\r?\n/);
      const i = lines.findIndex((l) => l.startsWith(`${key}:`));
      if (i >= 0) {
        let j = i + 1;
        while (j < lines.length && /^\s+\S/.test(lines[j])) j++;
        lines.splice(i, j - i, line);
      } else {
        const at = lines.findIndex((l) => l.startsWith("aliases:"));
        lines.splice(at >= 0 ? at : lines.length, 0, line);
      }
      return `---${nl}${lines.join(nl)}${nl}---${text.slice(m[0].length)}`;
    });
  }
};
