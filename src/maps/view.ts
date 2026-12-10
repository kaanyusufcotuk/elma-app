// The map, drawn as Elma Map draws it (ElmaHarita in the plugin), for touch:
// layers as tabs; one finger pans, two pinch, a double tap zooms; a tap selects
// a province (its CSV row, its notes, its colouring in the year shown); a long
// press places a note there. Markers, search, filter, the period colouring by
// year (view only) and the ruler in km work as in the plugin.
import { h } from "../dom.ts";
import { noteHref } from "../links.ts";
import { createFile, editNote } from "../state.ts";
import { writeRawProp } from "../edit/props.ts";
import { instantiate } from "../edit/templates.ts";
import type { Note, VaultIndex } from "../vault/index.ts";
import { isEmpty } from "../vault/parse.ts";
import {
  assignment, colourKey, COLOURING_LAYERS, COLOURING_SINGULAR, CSV_LABEL, distance, emptyColouring, groupOf, hexRgb,
  locationValue, markersOf, pathLength, placeable, provinceNotes, readColouring, readCsv, resolveFile, YEAR_FIRST, YEAR_LAST,
  type ColouringLayer, type Colouring, type MapConfig, type Marker, type Province, type SavedView,
} from "./model.ts";

/** Marker glyphs by note type (the plugin uses Lucide icons; plain symbols here). */
const TYPE_GLYPH: Record<string, string> = {
  state: "♛", place: "●", city: "▣", people: "☷", institution: "⌂", family: "⛨", event: "✦", person: "♟",
  continent: "◍", being: "☾", concept: "✧", deity: "☼", branch: "✝", magic: "✶", technology: "⚙", document: "✎",
  region: "◇", war: "⚔", belief: "✝",
};

/** Toolbar icons: small strokes in the text colour (the plugin uses Lucide's). */
const svg = (d: string): string =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS: Record<string, string> = {
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>'),
  colour: svg('<path d="M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A4.6 4.6 0 0 0 22 9.8C22 6 17.5 3 12 3Z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16.5" cy="10.5" r="1"/>'),
  filter: svg('<path d="M3 5h18l-7 8v6l-4 2v-8Z"/>'),
  names: svg('<path d="M4 7V5h12v2M10 5v14M7 19h6"/><path d="M15 13h6M18 13v6"/>'),
  ruler: svg('<path d="M3 17 17 3l4 4L7 21Z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>'),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
};

interface Point {
  x: number;
  y: number;
}

/** Per-map view settings kept on the phone (the plugin keeps them in its data.json). */
interface ViewState {
  layer?: string;
  colouring: ColouringLayer | null;
  year: number;
  names: boolean;
}

const stateKey = (id: string): string => `elma.map.${id}`;

function loadState(id: string, saved: SavedView): ViewState {
  const fallback: ViewState = { layer: saved.layer, colouring: saved.colouring?.layer ?? null, year: saved.colouring?.year ?? 900, names: saved.colouring?.names ?? true };
  try {
    const raw = localStorage.getItem(stateKey(id));
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<ViewState>) } : fallback;
  } catch {
    return fallback;
  }
}

function saveState(id: string, s: ViewState): void {
  try {
    localStorage.setItem(stateKey(id), JSON.stringify(s));
  } catch {
    // The view simply opens as the PC left it next time.
  }
}

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`could not read ${url}`);
  // Province colours must come back exactly as stored: no colour management.
  return createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
}

interface Provinces {
  data: ImageData;
  list: Province[];
  byColour: Map<number, Province>;
  /** province-no per pixel, and each province's area, centre sums and neighbours (boyaHazirla). */
  idx: Uint16Array;
  n: Float64Array;
  sx: Float64Array;
  sy: Float64Array;
  neighbours: Set<number>[];
  bounds: Map<number, { x0: number; y0: number; x1: number; y1: number }>;
}

export class MapView {
  readonly el: HTMLElement;
  private index: VaultIndex;
  private readonly note: Note;
  private readonly cfg: MapConfig;
  private readonly id: string;
  private readonly state: ViewState;
  private W = 0;
  private H = 0;
  private k = 1;
  private tx = 0;
  private ty = 0;
  private fitK = 1;
  private fitted = false;
  private raf = 0;
  private prov: Provinces | null = null;
  private colouring: Colouring = emptyColouring();
  private markers: (Marker & { el: HTMLElement })[] = [];
  private hiddenTypes = new Set<string>();
  private hiddenCultures = new Set<string>();
  private ruler: Point[] | null = null;
  private placing: Note | null = null;
  private moving: (Marker & { el: HTMLElement }) | null = null;
  private selected: number | null = null;
  private groupLabels: { el: HTMLElement; x: number; y: number; n: number }[] = [];

  private readonly viewport = h("div", { class: "eh-gorus", tabindex: "0" });
  private readonly stage = h("div", { class: "eh-sahne" });
  private readonly layerImgs = new Map<string, HTMLImageElement>();
  private readonly colourCanvas = h("canvas", { class: "eh-boya" });
  private readonly highlightCanvas = h("canvas", { class: "eh-vurgu" });
  private readonly markerLayer = h("div", { class: "eh-isaretler" });
  private readonly labelLayer = h("div", { class: "eh-grup-adlari" });
  private readonly rulerSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  private readonly rulerText = h("div", { class: "eh-cetvel-yazi" });
  private readonly status = h("div", { class: "eh-durum" });
  private readonly notice = h("div", { class: "eh-bildirim" });
  private readonly panel = h("div", { class: "eh-panel" });
  private readonly tabs = h("div", { class: "eh-sekmeler" });
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private resizeObserver: ResizeObserver | null = null;

  constructor(index: VaultIndex, note: Note, cfg: MapConfig, saved: SavedView) {
    this.index = index;
    this.note = note;
    this.cfg = cfg;
    this.id = cfg.continent || note.path;
    this.state = loadState(this.id, saved);
    this.el = h("div", { class: "elma-harita" });
  }

  // ------------------------------------------------------------------ setup (kur)

  async load(): Promise<void> {
    const cfg = this.cfg;
    const missing: string[] = [];
    const layers: [string, string][] = [];
    for (const [name, ref] of Object.entries(cfg.layers)) {
      const path = resolveFile(this.index, ref);
      if (path) layers.push([name, path]);
      else missing.push(ref);
    }
    const provPath = resolveFile(this.index, cfg.provinces);
    if (cfg.provinces && !provPath) missing.push(cfg.provinces);
    const base = provPath ?? layers[0]?.[1];
    if (!base) throw new Error(`image not found (${missing.join(", ") || "no layers"})`);

    const bmp = await loadBitmap(this.index.source.mediaUrl(base));
    this.W = bmp.width;
    this.H = bmp.height;
    if (provPath) {
      const canvas = h("canvas", { width: String(this.W), height: String(this.H) });
      const c = canvas.getContext("2d", { willReadFrequently: true })!;
      c.drawImage(bmp, 0, 0);
      const data = c.getImageData(0, 0, this.W, this.H);
      const csvPath = resolveFile(this.index, cfg.csv);
      if (cfg.csv && !csvPath) missing.push(cfg.csv);
      const { provinces, byColour } = csvPath ? readCsv(await this.index.source.readText(csvPath)) : { provinces: [], byColour: new Map<number, Province>() };
      this.prov = this.indexProvinces(data, provinces, byColour);
      const colPath = resolveFile(this.index, cfg.coloring);
      if (colPath) {
        try {
          this.colouring = readColouring(await this.index.source.readText(colPath));
        } catch {
          missing.push(`${colPath} (unreadable)`);
        }
      }
    }
    bmp.close();

    // Toolbar
    const back = h("a", { class: "eh-geri", href: noteHref(this.note.path), "aria-label": "Back to the map note" }, "←");
    back.addEventListener("click", (e) => {
      if (history.length > 1) {
        e.preventDefault();
        history.back();
      }
    });
    const tools = h("div", { class: "eh-arac-sag" });
    const button = (name: string, icon: string, label: string, run: () => void): void => {
      const b = h("button", { type: "button", class: "eh-dugme", "aria-label": label, title: label });
      b.innerHTML = ICONS[icon] ?? "";
      b.addEventListener("click", run);
      this.buttons.set(name, b);
      tools.append(b);
    };
    button("search", "search", "Search notes or provinces", () => this.openSearch());
    if (this.prov && this.prov.list.length) button("colour", "colour", "Colouring: borders by year", () => this.openColouring());
    button("filter", "filter", "Filter markers", () => this.openFilter());
    button("names", "names", "Show names", () => {
      this.el.classList.toggle("eh-adlar-acik");
      this.buttons.get("names")!.classList.toggle("is-active", this.el.classList.contains("eh-adlar-acik"));
    });
    button("ruler", "ruler", "Measure distance", () => this.toggleRuler());
    button("fit", "fit", "Fit the map", () => this.fit());
    this.el.append(h("div", { class: "eh-arac" }, back, h("span", { class: "eh-baslik" }, this.note.title), this.tabs, tools));

    // Viewport
    this.stage.style.width = `${this.W}px`;
    this.stage.style.height = `${this.H}px`;
    for (const [name, path] of layers) {
      const img = h("img", { class: "eh-katman", draggable: "false", alt: name });
      img.dataset.src = this.index.source.mediaUrl(path);
      if (path === provPath) img.classList.add("eh-pikselli");
      this.layerImgs.set(name, img);
      this.stage.append(img);
    }
    for (const c of [this.colourCanvas, this.highlightCanvas]) {
      c.width = this.W;
      c.height = this.H;
      this.stage.append(c);
    }
    this.rulerSvg.classList.add("eh-cetvel");
    this.viewport.append(this.stage, this.labelLayer, this.rulerSvg, this.markerLayer, this.rulerText, this.status, this.notice);
    if (missing.length) this.viewport.append(h("div", { class: "eh-uyari" }, `Files not found: ${missing.join(", ")}`));
    this.el.append(this.viewport, this.panel);

    // Layer tabs
    for (const name of this.layerImgs.keys()) {
      const tab = h("button", { type: "button", class: "eh-sekme" }, name);
      tab.addEventListener("click", () => this.showLayer(name, true));
      this.tabs.append(tab);
    }
    if (this.layerImgs.size < 2) this.tabs.classList.add("eh-tek");
    this.showLayer(this.layerImgs.has(this.state.layer ?? "") ? this.state.layer! : [...this.layerImgs.keys()][0]!, false);
    this.el.classList.toggle("eh-grup-adlari-gizli", !this.state.names);

    this.bindGestures();
    this.refreshMarkers();
    this.drawColouring();
    this.resizeObserver = new ResizeObserver(() => {
      const r = this.viewport.getBoundingClientRect();
      if (!r.width || !r.height) return;
      if (!this.fitted) this.openView();
      else this.draw();
    });
    this.resizeObserver.observe(this.viewport);
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    cancelAnimationFrame(this.raf);
  }

  private indexProvinces(data: ImageData, list: Province[], byColour: Map<number, Province>): Provinces {
    const W = this.W;
    const H = this.H;
    const d = data.data;
    const count = list.length;
    const idx = new Uint16Array(W * H);
    const n = new Float64Array(count + 1);
    const sx = new Float64Array(count + 1);
    const sy = new Float64Array(count + 1);
    const neighbours = Array.from({ length: count + 1 }, () => new Set<number>());
    const bounds = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
    let lastKey = -1;
    let lastNo = 0;
    for (let i = 0, total = W * H; i < total; i++) {
      const j = i * 4;
      if (d[j + 3] === 0) continue;
      const key = (d[j]! << 16) | (d[j + 1]! << 8) | d[j + 2]!;
      if (key !== lastKey) {
        lastKey = key;
        lastNo = byColour.get(key)?.no ?? 0;
      }
      if (!lastNo) continue;
      const no = lastNo;
      idx[i] = no;
      const x = i % W;
      const y = (i - x) / W;
      n[no]!++;
      sx[no]! += x;
      sy[no]! += y;
      const b = bounds.get(no);
      if (!b) bounds.set(no, { x0: x, y0: y, x1: x, y1: y });
      else {
        if (x < b.x0) b.x0 = x;
        if (x > b.x1) b.x1 = x;
        if (y > b.y1) b.y1 = y;
      }
      if (x > 0) {
        const s = idx[i - 1]!;
        if (s && s !== no) {
          neighbours[no]!.add(s);
          neighbours[s]!.add(no);
        }
      }
      if (y > 0) {
        const s = idx[i - W]!;
        if (s && s !== no) {
          neighbours[no]!.add(s);
          neighbours[s]!.add(no);
        }
      }
    }
    return { data, list, byColour, idx, n, sx, sy, neighbours, bounds };
  }

  private showLayer(name: string, remember: boolean): void {
    for (const [k, img] of this.layerImgs) {
      const on = k === name;
      if (on && !img.src) img.src = img.dataset.src!; // big layers load only when shown
      img.classList.toggle("is-active", on);
    }
    for (const t of this.tabs.children) t.classList.toggle("is-active", t.textContent === name);
    this.state.layer = name;
    if (remember) saveState(this.id, this.state);
  }

  // ------------------------------------------------------------------ view

  private toImage(clientX: number, clientY: number): Point {
    const r = this.viewport.getBoundingClientRect();
    return { x: (clientX - r.left - this.tx) / this.k, y: (clientY - r.top - this.ty) / this.k };
  }

  private inside(p: Point): boolean {
    return p.x >= 0 && p.y >= 0 && p.x < this.W && p.y < this.H;
  }

  fit(): void {
    const r = this.viewport.getBoundingClientRect();
    if (!r.width || !r.height || !this.W) return;
    this.fitK = Math.min(r.width / this.W, r.height / this.H);
    this.k = this.fitK;
    this.tx = (r.width - this.W * this.k) / 2;
    this.ty = (r.height - this.H * this.k) / 2;
    this.fitted = true;
    this.draw();
  }

  /** The first view: the map fills the screen's height, centred (on a phone held upright a whole wide map would be a strip). */
  private openView(): void {
    this.fit();
    const r = this.viewport.getBoundingClientRect();
    const k = Math.max(this.fitK, Math.min(r.height / this.H, this.fitK * 4) * 0.92);
    if (k > this.fitK) this.focus(this.H / 2, this.W / 2, k / this.fitK);
  }

  private zoomAt(sx: number, sy: number, factor: number): void {
    const next = Math.min(Math.max(8, this.fitK * 24), Math.max(this.fitK * 0.5, this.k * factor));
    this.tx = sx - (sx - this.tx) * (next / this.k);
    this.ty = sy - (sy - this.ty) * (next / this.k);
    this.k = next;
    this.draw();
  }

  private focus(y: number, x: number, atLeast = 3): void {
    const r = this.viewport.getBoundingClientRect();
    this.k = Math.max(this.k, this.fitK * atLeast);
    this.tx = r.width / 2 - x * this.k;
    this.ty = r.height / 2 - y * this.k;
    this.draw();
  }

  private draw(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.stage.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.k})`;
      this.el.classList.toggle("eh-yakin", this.k >= this.fitK * 2.5);
      for (const m of this.markers) m.el.style.transform = `translate(${this.tx + m.x * this.k}px, ${this.ty + m.y * this.k}px)`;
      for (const a of this.groupLabels) {
        a.el.style.fontSize = `${Math.max(10, Math.min(42, Math.sqrt(a.n) * this.k * 0.16))}px`;
        a.el.style.transform = `translate(${this.tx + a.x * this.k}px, ${this.ty + a.y * this.k}px) translate(-50%, -50%)`;
      }
      this.drawRuler();
    });
  }

  private say(text: string): void {
    this.notice.textContent = text;
    this.notice.classList.toggle("is-active", !!text);
  }

  // ------------------------------------------------------------------ gestures

  private bindGestures(): void {
    const v = this.viewport;
    const pointers = new Map<number, Point>();
    let pan: { x0: number; y0: number; tx0: number; ty0: number; moved: boolean; t0: number; target: EventTarget | null } | null = null;
    let pinch: { d: number; k: number; cx: number; cy: number; tx0: number; ty0: number } | null = null;
    let press = 0;
    let lastTap = { t: 0, x: 0, y: 0 };

    const centre = (): Point => {
      const [a, b] = [...pointers.values()];
      return { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
    };
    const spread = (): number => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a!.x - b!.x, a!.y - b!.y);
    };

    v.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = v.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });

    v.addEventListener("pointerdown", (e) => {
      v.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      window.clearTimeout(press);
      if (pointers.size === 2) {
        const c = centre();
        const r = v.getBoundingClientRect();
        pinch = { d: spread(), k: this.k, cx: c.x - r.left, cy: c.y - r.top, tx0: this.tx, ty0: this.ty };
        pan = null;
        return;
      }
      pan = { x0: e.clientX, y0: e.clientY, tx0: this.tx, ty0: this.ty, moved: false, t0: Date.now(), target: e.target };
      const at = { x: e.clientX, y: e.clientY };
      // A long press: place a note here (haritaMenusu), or the marker's menu.
      press = window.setTimeout(() => {
        if (!pan || pan.moved) return;
        const marker = this.markerAt(pan.target);
        pan = null;
        if (navigator.vibrate) navigator.vibrate(15);
        if (marker) this.markerMenu(marker);
        else this.longPress(at.x, at.y);
      }, 550);
    });

    v.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const c = centre();
        const r = v.getBoundingClientRect();
        const next = Math.min(Math.max(8, this.fitK * 24), Math.max(this.fitK * 0.5, (pinch.k * spread()) / pinch.d));
        // Keep the image point under the fingers' first centre under their centre now.
        const ix = (pinch.cx - pinch.tx0) / pinch.k;
        const iy = (pinch.cy - pinch.ty0) / pinch.k;
        this.k = next;
        this.tx = c.x - r.left - ix * next;
        this.ty = c.y - r.top - iy * next;
        this.draw();
        return;
      }
      if (pan) {
        const dx = e.clientX - pan.x0;
        const dy = e.clientY - pan.y0;
        if (!pan.moved && Math.hypot(dx, dy) > 8) {
          pan.moved = true;
          window.clearTimeout(press);
        }
        if (pan.moved) {
          this.tx = pan.tx0 + dx;
          this.ty = pan.ty0 + dy;
          this.draw();
        }
      }
      if (this.ruler) this.draw();
    });

    const end = (e: PointerEvent): void => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      window.clearTimeout(press);
      if (pointers.size < 2 && pinch) {
        pinch = null;
        pan = null; // lifting one finger of a pinch is not a tap
        return;
      }
      if (!pan || pointers.size) return;
      const p = pan;
      pan = null;
      if (p.moved || e.type === "pointercancel") return;
      const now = Date.now();
      const marker = this.markerAt(p.target);
      if (marker && !this.ruler && !this.placing && !this.moving) {
        location.hash = noteHref(marker.note.path);
        return;
      }
      if (now - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30 && !this.ruler) {
        lastTap = { t: 0, x: 0, y: 0 };
        const r = v.getBoundingClientRect();
        this.zoomAt(e.clientX - r.left, e.clientY - r.top, 2);
        return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      void this.tap(this.toImage(e.clientX, e.clientY));
    };
    v.addEventListener("pointerup", end);
    v.addEventListener("pointercancel", end);
    v.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private markerAt(target: EventTarget | null): (Marker & { el: HTMLElement }) | null {
    const el = target instanceof Element ? target.closest(".eh-isaret") : null;
    return el ? (this.markers.find((m) => m.el === el) ?? null) : null;
  }

  /** A tap (tikla): place the note waiting to be placed, add a ruler point, or select the province. */
  private async tap(p: Point): Promise<void> {
    if (!this.inside(p)) return;
    this.showStatus(p);
    if (this.moving) {
      const m = this.moving;
      this.moving = null;
      this.say("");
      await this.writeLocation(m.note, p);
      return;
    }
    if (this.placing) {
      const n = this.placing;
      this.placing = null;
      this.say("");
      await this.writeLocation(n, p);
      return;
    }
    if (this.ruler) {
      this.ruler.push(p);
      this.draw();
      return;
    }
    this.selectProvince(p);
  }

  private showStatus(p: Point): void {
    let text = `y ${Math.round(p.y)} · x ${Math.round(p.x)}`;
    const pr = this.provinceAt(p);
    if (pr) text += pr.province ? ` · province ${pr.province.no}${pr.province.fields["Region Name"] ? ` (${pr.province.fields["Region Name"]})` : ""}` : " · province (not in the CSV)";
    if (pr?.province && this.state.colouring) {
      const g = groupOf(this.colouring, this.state.colouring, this.state.year, pr.province.no);
      if (g) text += ` · ${g.name}`;
    }
    this.status.textContent = text;
  }

  // ------------------------------------------------------------------ panel

  private openPanel(title: string): HTMLElement {
    const close = h("button", { type: "button", class: "eh-panel-kapat", "aria-label": "Close" }, "×");
    close.addEventListener("click", () => this.closePanel());
    const body = h("div", { class: "eh-panel-govde" });
    this.panel.replaceChildren(h("div", { class: "eh-panel-ust" }, h("div", { class: "eh-panel-baslik" }, title), close), body);
    this.panel.classList.add("is-active");
    return body;
  }

  closePanel(): void {
    this.panel.classList.remove("is-active");
    this.panel.replaceChildren();
    this.selected = null;
    this.highlight(null);
  }

  private noteLink(n: Note, text = n.title): HTMLAnchorElement {
    return h("a", { class: "internal-link", href: noteHref(n.path) }, text);
  }

  // ------------------------------------------------------------------ markers (isaretleriYenile)

  refreshMarkers(): void {
    this.markerLayer.replaceChildren();
    this.markers = markersOf(this.index, this.cfg).map((m) => {
      const el = h(
        "div",
        { class: "eh-isaret", "data-tur": m.type || "none" },
        h("div", { class: "eh-isaret-ikon" }, h("span", {}, TYPE_GLYPH[m.type] ?? "•")),
        h("div", { class: "eh-isaret-ad" }, m.note.title),
      );
      this.markerLayer.append(el);
      return { ...m, el };
    });
    this.applyFilter();
    this.draw();
  }

  private applyFilter(): void {
    for (const m of this.markers) {
      const hidden = this.hiddenTypes.has(m.type || "none") || (m.cultures.length ? m.cultures.every((c) => this.hiddenCultures.has(c)) : this.hiddenCultures.has("none"));
      m.el.classList.toggle("eh-gizli", hidden);
    }
    this.buttons.get("filter")?.classList.toggle("is-active", this.hiddenTypes.size + this.hiddenCultures.size > 0);
  }

  private pulse(m: Marker & { el: HTMLElement }): void {
    this.focus(m.y, m.x);
    m.el.classList.remove("eh-nabiz");
    void m.el.offsetWidth;
    m.el.classList.add("eh-nabiz");
  }

  private markerMenu(m: Marker & { el: HTMLElement }): void {
    const body = this.openPanel(m.note.title);
    const move = h("button", { type: "button", class: "elma-button" }, "Move: tap the new spot");
    move.addEventListener("click", () => {
      this.closePanel();
      this.moving = m;
      this.say(`Tap the map where ${m.note.title} belongs`);
    });
    const remove = h("button", { type: "button", class: "elma-button is-danger" }, "Remove from this map");
    remove.addEventListener("click", async () => {
      if (!confirm(`Remove ${m.note.title}'s ${this.cfg.field}?`)) return;
      await editNote(m.note.path, (t) => writeRawProp(t, this.cfg.field, ""));
      this.closePanel();
      this.afterEdit();
    });
    body.append(
      h("p", {}, this.noteLink(m.note, "Open the note →")),
      h("p", { class: "eh-soluk" }, `${this.cfg.field}: [${Math.round(m.y)}, ${Math.round(m.x)}]`),
      h("div", { class: "elma-actions" }, move, remove),
    );
  }

  /** "Place note here…" (haritaMenusu): pick a note; its position is written there. */
  private longPress(clientX: number, clientY: number): void {
    const p = this.toImage(clientX, clientY);
    if (!this.inside(p)) return;
    const [y, x] = locationValue(p);
    const body = this.openPanel(`Place a note at [${y}, ${x}]`);
    const located = new Set(this.markers.map((m) => m.note.path));
    const notes = placeable(this.index, this.cfg).sort((a, b) => Number(located.has(a.path)) - Number(located.has(b.path)) || a.title.localeCompare(b.title));
    const filter = h("input", { type: "search", placeholder: "Note to place here", autocomplete: "off", class: "eh-ara" });
    const list = h("ul", { class: "eh-liste" });
    const drawList = (): void => {
      const q = filter.value.trim().toLowerCase();
      list.replaceChildren(
        ...notes
          .filter((n) => !q || n.title.toLowerCase().includes(q) || n.aliases.some((a) => a.toLowerCase().includes(q)))
          .slice(0, 40)
          .map((n) => {
            const b = h("button", { type: "button", class: "eh-sonuc" }, h("span", {}, n.title), located.has(n.path) ? h("span", { class: "eh-rozet" }, "moves it") : "");
            b.addEventListener("click", async () => {
              this.closePanel();
              await this.writeLocation(n, p);
            });
            return h("li", {}, b);
          }),
      );
    };
    filter.addEventListener("input", drawList);
    drawList();
    const copy = h("button", { type: "button", class: "elma-link-button eh-blok" }, `Copy coordinates [${y}, ${x}]`);
    copy.addEventListener("click", () => void navigator.clipboard?.writeText(`[${y}, ${x}]`).then(() => (copy.textContent = "Copied")));
    body.append(filter, list, copy);
    if (this.provinceAt(p)) {
      const details = h("button", { type: "button", class: "elma-link-button eh-blok" }, "Province details");
      details.addEventListener("click", () => this.selectProvince(p));
      body.append(details);
    }
    filter.focus();
  }

  /** konumYaz: writes `[y, x]`; on a continental map, fills an empty `continent`. */
  private async writeLocation(n: Note, p: Point): Promise<void> {
    const [y, x] = locationValue(p);
    await editNote(n.path, (t) => {
      let out = writeRawProp(t, this.cfg.field, `[${y}, ${x}]`);
      if (this.cfg.continent && this.cfg.field !== "world-location" && isEmpty(n.data.continent)) {
        out = writeRawProp(out, "continent", JSON.stringify(`[[${this.cfg.continent}]]`));
      }
      return out;
    });
    this.say(`${n.title}: ${this.cfg.field} = [${y}, ${x}]`);
    window.setTimeout(() => this.say(""), 2500);
    this.afterEdit();
  }

  /** After the phone wrote to a note: the index is rebuilt and the markers redrawn. */
  private onEdited: (() => Promise<VaultIndex | null>) | null = null;
  setReload(fn: () => Promise<VaultIndex | null>): void {
    this.onEdited = fn;
  }
  private afterEdit(): void {
    void this.onEdited?.().then((index) => {
      if (!index) return;
      this.index = index;
      this.refreshMarkers();
    });
  }

  // ------------------------------------------------------------------ search and filter (aramaYap, suzPaneliAc)

  private openSearch(): void {
    const body = this.openPanel("Search");
    const input = h("input", { type: "search", class: "eh-ara", placeholder: "Notes or provinces…", autocomplete: "off" });
    const out = h("ul", { class: "eh-liste" });
    const located = new Map(this.markers.map((m) => [m.note.path, m]));
    const run = (): void => {
      const q = input.value.trim().toLowerCase();
      out.replaceChildren();
      if (!q) return;
      const found = placeable(this.index, this.cfg)
        .filter((n) => [n.title, ...n.aliases].some((a) => a.toLowerCase().includes(q)))
        .sort((a, b) => Number(located.has(b.path)) - Number(located.has(a.path)) || a.title.localeCompare(b.title))
        .slice(0, 25);
      for (const n of found) {
        const m = located.get(n.path);
        const b = h("button", { type: "button", class: "eh-sonuc" }, h("span", { class: "eh-sonuc-ikon" }, TYPE_GLYPH[n.type] ?? "•"), h("span", {}, n.title), m ? "" : h("span", { class: "eh-rozet" }, "not placed: tap to place"));
        b.addEventListener("click", () => {
          this.closePanel();
          if (m) this.pulse(m);
          else {
            this.placing = n;
            this.say(`Tap the map to place ${n.title}`);
          }
        });
        out.append(h("li", {}, b));
      }
      if (this.prov) {
        const num = parseInt(q.replace(/^(province|il)\s*/, ""), 10);
        const isNum = /^((province|il)\s*)?\d+$/.test(q);
        for (const pr of this.prov.list.filter((p) => (isNum && p.no === num) || (p.fields["Region Name"] ?? "").toLowerCase().includes(q)).slice(0, 10)) {
          const square = h("span", { class: "eh-renk-kare" });
          square.style.background = `rgb(${pr.colour.join(",")})`;
          const b = h("button", { type: "button", class: "eh-sonuc" }, square, h("span", {}, pr.fields["Region Name"] || `Province ${pr.no}`), h("span", { class: "eh-rozet" }, `province-no ${pr.no}`));
          b.addEventListener("click", () => {
            const c = this.provinceCentre(pr.no);
            if (!c) return;
            this.focus(c.y, c.x, 2);
            this.selectProvince(c);
          });
          out.append(h("li", {}, b));
        }
      }
      if (!out.childElementCount) out.append(h("li", { class: "eh-sonuc-yok" }, "No results"));
    };
    input.addEventListener("input", run);
    body.append(input, out);
    input.focus();
  }

  private openFilter(): void {
    const body = this.openPanel("Filter");
    const count = (fn: (m: Marker) => string[]): [string, number][] => {
      const s = new Map<string, number>();
      for (const m of this.markers) for (const v of fn(m)) s.set(v, (s.get(v) ?? 0) + 1);
      return [...s].sort((a, b) => a[0].localeCompare(b[0]));
    };
    const group = (title: string, values: [string, number][], set: Set<string>): void => {
      if (!values.length) return;
      body.append(h("h5", {}, title));
      for (const [v, n] of values) {
        const box = h("input", { type: "checkbox", checked: !set.has(v) });
        box.addEventListener("change", () => {
          if (box.checked) set.delete(v);
          else set.add(v);
          this.applyFilter();
        });
        body.append(h("label", { class: "eh-secim" }, box, h("span", {}, v === "none" ? "(not specified)" : v.charAt(0).toUpperCase() + v.slice(1)), h("span", { class: "eh-sayi" }, String(n))));
      }
    };
    group("Type", count((m) => [m.type || "none"]), this.hiddenTypes);
    group("Culture", count((m) => (m.cultures.length ? m.cultures : ["none"])), this.hiddenCultures);
    if (!this.markers.length) body.append(h("p", { class: "eh-soluk" }, "No notes are on this map yet. Long-press a spot to place a note there."));
    else {
      const all = h("button", { type: "button", class: "elma-button" }, "Show all");
      all.addEventListener("click", () => {
        this.hiddenTypes.clear();
        this.hiddenCultures.clear();
        this.applyFilter();
        this.openFilter();
      });
      body.append(all);
    }
  }

  // ------------------------------------------------------------------ provinces (ilBul, ilSec)

  private provinceAt(p: Point): { key: number; colour: [number, number, number]; province: Province | null } | null {
    if (!this.prov || !this.inside(p)) return null;
    const i = (Math.floor(p.y) * this.W + Math.floor(p.x)) * 4;
    const d = this.prov.data.data;
    if (d[i + 3] === 0) return null;
    const colour: [number, number, number] = [d[i]!, d[i + 1]!, d[i + 2]!];
    const key = colourKey(colour);
    if (key === 0) return null; // black: sea and borders, as in the plugin (key <= 0)
    return { key, colour, province: this.prov.byColour.get(key) ?? null };
  }

  /** The province's centroid, or its pixel nearest to it when the province is concave (ilMerkezi). */
  private provinceCentre(no: number): Point | null {
    const pr = this.prov;
    if (!pr || !pr.n[no]) return null;
    const cx = Math.round(pr.sx[no]! / pr.n[no]!);
    const cy = Math.round(pr.sy[no]! / pr.n[no]!);
    if (pr.idx[cy * this.W + cx] === no) return { x: cx, y: cy };
    const b = pr.bounds.get(no)!;
    let best: Point | null = null;
    let bestD = Infinity;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = b.x0; x <= b.x1; x++) {
        if (pr.idx[y * this.W + x] !== no) continue;
        const dd = (x - cx) ** 2 + (y - cy) ** 2;
        if (dd < bestD) {
          bestD = dd;
          best = { x, y };
        }
      }
    }
    return best;
  }

  /** Outlines the selected province (vurgula). */
  private highlight(no: number | null): void {
    const c = this.highlightCanvas.getContext("2d")!;
    c.clearRect(0, 0, this.W, this.H);
    const pr = this.prov;
    if (no == null || !pr || !pr.n[no]) return;
    const b = pr.bounds.get(no)!;
    const w = b.x1 - b.x0 + 1;
    const hh = b.y1 - b.y0 + 1;
    const out = c.createImageData(w, hh);
    const o = out.data;
    const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= this.W || y >= this.H ? -1 : pr.idx[y * this.W + x]!);
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = b.x0; x <= b.x1; x++) {
        if (at(x, y) !== no) continue;
        const edge = at(x - 1, y) !== no || at(x + 1, y) !== no || at(x, y - 1) !== no || at(x, y + 1) !== no;
        const j = ((y - b.y0) * w + (x - b.x0)) * 4;
        if (edge) o.set([255, 200, 40, 255], j);
        else o.set([255, 255, 255, 90], j);
      }
    }
    c.putImageData(out, b.x0, b.y0);
  }

  private selectProvince(p: Point): void {
    const found = this.provinceAt(p);
    if (!found) {
      this.closePanel();
      return;
    }
    const pr = found.province;
    const name = pr?.fields["Region Name"];
    const body = this.openPanel(name || (pr ? `Province ${pr.no}` : "Unknown province"));
    this.selected = pr?.no ?? null;
    this.highlight(this.selected);
    const square = h("span", { class: "eh-renk-kare" });
    square.style.background = `rgb(${found.colour.join(",")})`;
    body.append(h("div", { class: "eh-il-ust" }, square, h("span", {}, `province-no ${pr ? pr.no : "–"} · province-colour ${found.colour.join(",")}`)));
    if (!pr) {
      body.append(h("p", { class: "eh-soluk" }, "This colour is not in the province CSV."));
      return;
    }
    const fields = Object.entries(pr.fields);
    if (fields.length) {
      body.append(h("table", { class: "eh-tablo" }, ...fields.map(([k, v]) => h("tr", {}, h("th", {}, CSV_LABEL[k] ?? k), h("td", {}, v)))));
    }
    const groups = COLOURING_LAYERS.map((layer) => [layer, groupOf(this.colouring, layer, this.state.year, pr.no)] as const).filter(([, g]) => g);
    if (groups.length) {
      body.append(h("h5", {}, `In ${this.state.year}`));
      body.append(
        h(
          "table",
          { class: "eh-tablo" },
          ...groups.map(([layer, g]) => {
            const sw = h("span", { class: "eh-renk-kare" });
            sw.style.background = g!.colour;
            const note = g!.note ? this.index.resolveNote(g!.note.replace(/^\[\[|\]\]$/g, "")) : undefined;
            return h("tr", {}, h("th", {}, COLOURING_SINGULAR[layer]), h("td", {}, sw, " ", note ? this.noteLink(note, g!.name) : g!.name));
          }),
        ),
      );
    }
    const notes = provinceNotes(this.index, this.cfg, pr.no, found.colour);
    body.append(h("h5", {}, "Notes"));
    if (notes.length) body.append(h("ul", {}, ...notes.map((n) => h("li", {}, this.noteLink(n)))));
    else {
      body.append(h("p", { class: "eh-soluk" }, "No note is linked to this province."));
      const create = h("button", { type: "button", class: "elma-button" }, "Create province note");
      create.addEventListener("click", () => void this.createProvinceNote(name ?? "", pr, found.colour));
      body.append(create);
    }
  }

  /** ilNotuAc: a region note from the Region template, tied to the province and placed at its centre. */
  private async createProvinceNote(suggested: string, pr: Province, colour: [number, number, number]): Promise<void> {
    const title = prompt("Name of the new province note", suggested)?.trim();
    if (!title) return;
    if (this.index.resolveNote(title)) {
      alert(`${title} already exists.`);
      return;
    }
    const path = `${this.cfg.folder || "Canon"}/Regions/${title}.md`;
    const template = this.index.allFiles.includes("Templates/Region.md") ? await this.index.source.readText("Templates/Region.md") : "---\ntype: region\n---\n";
    let text = instantiate(template, new Date()).text;
    if (!/^---\r?\n/.test(text)) text = `---\ntype: region\n---\n${text}`;
    text = writeRawProp(text, "type", (text.match(/^type:\s*(\S.*)$/m)?.[1] ?? "region").trim());
    if (this.cfg.continent) text = writeRawProp(text, "continent", JSON.stringify(`[[${this.cfg.continent}]]`));
    text = writeRawProp(text, "province-no", String(pr.no));
    text = writeRawProp(text, "province-colour", JSON.stringify(colour.join(",")));
    const c = this.provinceCentre(pr.no);
    if (c) text = writeRawProp(text, this.cfg.field, `[${c.y}, ${c.x}]`);
    try {
      await createFile(path, text);
      location.hash = noteHref(path);
    } catch (e) {
      alert((e as Error).message);
    }
  }

  // ------------------------------------------------------------------ colouring, view only (boyaCiz, grupAdlariniKur)

  private openColouring(): void {
    const body = this.openPanel("Colouring");
    const layer = h(
      "select",
      { "aria-label": "Colouring layer" },
      h("option", { value: "", selected: !this.state.colouring }, "Off"),
      ...COLOURING_LAYERS.map((l) => h("option", { value: l, selected: this.state.colouring === l }, l)),
    );
    const yearOut = h("output", {}, String(this.state.year));
    const year = h("input", { type: "range", min: String(YEAR_FIRST), max: String(YEAR_LAST), step: "1", value: String(this.state.year), "aria-label": "Year" });
    const names = h("input", { type: "checkbox", checked: this.state.names });
    const legend = h("div", { class: "eh-lejant" });
    const update = (): void => {
      this.state.colouring = (layer.value || null) as ColouringLayer | null;
      this.state.year = Number(year.value);
      this.state.names = names.checked;
      yearOut.textContent = year.value;
      this.el.classList.toggle("eh-grup-adlari-gizli", !this.state.names);
      saveState(this.id, this.state);
      this.drawColouring();
      legend.replaceChildren(...this.legendRows());
    };
    layer.addEventListener("change", update);
    year.addEventListener("input", update);
    names.addEventListener("change", update);
    body.append(
      h("p", { class: "eh-soluk" }, "Borders by period, as painted on the PC; for any year, the latest period up to it is shown."),
      h("label", { class: "eh-satir" }, h("span", {}, "Layer"), layer),
      h("label", { class: "eh-satir" }, h("span", {}, "Year"), year, yearOut),
      h("label", { class: "eh-secim" }, names, h("span", {}, "Names on the map")),
      legend,
    );
    legend.replaceChildren(...this.legendRows());
  }

  private legendRows(): HTMLElement[] {
    if (!this.state.colouring) return [];
    const layer = this.colouring.layers[this.state.colouring]!;
    const counts = new Map<string, number>();
    for (const gid of Object.values(assignment(this.colouring, this.state.colouring, this.state.year))) counts.set(gid, (counts.get(gid) ?? 0) + 1);
    if (!counts.size) return [h("p", { class: "eh-soluk" }, `Nothing is painted on the ${this.state.colouring} layer by ${this.state.year}.`)];
    return [...counts].map(([gid, n]) => {
      const g = layer.groups[gid];
      const sw = h("span", { class: "eh-renk-kare" });
      sw.style.background = g?.colour ?? "#888";
      const note = g?.note ? this.index.resolveNote(g.note.replace(/^\[\[|\]\]$/g, "")) : undefined;
      return h("div", { class: "eh-lejant-satir" }, sw, note ? this.noteLink(note, g!.name) : h("span", {}, g?.name ?? gid), h("span", { class: "eh-sayi" }, `${n} province${n === 1 ? "" : "s"}`));
    });
  }

  private drawColouring(): void {
    const c = this.colourCanvas.getContext("2d")!;
    c.clearRect(0, 0, this.W, this.H);
    this.labelLayer.replaceChildren();
    this.groupLabels = [];
    const pr = this.prov;
    const layerName = this.state.colouring;
    if (!pr || !layerName) {
      this.draw();
      return;
    }
    const layer = this.colouring.layers[layerName]!;
    const count = pr.list.length;
    const groupOfProvince = new Int32Array(count + 1).fill(-1);
    const colours: [number, number, number][] = [];
    const order = new Map<string, number>();
    const assigned = assignment(this.colouring, layerName, this.state.year);
    for (const [no, gid] of Object.entries(assigned)) {
      const g = layer.groups[gid];
      const n = Number(no);
      if (!g || !(n >= 1 && n <= count)) continue;
      if (!order.has(gid)) {
        order.set(gid, colours.length);
        colours.push(hexRgb(g.colour));
      }
      groupOfProvince[n] = order.get(gid)!;
    }
    if (colours.length) {
      const { idx } = pr;
      const W = this.W;
      const H = this.H;
      const out = c.createImageData(W, H);
      const o = out.data;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const gi = groupOfProvince[idx[i]!]!;
          if (gi < 0) continue;
          const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1 ||
            groupOfProvince[idx[i - 1]!] !== gi || groupOfProvince[idx[i + 1]!] !== gi || groupOfProvince[idx[i - W]!] !== gi || groupOfProvince[idx[i + W]!] !== gi;
          const r = colours[gi]!;
          const j = i * 4;
          if (edge) o.set([r[0] * 0.45, r[1] * 0.45, r[2] * 0.45, 255], j);
          else o.set([r[0], r[1], r[2], 150], j);
        }
      }
      c.putImageData(out, 0, 0);
    }
    // Each group's name at the centre of its largest cluster of neighbouring provinces.
    const seen = new Set<number>();
    const best = new Map<string, { n: number; sx: number; sy: number; cluster: number[] }>();
    for (const [noS, gid] of Object.entries(assigned)) {
      const no = Number(noS);
      if (seen.has(no) || !layer.groups[gid] || !pr.n[no]) continue;
      const cluster: number[] = [];
      const stack = [no];
      let n = 0;
      let sx = 0;
      let sy = 0;
      seen.add(no);
      while (stack.length) {
        const u = stack.pop()!;
        cluster.push(u);
        n += pr.n[u]!;
        sx += pr.sx[u]!;
        sy += pr.sy[u]!;
        for (const v of pr.neighbours[u]!) {
          if (!seen.has(v) && assigned[String(v)] === gid) {
            seen.add(v);
            stack.push(v);
          }
        }
      }
      const prev = best.get(gid);
      if (!prev || n > prev.n) best.set(gid, { n, sx, sy, cluster });
    }
    for (const [gid, k] of best) {
      const cx = k.sx / k.n;
      const cy = k.sy / k.n;
      let x = cx;
      let y = cy;
      if (!k.cluster.includes(pr.idx[Math.round(cy) * this.W + Math.round(cx)]!)) {
        let bestD = Infinity;
        for (const u of k.cluster) {
          const ux = pr.sx[u]! / pr.n[u]!;
          const uy = pr.sy[u]! / pr.n[u]!;
          const dd = (ux - cx) ** 2 + (uy - cy) ** 2;
          if (dd < bestD) {
            bestD = dd;
            x = ux;
            y = uy;
          }
        }
      }
      const el = h("div", { class: "eh-grup-ad" }, layer.groups[gid]!.name);
      this.labelLayer.append(el);
      this.groupLabels.push({ el, x, y, n: k.n });
    }
    this.buttons.get("colour")?.classList.toggle("is-active", !!layerName);
    this.draw();
  }

  // ------------------------------------------------------------------ ruler (cetvel)

  private toggleRuler(): void {
    this.ruler = this.ruler ? null : [];
    this.viewport.classList.toggle("eh-olcum", !!this.ruler);
    this.buttons.get("ruler")?.classList.toggle("is-active", !!this.ruler);
    if (this.ruler) {
      const body = this.openPanel("Measure");
      const undo = h("button", { type: "button", class: "elma-button" }, "Remove last point");
      undo.addEventListener("click", () => {
        this.ruler?.pop();
        this.draw();
      });
      const done = h("button", { type: "button", class: "elma-button" }, "Done");
      done.addEventListener("click", () => this.toggleRuler());
      body.append(h("p", { class: "eh-soluk" }, `Tap the map to add points.${this.cfg.scale ? ` 1 px ≈ ${this.cfg.scale} ${this.cfg.unit}.` : " This map has no scale; distances are in pixels."}`), h("div", { class: "elma-actions" }, undo, done));
    } else this.closePanel();
    this.draw();
  }

  private drawRuler(): void {
    const svg = this.rulerSvg;
    svg.replaceChildren();
    if (!this.ruler) {
      this.rulerText.classList.remove("is-active");
      return;
    }
    const screen = this.ruler.map((p) => [this.tx + p.x * this.k, this.ty + p.y * this.k] as const);
    if (screen.length > 1) {
      const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      line.setAttribute("points", screen.map((s) => s.join(",")).join(" "));
      svg.append(line);
    }
    for (const [x, y] of screen) {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", String(x));
      c.setAttribute("cy", String(y));
      c.setAttribute("r", "5");
      svg.append(c);
    }
    const { total, last } = pathLength(this.ruler);
    this.rulerText.classList.add("is-active");
    this.rulerText.textContent = this.ruler.length === 0 ? "Tap the first point" : this.ruler.length === 1 ? "Tap the next point" : `Total ${distance(total, this.cfg)} · last ${distance(last, this.cfg)}`;
  }
}
