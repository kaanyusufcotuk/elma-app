"use strict";
// Elma Map: image map plugin for the Souls on The Apple vault.
// No build step; no dependency other than the Obsidian API.
//
// Internal identifiers keep their original (Turkish) names; everything the vault and the user see is English.
// Data schema: note properties `type`, `continent`, `culture`, `created`, `province-no`,
// `map-location: [y, x]` (continental maps; `world-location` on the world map),
// `province-colour`; the colouring file `<continent>_coloring.json` uses
// { version, layers: { States|Cultures|Denominations: { groups: { id: { name, colour, note } }, periods } } }.
// Colouring files in the old Turkish schema (katmanlar/Ülkeler/gruplar/dönemler) are migrated when read.

const {
  Plugin, MarkdownRenderChild, Menu, Notice, Modal, Setting, FuzzySuggestModal,
  Keymap, TFile, parseYaml, setIcon, normalizePath, debounce, moment,
} = require("obsidian");

const TUR_IKON = {
  state: "crown", place: "map-pin", city: "castle", people: "users", institution: "landmark", family: "shield",
  event: "flame", person: "user", continent: "globe", being: "ghost", concept: "lightbulb", deity: "sun", branch: "church",
  magic: "sparkles", technology: "cog", document: "scroll",
};
// Old Turkish type values → English (for notes that have not been migrated).
const ESKI_TUR = {
  devlet: "state", yer: "place", "şehir": "city", halk: "people", kurum: "institution", aile: "family",
  olay: "event", "kişi": "person", "kıta": "continent", "varlık": "being", kavram: "concept", "tanrı": "deity",
  kol: "branch", "büyü": "magic", teknoloji: "technology", belge: "document",
};
// Reads a property by its English key, falling back to the old Turkish key.
const fmAl = (fm, en, tr) => (fm?.[en] ?? (tr ? fm?.[tr] : undefined));
const turAl = (fm) => { const t = kucuk(listele(fmAl(fm, "type", "tür"))[0] || ""); return ESKI_TUR[t] || t; };
const VARSAYILAN_IKON = "circle-dot";
const CSV_ETIKET = {
  "Region Name": "Name", "Dominant Culture": "Dominant culture", "Dominant Religion": "Dominant religion",
};
const SVG_NS = "http://www.w3.org/2000/svg";

// Colouring: border layers painted province by province; each layer has periods tied to years between 850 and 930.
const BOYA_KATMANLARI = ["States", "Cultures", "Denominations"];
const BOYA_TEKIL = { States: "State", Cultures: "Culture", Denominations: "Denomination" };
const ESKI_KATMAN = { "Ülkeler": "States", "Kültürler": "Cultures", "Mezhepler": "Denominations" };
const YIL_ILK = 850, YIL_SON = 930, YIL_VARSAYILAN = 900;
const PALET = [
  "#9a4334", "#3f6f9e", "#c9a227", "#5b8c4a", "#8e5cc9", "#c46a2b", "#2f8f8f", "#a8476f",
  "#6b7a2e", "#4a5aa8", "#b5893c", "#7a3e8c", "#3d8b6a", "#a35c4a", "#5d7fa3", "#8c6d3f",
];
const bosBoyama = () => ({
  version: 1,
  layers: Object.fromEntries(BOYA_KATMANLARI.map((k) => [k, { groups: {}, periods: {} }])),
});
// Converts a colouring file in the old Turkish schema to the English schema; English files pass through unchanged.
function boyamaGoc(v) {
  if (!v || typeof v !== "object") return bosBoyama();
  if (!v.katmanlar) return v;
  const layers = {};
  for (const [ad, k] of Object.entries(v.katmanlar)) {
    const groups = {};
    for (const [id, g] of Object.entries(k.gruplar || {})) {
      groups[id] = { name: g.ad ?? "", colour: g.renk ?? PALET[0] };
      if (g.not) groups[id].note = g.not;
    }
    layers[ESKI_KATMAN[ad] || ad] = { groups, periods: k["dönemler"] || {} };
  }
  return { version: v["sürüm"] ?? 1, layers };
}
const yilSinirla = (y) => Math.min(YIL_SON, Math.max(YIL_ILK, Math.round(Number(y) || YIL_VARSAYILAN)));

// Lower-case without the Turkish dotted/dotless I trap.
const kucuk = (s) => String(s ?? "").replace(/İ/g, "i").toLowerCase();
const buyukBas = (s) => { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); };
const sayiYaz = (n) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });
const listele = (v) => (v == null || v === "" ? [] : [].concat(v)).map((s) => String(s).trim()).filter(Boolean);
const hexRgb = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ""));
  const n = m ? parseInt(m[1], 16) : 0x8a8a8a;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// `location: [y, x]` or "y, x" → {y, x}
function konumOku(v) {
  if (v == null) return null;
  const a = typeof v === "string" ? v.replace(/[[\]]/g, "").split(",") : v;
  if (!Array.isArray(a) || a.length < 2) return null;
  const y = parseFloat(String(a[0])), x = parseFloat(String(a[1]));
  return Number.isFinite(y) && Number.isFinite(x) ? { y, x } : null;
}

function ayarCoz(kaynak) {
  const y = parseYaml(kaynak) || {};
  // Accept both the original Turkish schema and the English schema used by map notes.
  let katmanlar = y["katmanlar"] ?? y["layers"] ?? {};
  if (typeof katmanlar === "string") katmanlar = [katmanlar];
  if (Array.isArray(katmanlar)) {
    katmanlar = Object.fromEntries(katmanlar.map((p) => [String(p).split("/").pop().replace(/\.\w+$/, ""), p]));
  }
  // Old Turkish tab names → English.
  const adEsle = { Fiziki: "Physical", "İller": "Provinces", "Bölünmüş": "Divided", "Boş": "Blank" };
  katmanlar = Object.fromEntries(Object.entries(katmanlar).map(([ad, yol]) => [adEsle[ad] || ad, yol]));
  const yuk = y["yükseklik"] ?? y["height"] ?? 700;
  const csv = y["csv"] || null;
  const kita = y["kıta"] ?? y["continent"] ?? "";
  return {
    kita: String(kita).replace(/^\[\[|\]\]$/g, ""),
    klasor: String(y["klasör"] ?? y["folder"] ?? "").replace(/^\/|\/$/g, ""),
    alan: y["alan"] || y["field"] || "map-location",
    katmanlar,
    iller: y["iller"] || y["provinces"] || null,
    csv,
    boyama: y["coloring"] || y["boyama"] || (csv ? String(csv).replace(/(_provinces)?\.csv$/i, "_coloring.json") : null),
    olcek: parseFloat(y["ölçek"] ?? y["scale"]) || null,
    birim: y["birim"] || y["unit"] || "km",
    yukseklik: typeof yuk === "number" ? `${yuk}px` : String(yuk),
  };
}

// Province CSV: every colour row after the "R,G,B" header row is a province; province-no starts at 1.
function csvOku(metin) {
  const satirlar = metin.split(/\r?\n/).map((s) => s.split(",").map((h) => h.trim()));
  let bas = -1;
  satirlar.forEach((r, i) => { if (kucuk(r[0]) === "r" && kucuk(r[1]) === "g" && kucuk(r[2]) === "b") bas = i; });
  const basliklar = bas >= 0 ? satirlar[bas] : [];
  const iller = [];
  const renkten = new Map();
  for (let i = bas + 1; i < satirlar.length; i++) {
    const r = satirlar[i];
    if (r.length < 3 || !r.slice(0, 3).every((h) => /^\d+$/.test(h))) continue;
    const renk = r.slice(0, 3).map(Number);
    const il = { no: iller.length + 1, renk, alanlar: {} };
    for (let j = 3; j < basliklar.length; j++) if (basliklar[j] && r[j]) il.alanlar[basliklar[j]] = r[j];
    iller.push(il);
    renkten.set((renk[0] << 16) | (renk[1] << 8) | renk[2], il);
  }
  return { iller, renkten };
}

class NotSecici extends FuzzySuggestModal {
  constructor(app, dosyalar, alan, secince) {
    super(app);
    this.alan = alan;
    this.secince = secince;
    const konumlu = (f) => !!konumOku(app.metadataCache.getFileCache(f)?.frontmatter?.[alan]);
    this.dosyalar = [...dosyalar].sort((a, b) => konumlu(a) - konumlu(b) || a.basename.localeCompare(b.basename, "en"));
    this.konumlu = konumlu;
    this.setPlaceholder("Note to place… (✓ marks notes already on the map)");
  }
  getItems() { return this.dosyalar; }
  getItemText(f) { return `${f.basename}${this.konumlu(f) ? "  ✓" : ""}`; }
  onChooseItem(f) { this.secince(f); }
}

class AdSor extends Modal {
  constructor(app, baslik, varsayilan, secince) {
    super(app);
    this.baslik = baslik;
    this.deger = varsayilan || "";
    this.secince = secince;
  }
  onOpen() {
    this.titleEl.setText(this.baslik);
    const gonder = () => {
      const ad = this.deger.trim().replace(/[\\/:*?"<>|#^[\]]/g, "");
      if (!ad) return;
      this.close();
      this.secince(ad);
    };
    new Setting(this.contentEl).setName("Note name").addText((t) => {
      t.setValue(this.deger).onChange((v) => (this.deger = v));
      t.inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") gonder(); });
      setTimeout(() => t.inputEl.focus(), 0);
    });
    new Setting(this.contentEl).addButton((b) => b.setButtonText("Create").setCta().onClick(gonder));
  }
  onClose() { this.contentEl.empty(); }
}

class NotAra extends FuzzySuggestModal {
  constructor(app, dosyalar, oncelik, secince) {
    super(app);
    this.secince = secince;
    this.dosyalar = [...dosyalar].sort((a, b) => oncelik(b) - oncelik(a) || a.basename.localeCompare(b.basename, "en"));
    this.setPlaceholder("Note to link to the group…");
  }
  getItems() { return this.dosyalar; }
  getItemText(f) { return f.basename; }
  onChooseItem(f) { this.secince(f); }
}

// Colouring group: name, colour and an optional linked note.
class GrupPenceresi extends Modal {
  constructor(app, baslik, grup, notSec, secince) {
    super(app);
    this.baslik = baslik;
    this.grup = Object.assign({ name: "", colour: PALET[0], note: "" }, grup);
    this.notSec = notSec;
    this.secince = secince;
  }
  onOpen() {
    this.titleEl.setText(this.baslik);
    const g = this.grup;
    let adGirdi;
    const gonder = () => {
      g.name = g.name.trim();
      if (!g.name) { new Notice("The group needs a name."); return; }
      this.close();
      this.secince(g);
    };
    new Setting(this.contentEl).setName("Name").addText((t) => {
      adGirdi = t;
      t.setValue(g.name).onChange((v) => (g.name = v));
      t.inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") gonder(); });
      setTimeout(() => t.inputEl.focus(), 0);
    });
    new Setting(this.contentEl).setName("Colour").addColorPicker((c) => c.setValue(g.colour).onChange((v) => (g.colour = v)));
    const notAyar = new Setting(this.contentEl).setName("Linked note");
    const notYaz = () => notAyar.setDesc(g.note ? `[[${g.note}]]` : "None (optional)");
    notYaz();
    notAyar.addButton((b) => b.setButtonText("Choose…").onClick(() => this.notSec((f) => {
      g.note = f.basename;
      notYaz();
      if (!g.name.trim()) { g.name = f.basename; adGirdi.setValue(g.name); }
    })));
    notAyar.addExtraButton((b) => b.setIcon("x").setTooltip("Remove link").onClick(() => { g.note = ""; notYaz(); }));
    new Setting(this.contentEl).addButton((b) => b.setButtonText("Save").setCta().onClick(gonder));
  }
  onClose() { this.contentEl.empty(); }
}

class YilSor extends Modal {
  constructor(app, baslik, varsayilan, secince) {
    super(app);
    this.baslik = baslik;
    this.deger = String(varsayilan ?? "");
    this.secince = secince;
  }
  onOpen() {
    this.titleEl.setText(this.baslik);
    const gonder = () => {
      const yil = parseInt(this.deger, 10);
      if (!(yil >= YIL_ILK && yil <= YIL_SON)) { new Notice(`The year must be between ${YIL_ILK} and ${YIL_SON}.`); return; }
      this.close();
      this.secince(yil);
    };
    new Setting(this.contentEl).setName("Year").setDesc(`${YIL_ILK}–${YIL_SON}, counted from Sacrificandus's death`).addText((t) => {
      t.setValue(this.deger).onChange((v) => (this.deger = v));
      t.inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") gonder(); });
      setTimeout(() => { t.inputEl.focus(); t.inputEl.select(); }, 0);
    });
    new Setting(this.contentEl).addButton((b) => b.setButtonText("OK").setCta().onClick(gonder));
  }
  onClose() { this.contentEl.empty(); }
}

class ElmaHarita extends MarkdownRenderChild {
  constructor(eklenti, el, ayar, ctx) {
    super(el);
    this.eklenti = eklenti;
    this.app = eklenti.app;
    this.ayar = ayar;
    this.ctx = ctx;
    this.kimlik = ayar.kita || ctx.sourcePath;
    this.hoverPopover = null;
    this.k = 1; this.tx = 0; this.ty = 0; this.sigK = 1;
    this.W = 0; this.H = 0;
    this.il = null;              // { veri: ImageData, renkten, iller, istat: Map }
    this.isaretler = [];         // { dosya, fm, y, x, tur, kulturler, el }
    this.gizliTur = new Set();
    this.gizliKultur = new Set();
    this.cetvel = null;          // array of points while measuring
    this.imlec = null;           // cursor position in image coordinates
    this.yerlestirilecek = null; // note whose location the next click writes
    this.secilenIl = null;
    this.sigdirildi = false;
    this.boya = null;            // { veri, idx: province-no per pixel, ilN/ilSx/ilSy: province area and centre, komsu, bozuk }
    this.boyaKatman = null;      // visible colouring layer (null: off)
    this.boyaYil = YIL_VARSAYILAN;
    this.boyaAcik = false;       // while the colouring panel is open, clicks paint
    this.aktifGrup = null;       // group on the brush; "" is the eraser
    this.geriAl = [];            // undo functions
    this.firca = null;           // brush stroke in progress
    this.bosluk = false;         // while Space is held, dragging pans
    this.grupAdlari = [];        // { el, x, y, n }
  }

  async onload() {
    this.eklenti.haritalar.add(this);
    try {
      await this.kur();
    } catch (e) {
      console.error("Elma Map:", e);
      this.containerEl.createDiv({ cls: "eh-hata", text: `Elma Map could not load: ${e.message || e}` });
    }
  }

  onunload() {
    this.eklenti.haritalar.delete(this);
    this.gozlemci?.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.kayitZaman) { clearTimeout(this.kayitZaman); this.kayitZaman = null; this.boyaYaz(); }
  }

  dosyaBul(yol) {
    if (!yol) return null;
    yol = String(yol).replace(/^\[\[|\]\]$/g, "").split("|")[0];
    const f = this.app.vault.getAbstractFileByPath(normalizePath(yol))
      || this.app.metadataCache.getFirstLinkpathDest(yol, this.ctx.sourcePath);
    return f instanceof TFile ? f : null;
  }

  async bitmapOku(dosya) {
    const blob = new Blob([await this.app.vault.readBinary(dosya)]);
    return createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  }

  // ---------- Setup ----------

  async kur() {
    const a = this.ayar;
    const kap = this.containerEl;
    kap.empty();
    kap.addClass("elma-harita");
    kap.style.height = a.yukseklik;
    // Stops a click in Live Preview from reaching the editor and turning the block into source.
    kap.addEventListener("mousedown", (e) => e.stopPropagation());

    const eksik = [];
    const katmanlar = [];
    for (const [ad, yol] of Object.entries(a.katmanlar)) {
      const f = this.dosyaBul(yol);
      if (f) katmanlar.push({ ad, dosya: f }); else eksik.push(yol);
    }
    const ilDosya = this.dosyaBul(a.iller);
    if (a.iller && !ilDosya) eksik.push(a.iller);
    const temel = ilDosya || katmanlar[0]?.dosya;
    if (!temel) throw new Error(`image not found (${eksik.join(", ") || "no layers"})`);

    const bmp = await this.bitmapOku(temel);
    this.W = bmp.width; this.H = bmp.height;
    if (ilDosya) {
      const tuval = createEl("canvas", { attr: { width: this.W, height: this.H } });
      const c = tuval.getContext("2d", { willReadFrequently: true });
      c.drawImage(bmp, 0, 0);
      this.il = { veri: c.getImageData(0, 0, this.W, this.H), renkten: new Map(), iller: [], istat: new Map() };
      const csv = this.dosyaBul(a.csv);
      if (a.csv && !csv) eksik.push(a.csv);
      if (csv) Object.assign(this.il, csvOku(await this.app.vault.read(csv)));
      if (csv && a.boyama) await this.boyaHazirla();
    }
    bmp.close?.();

    // Toolbar
    const arac = kap.createDiv("eh-arac");
    this.sekmeler = arac.createDiv("eh-sekmeler");
    const sag = arac.createDiv("eh-arac-sag");
    const aramaKutu = sag.createDiv("eh-arama");
    this.ara = aramaKutu.createEl("input", { type: "search", cls: "eh-ara", attr: { placeholder: "Search notes or provinces…" } });
    this.sonuclar = aramaKutu.createDiv("eh-sonuclar");
    this.dugmeler = {};
    const dugme = (ad, ikon, ipucu, fn) => {
      const b = sag.createEl("button", { cls: "eh-dugme clickable-icon", attr: { "aria-label": ipucu } });
      setIcon(b, ikon);
      b.addEventListener("click", fn);
      this.dugmeler[ad] = b;
    };
    if (this.boya) dugme("boya", "paintbrush", "Colouring: state, culture and denomination borders", () => this.boyaPaneliAc());
    dugme("suz", "filter", "Filter", () => this.suzPaneliAc());
    dugme("adlar", "tag", "Show names", () => {
      kap.toggleClass("eh-adlar-acik", !kap.hasClass("eh-adlar-acik"));
      this.dugmeler.adlar.toggleClass("is-active", kap.hasClass("eh-adlar-acik"));
    });
    dugme("cetvel", "ruler", "Measure distance", () => this.cetvelAcKapa());
    dugme("sigdir", "scan", "Fit map", () => this.sigdir());
    dugme("tam", "maximize", "Full screen", () => {
      if (document.fullscreenElement === kap) document.exitFullscreen(); else kap.requestFullscreen?.();
    });

    // Viewport
    this.gorus = kap.createDiv({ cls: "eh-gorus", attr: { tabindex: "0" } });
    this.sahne = this.gorus.createDiv("eh-sahne");
    this.sahne.style.width = `${this.W}px`;
    this.sahne.style.height = `${this.H}px`;
    this.katmanEl = new Map();
    for (const k of katmanlar) {
      const img = this.sahne.createEl("img", { cls: "eh-katman", attr: { src: this.app.vault.getResourcePath(k.dosya), draggable: "false" } });
      if (ilDosya && k.dosya.path === ilDosya.path) img.addClass("eh-pikselli");
      this.katmanEl.set(k.ad, img);
    }
    this.boyaTuval = this.sahne.createEl("canvas", { cls: "eh-boya", attr: { width: this.W, height: this.H } });
    this.vurguTuval = this.sahne.createEl("canvas", { cls: "eh-vurgu", attr: { width: this.W, height: this.H } });
    this.adKatmani = this.gorus.createDiv("eh-grup-adlari");
    this.cetvelSvg = this.gorus.createSvg("svg", { cls: "eh-cetvel" });
    this.isaretKatmani = this.gorus.createDiv("eh-isaretler");
    this.cetvelYazi = this.gorus.createDiv("eh-cetvel-yazi");
    this.durum = this.gorus.createDiv("eh-durum");
    this.bildirim = this.gorus.createDiv("eh-bildirim");
    this.panel = kap.createDiv("eh-panel");

    if (eksik.length) {
      this.gorus.createDiv({ cls: "eh-uyari", text: `Files not found: ${eksik.join(", ")}` });
    }

    // Layer tabs
    for (const ad of this.katmanEl.keys()) {
      const s = this.sekmeler.createEl("button", { cls: "eh-sekme", text: ad });
      s.addEventListener("click", () => this.katmanSec(ad, true));
    }
    const kayitli = this.eklenti.veri.katman[this.kimlik];
    this.katmanSec(this.katmanEl.has(kayitli) ? kayitli : this.katmanEl.keys().next().value, false);
    if (this.katmanEl.size < 2) this.sekmeler.addClass("eh-tek");

    if (this.boya) {
      const bk = this.eklenti.veri.boyama?.[this.kimlik] || {};
      const bkKatman = ESKI_KATMAN[bk.katman] || bk.katman;
      this.boyaKatman = BOYA_KATMANLARI.includes(bkKatman) ? bkKatman : null;
      this.boyaYil = yilSinirla(bk.yil);
      kap.toggleClass("eh-grup-adlari-gizli", bk.adlar === false);
    }

    this.olaylariBagla();
    this.isaretleriYenile();
    this.boyaCiz();

    this.gozlemci = new ResizeObserver(() => {
      const r = this.gorus.getBoundingClientRect();
      if (!r.width || !r.height) return;
      if (!this.sigdirildi) this.sigdir(); else this.ciz();
    });
    this.gozlemci.observe(this.gorus);
    this.registerDomEvent(document, "fullscreenchange", () => setTimeout(() => this.sigdir(), 50));
  }

  katmanSec(ad, kaydet) {
    if (!ad) return;
    this.aktifKatman = ad;
    for (const [k, img] of this.katmanEl) img.toggleClass("is-active", k === ad);
    for (const s of Array.from(this.sekmeler.children)) s.toggleClass("is-active", s.textContent === ad);
    if (kaydet) {
      this.eklenti.veri.katman[this.kimlik] = ad;
      this.eklenti.kaydet();
    }
  }

  // ---------- View ----------

  ekrandanResme(e) {
    const r = this.gorus.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.tx) / this.k, y: (e.clientY - r.top - this.ty) / this.k };
  }

  icindeMi(p) { return p.x >= 0 && p.y >= 0 && p.x < this.W && p.y < this.H; }

  sigdir() {
    const r = this.gorus.getBoundingClientRect();
    if (!r.width || !r.height || !this.W) return;
    this.sigK = Math.min(r.width / this.W, r.height / this.H);
    this.k = this.sigK;
    this.tx = (r.width - this.W * this.k) / 2;
    this.ty = (r.height - this.H * this.k) / 2;
    this.sigdirildi = true;
    this.ciz();
  }

  yakinlas(sx, sy, carpan) {
    const minK = this.sigK * 0.5, maxK = Math.max(6, this.sigK * 16);
    const yeni = Math.min(maxK, Math.max(minK, this.k * carpan));
    this.tx = sx - (sx - this.tx) * (yeni / this.k);
    this.ty = sy - (sy - this.ty) * (yeni / this.k);
    this.k = yeni;
    this.ciz();
  }

  odakla(y, x, enAz = 3) {
    const r = this.gorus.getBoundingClientRect();
    this.k = Math.max(this.k, this.sigK * enAz);
    this.tx = r.width / 2 - x * this.k;
    this.ty = r.height / 2 - y * this.k;
    this.ciz();
  }

  ciz() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.sahne.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.k})`;
      this.containerEl.toggleClass("eh-yakin", this.k >= this.sigK * 2.5);
      for (const m of this.isaretler) {
        m.el.style.transform = `translate(${this.tx + m.x * this.k}px, ${this.ty + m.y * this.k}px)`;
      }
      for (const a of this.grupAdlari) {
        a.el.style.fontSize = `${Math.max(10, Math.min(42, Math.sqrt(a.n) * this.k * 0.16))}px`;
        a.el.style.transform = `translate(${this.tx + a.x * this.k}px, ${this.ty + a.y * this.k}px) translate(-50%, -50%)`;
      }
      this.cetvelCiz();
    });
  }

  bildir(metin) {
    this.bildirim.setText(metin || "");
    this.bildirim.toggleClass("is-active", !!metin);
  }

  // ---------- Events ----------

  olaylariBagla() {
    const g = this.gorus;
    g.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = g.getBoundingClientRect();
      this.yakinlas(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });

    g.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      g.focus({ preventScroll: true });
      g.setPointerCapture(e.pointerId);
      if (this.boyamaModu() && !this.bosluk) {
        if (e.altKey) this.damlalik(e); else this.fircaBasla(e);
        return;
      }
      this.surukle = { x0: e.clientX, y0: e.clientY, tx0: this.tx, ty0: this.ty, oynadi: false };
    });
    g.addEventListener("pointermove", (e) => {
      const p = this.ekrandanResme(e);
      this.imlec = p;
      this.durumYaz(p);
      if (this.firca) { this.fircaUygula(e); return; }
      const s = this.surukle;
      if (s) {
        const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
        if (!s.oynadi && Math.hypot(dx, dy) > 4) { s.oynadi = true; g.addClass("eh-kayiyor"); }
        if (s.oynadi) { this.tx = s.tx0 + dx; this.ty = s.ty0 + dy; }
      }
      this.ciz();
    });
    g.addEventListener("pointercancel", () => { if (this.firca) this.fircaBitir(); });
    g.addEventListener("pointerup", (e) => {
      if (this.firca) { this.fircaBitir(); return; }
      const s = this.surukle;
      this.surukle = null;
      g.removeClass("eh-kayiyor");
      if (s && !s.oynadi) this.tikla(e);
    });
    g.addEventListener("pointerleave", () => { this.imlec = null; this.durumYaz(null); this.ciz(); });
    g.addEventListener("dblclick", (e) => {
      if (this.cetvel) return;
      const r = g.getBoundingClientRect();
      this.yakinlas(e.clientX - r.left, e.clientY - r.top, e.shiftKey ? 0.5 : 2);
    });
    g.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); this.haritaMenusu(e); });

    this.containerEl.addEventListener("keydown", (e) => {
      if (e.target === this.ara || e.target instanceof HTMLInputElement) return;
      if (e.key === " " && this.boyamaModu()) {
        e.preventDefault();
        this.bosluk = true;
        g.addClass("eh-bosluk");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && kucuk(e.key) === "z" && this.boyaKatman) {
        e.preventDefault();
        e.stopPropagation();
        this.geriAlYap();
        return;
      }
      if (e.key === "Escape") {
        if (this.yerlestirilecek) { this.yerlestirilecek = null; this.bildir(); g.removeClass("eh-nisan"); }
        else if (this.cetvel) this.cetvelAcKapa();
        else this.panelKapat();
      } else if (e.key === "Backspace" && this.cetvel?.length) {
        this.cetvel.pop();
        this.ciz();
      }
    });
    this.containerEl.addEventListener("keyup", (e) => {
      if (e.key === " ") { this.bosluk = false; g.removeClass("eh-bosluk"); }
    });

    this.ara.addEventListener("input", () => this.aramaYap());
    this.ara.addEventListener("focus", () => this.aramaYap());
    this.ara.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.sonuclar.querySelector(".eh-sonuc")?.click();
      if (e.key === "Escape") { this.ara.value = ""; this.sonuclar.empty(); this.ara.blur(); }
    });
    this.ara.addEventListener("blur", () => setTimeout(() => this.sonuclar.empty(), 200));
  }

  async tikla(e) {
    const p = this.ekrandanResme(e);
    if (!this.icindeMi(p)) return;
    if (this.yerlestirilecek) {
      const f = this.yerlestirilecek;
      this.yerlestirilecek = null;
      this.bildir();
      this.gorus.removeClass("eh-nisan");
      await this.konumYaz(f, p);
      return;
    }
    if (this.cetvel) {
      this.cetvel.push(p);
      this.ciz();
      return;
    }
    this.ilSec(p);
  }

  durumYaz(p) {
    if (!p || !this.icindeMi(p)) { this.durum.setText(""); return; }
    let metin = `y ${Math.round(p.y)} · x ${Math.round(p.x)}`;
    const il = this.ilBul(p);
    if (il) metin += il.kayit ? ` · province ${il.kayit.no}${il.kayit.alanlar["Region Name"] ? ` (${il.kayit.alanlar["Region Name"]})` : ""}` : " · province (not in the CSV)";
    if (il?.kayit && this.boya && this.boyaKatman) {
      const gr = this.grupAl(this.boyaKatman, il.kayit.no);
      if (gr) metin += ` · ${gr.name}`;
    }
    this.durum.setText(metin);
  }

  haritaMenusu(e) {
    const p = this.ekrandanResme(e);
    if (!this.icindeMi(p)) return;
    const y = Math.round(p.y), x = Math.round(p.x);
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Place note here…").setIcon("map-pin").onClick(() => {
      new NotSecici(this.app, this.notlar(), this.ayar.alan, (f) => this.konumYaz(f, p)).open();
    }));
    menu.addItem((i) => i.setTitle(`Copy coordinates [${y}, ${x}]`).setIcon("copy").onClick(() => {
      navigator.clipboard.writeText(`[${y}, ${x}]`);
      new Notice(`Copied: [${y}, ${x}]`);
    }));
    const il = this.ilBul(p);
    if (il) menu.addItem((i) => i.setTitle("Province details").setIcon("info").onClick(() => this.ilSec(p)));
    if (this.cetvel) menu.addItem((i) => i.setTitle("Finish measuring").setIcon("x").onClick(() => this.cetvelAcKapa()));
    menu.showAtMouseEvent(e);
  }

  // ---------- Notes and markers ----------

  notlar() {
    const on = this.ayar.klasor ? `${this.ayar.klasor}/` : "";
    return this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(on));
  }

  fm(f) { return this.app.metadataCache.getFileCache(f)?.frontmatter || {}; }

  isaretleriYenile() {
    if (!this.isaretKatmani) return;
    this.isaretKatmani.empty();
    this.isaretler = [];
    for (const f of this.notlar()) {
      const fm = this.fm(f);
      const p = konumOku(fm[this.ayar.alan]);
      if (!p) continue;
      // Continent is a property, not a folder: a continental map shows only its own continent's notes.
      if (this.ayar.kita && this.ayar.alan !== "world-location") {
        const kitalar = listele(fmAl(fm, "continent", "kıta")).map((k) => k.replace(/^\[\[|\]\]$/g, "").split("|")[0]);
        if (!kitalar.includes(this.ayar.kita)) continue;
      }
      const tur = turAl(fm);
      const m = { dosya: f, fm, y: p.y, x: p.x, tur, kulturler: listele(fmAl(fm, "culture", "kültür")) };
      m.el = this.isaretKatmani.createDiv({ cls: "eh-isaret", attr: { "data-tur": tur || "none" } });
      const ikon = m.el.createDiv("eh-isaret-ikon");
      setIcon(ikon, TUR_IKON[tur] || VARSAYILAN_IKON);
      m.el.createDiv({ cls: "eh-isaret-ad", text: f.basename });
      this.isaretOlaylari(m);
      this.isaretler.push(m);
    }
    this.suzgecUygula();
    if (this.suzAcik) this.suzPaneliAc(true);
    this.ciz();
  }

  isaretOlaylari(m) {
    const el = m.el;
    el.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      const p = this.ekrandanResme(e);
      this.isaretSurukle = { m, x0: e.clientX, y0: e.clientY, dx: m.x - p.x, dy: m.y - p.y, oynadi: false };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      const s = this.isaretSurukle;
      if (!s || s.m !== m) return;
      e.stopPropagation();
      if (!s.oynadi && Math.hypot(e.clientX - s.x0, e.clientY - s.y0) > 4) { s.oynadi = true; el.addClass("eh-tasiniyor"); }
      if (s.oynadi) {
        const p = this.ekrandanResme(e);
        m.x = Math.min(this.W - 1, Math.max(0, p.x + s.dx));
        m.y = Math.min(this.H - 1, Math.max(0, p.y + s.dy));
        this.ciz();
      }
    });
    el.addEventListener("pointerup", async (e) => {
      const s = this.isaretSurukle;
      this.isaretSurukle = null;
      if (!s || s.m !== m) return;
      e.stopPropagation();
      el.removeClass("eh-tasiniyor");
      if (s.oynadi) await this.konumYaz(m.dosya, { y: m.y, x: m.x });
      else if (this.cetvel) { this.cetvel.push({ y: m.y, x: m.x }); this.ciz(); }
      else this.app.workspace.openLinkText(m.dosya.path, this.ctx.sourcePath, Keymap.isModEvent(e));
    });
    el.addEventListener("dblclick", (e) => e.stopPropagation());
    el.addEventListener("mouseenter", (e) => {
      this.app.workspace.trigger("hover-link", {
        event: e, source: "elma-harita", hoverParent: this, targetEl: el,
        linktext: m.dosya.path, sourcePath: this.ctx.sourcePath,
      });
    });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const menu = new Menu();
      menu.addItem((i) => i.setTitle("Open note").setIcon("file-text").onClick(() =>
        this.app.workspace.openLinkText(m.dosya.path, this.ctx.sourcePath, false)));
      menu.addItem((i) => i.setTitle("Open in new tab").setIcon("file-plus").onClick(() =>
        this.app.workspace.openLinkText(m.dosya.path, this.ctx.sourcePath, "tab")));
      menu.addItem((i) => i.setTitle(`Copy coordinates [${Math.round(m.y)}, ${Math.round(m.x)}]`).setIcon("copy").onClick(() =>
        navigator.clipboard.writeText(`[${Math.round(m.y)}, ${Math.round(m.x)}]`)));
      menu.addSeparator();
      menu.addItem((i) => i.setTitle("Remove location").setIcon("trash").onClick(() =>
        this.app.fileManager.processFrontMatter(m.dosya, (fm) => { fm[this.ayar.alan] = null; })));
      menu.showAtMouseEvent(e);
    });
  }

  async konumYaz(f, p) {
    const y = Math.round(p.y), x = Math.round(p.x);
    await this.app.fileManager.processFrontMatter(f, (fm) => {
      fm[this.ayar.alan] = [y, x];
      // A note placed on a continental map belongs to that continent; fill an empty `continent`.
      if (this.ayar.kita && this.ayar.alan !== "world-location" && !fm.continent) fm.continent = `[[${this.ayar.kita}]]`;
    });
    new Notice(`${f.basename}: ${this.ayar.alan} = [${y}, ${x}]`);
  }

  isaretiVurgula(f) {
    const m = this.isaretler.find((i) => i.dosya.path === f.path);
    if (!m) return;
    this.odakla(m.y, m.x);
    m.el.removeClass("eh-nabiz");
    void m.el.offsetWidth;
    m.el.addClass("eh-nabiz");
  }

  // ---------- Search and filter ----------

  aramaYap() {
    const q = kucuk(this.ara.value.trim());
    this.sonuclar.empty();
    if (!q) return;
    const bulunan = [];
    for (const f of this.notlar()) {
      const adlar = [f.basename, ...listele(this.fm(f).aliases)];
      if (adlar.some((a) => kucuk(a).includes(q))) bulunan.push(f);
    }
    const konumlu = new Set(this.isaretler.map((m) => m.dosya.path));
    bulunan.sort((a, b) => konumlu.has(b.path) - konumlu.has(a.path) || a.basename.localeCompare(b.basename, "en"));
    for (const f of bulunan.slice(0, 25)) {
      const var_ = konumlu.has(f.path);
      const s = this.sonuclar.createDiv({ cls: "eh-sonuc" });
      setIcon(s.createSpan("eh-sonuc-ikon"), TUR_IKON[turAl(this.fm(f))] || VARSAYILAN_IKON);
      s.createSpan({ text: f.basename });
      if (!var_) s.createSpan({ cls: "eh-rozet", text: "no location: click to place" });
      s.addEventListener("mousedown", (e) => e.preventDefault());
      s.addEventListener("click", () => {
        this.sonuclar.empty();
        if (var_) this.isaretiVurgula(f);
        else {
          this.yerlestirilecek = f;
          this.gorus.addClass("eh-nisan");
          this.bildir(`Click on the map to place ${f.basename} (Esc: cancel)`);
          this.gorus.focus({ preventScroll: true });
        }
      });
    }
    if (this.il) {
      const n = parseInt(q.replace(/^(province|il)\s*/, ""), 10);
      const iller = this.il.iller.filter((il) =>
        (Number.isFinite(n) && /^((province|il)\s*)?\d+$/.test(q) && il.no === n) ||
        kucuk(il.alanlar["Region Name"]).includes(q)).slice(0, 10);
      for (const il of iller) {
        const s = this.sonuclar.createDiv({ cls: "eh-sonuc" });
        const kare = s.createSpan("eh-renk-kare");
        kare.style.background = `rgb(${il.renk.join(",")})`;
        s.createSpan({ text: il.alanlar["Region Name"] || `Province ${il.no}` });
        s.createSpan({ cls: "eh-rozet", text: `province-no ${il.no}` });
        s.addEventListener("mousedown", (e) => e.preventDefault());
        s.addEventListener("click", () => {
          this.sonuclar.empty();
          const key = (il.renk[0] << 16) | (il.renk[1] << 8) | il.renk[2];
          const mz = this.ilMerkezi(key);
          if (!mz) { new Notice(`Province ${il.no} was not found on the map.`); return; }
          this.odakla(mz.y, mz.x, 2);
          this.ilSec(mz);
        });
      }
    }
    if (!this.sonuclar.childElementCount) this.sonuclar.createDiv({ cls: "eh-sonuc-yok", text: "No results" });
  }

  suzgecUygula() {
    for (const m of this.isaretler) {
      const gizli = this.gizliTur.has(m.tur || "none") ||
        (m.kulturler.length ? m.kulturler.every((k) => this.gizliKultur.has(k)) : this.gizliKultur.has("none"));
      m.el.toggleClass("eh-gizli", gizli);
    }
    this.dugmeler.suz.toggleClass("is-active", this.gizliTur.size + this.gizliKultur.size > 0);
  }

  suzPaneliAc(yenile = false) {
    if (this.suzAcik && !yenile) { this.panelKapat(); return; }
    this.panelHazirla("Filter");
    this.suzAcik = true;
    const say = (fn) => {
      const s = new Map();
      for (const m of this.isaretler) for (const v of fn(m)) s.set(v, (s.get(v) || 0) + 1);
      return [...s].sort((a, b) => a[0].localeCompare(b[0], "en"));
    };
    const grup = (baslik, degerler, kume) => {
      if (!degerler.length) return;
      this.panelGovde.createEl("h5", { text: baslik });
      for (const [v, n] of degerler) {
        const satir = this.panelGovde.createEl("label", { cls: "eh-secim" });
        const kutu = satir.createEl("input", { type: "checkbox" });
        kutu.checked = !kume.has(v);
        kutu.addEventListener("change", () => { kutu.checked ? kume.delete(v) : kume.add(v); this.suzgecUygula(); });
        satir.createSpan({ text: v === "none" ? "(not specified)" : buyukBas(v) });
        satir.createSpan({ cls: "eh-sayi", text: String(n) });
      }
    };
    grup("Type", say((m) => [m.tur || "none"]), this.gizliTur);
    grup("Culture", say((m) => (m.kulturler.length ? m.kulturler : ["none"])), this.gizliKultur);
    if (!this.isaretler.length) {
      this.panelGovde.createDiv({ cls: "eh-soluk", text: `There are no markers on the map yet. Right-click a spot and choose "Place note here…" to add a note.` });
    } else {
      const b = this.panelGovde.createEl("button", { text: "Show all" });
      b.addEventListener("click", () => { this.gizliTur.clear(); this.gizliKultur.clear(); this.suzgecUygula(); this.suzPaneliAc(true); });
    }
  }

  panelHazirla(baslik) {
    this.suzAcik = false;
    this.boyaAcik = false;
    this.gorus.removeClass("eh-boyama");
    this.dugmeler.boya?.removeClass("is-active");
    this.panel.empty();
    this.panel.addClass("is-active");
    const ust = this.panel.createDiv("eh-panel-ust");
    this.panelBaslik = ust.createDiv({ cls: "eh-panel-baslik", text: baslik });
    const kapat = ust.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Close" } });
    setIcon(kapat, "x");
    kapat.addEventListener("click", () => this.panelKapat());
    this.panelGovde = this.panel.createDiv("eh-panel-govde");
  }

  panelKapat() {
    this.panel.removeClass("is-active");
    this.panel.empty();
    this.suzAcik = false;
    this.boyaAcik = false;
    this.gorus.removeClass("eh-boyama");
    this.dugmeler.boya?.removeClass("is-active");
    this.secilenIl = null;
    this.vurgula(null);
  }

  // ---------- Provinces ----------

  anahtar(x, y) {
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return -1;
    const d = this.il.veri.data, i = (y * this.W + x) * 4;
    return d[i + 3] === 0 ? 0 : (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
  }

  ilBul(p) {
    if (!this.il || !this.icindeMi(p)) return null;
    const key = this.anahtar(Math.floor(p.x), Math.floor(p.y));
    if (key <= 0) return null;
    return { key, renk: [(key >> 16) & 255, (key >> 8) & 255, key & 255], kayit: this.il.renkten.get(key) || null };
  }

  ilIstatistik(key) {
    let s = this.il.istat.get(key);
    if (s) return s;
    s = { n: 0, sx: 0, sy: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
    const d = this.il.veri.data, W = this.W;
    for (let i = 0, n = W * this.H; i < n; i++) {
      const j = i * 4;
      if (d[j + 3] === 0 || ((d[j] << 16) | (d[j + 1] << 8) | d[j + 2]) !== key) continue;
      const x = i % W, y = (i - x) / W;
      s.n++; s.sx += x; s.sy += y;
      if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x;
      if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
    }
    this.il.istat.set(key, s);
    return s;
  }

  // The province's centroid; for a concave province, the province pixel closest to it.
  ilMerkezi(key) {
    const s = this.ilIstatistik(key);
    if (!s.n) return null;
    const cx = Math.round(s.sx / s.n), cy = Math.round(s.sy / s.n);
    if (this.anahtar(cx, cy) === key) return { x: cx, y: cy };
    let en = null, enD = Infinity;
    for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) {
      if (this.anahtar(x, y) !== key) continue;
      const dd = (x - cx) ** 2 + (y - cy) ** 2;
      if (dd < enD) { enD = dd; en = { x, y }; }
    }
    return en;
  }

  vurgula(key) {
    const c = this.vurguTuval.getContext("2d");
    c.clearRect(0, 0, this.W, this.H);
    if (key == null || !this.il) return;
    const s = this.ilIstatistik(key);
    if (!s.n) return;
    const w = s.x1 - s.x0 + 1, h = s.y1 - s.y0 + 1;
    const out = c.createImageData(w, h);
    const o = out.data;
    for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) {
      if (this.anahtar(x, y) !== key) continue;
      const kenar = this.anahtar(x - 1, y) !== key || this.anahtar(x + 1, y) !== key ||
        this.anahtar(x, y - 1) !== key || this.anahtar(x, y + 1) !== key;
      const j = ((y - s.y0) * w + (x - s.x0)) * 4;
      if (kenar) { o[j] = 255; o[j + 1] = 200; o[j + 2] = 40; o[j + 3] = 255; }
      else { o[j] = 255; o[j + 1] = 255; o[j + 2] = 255; o[j + 3] = 90; }
    }
    c.putImageData(out, s.x0, s.y0);
  }

  ilNotlari(no, renk) {
    const renkS = renk.join(",");
    return this.notlar().filter((f) => {
      const fm = this.fm(f);
      const nolar = listele(fmAl(fm, "province-no", "il-no")).map((v) => parseInt(v, 10));
      let renkler = fmAl(fm, "province-colour", "il-rengi");
      renkler = Array.isArray(renkler) && renkler.length === 3 && renkler.every((v) => typeof v === "number")
        ? [renkler.join(",")] : listele(renkler).map((v) => v.replace(/\s/g, ""));
      return (no != null && nolar.includes(no)) || renkler.includes(renkS);
    });
  }

  ilSec(p) {
    const il = this.ilBul(p);
    if (!il) { this.panelKapat(); return; }
    this.secilenIl = il.key;
    this.vurgula(il.key);
    const k = il.kayit;
    const ad = k?.alanlar["Region Name"];
    this.panelHazirla(ad || (k ? `Province ${k.no}` : "Unknown province"));
    const g = this.panelGovde;
    const ust = g.createDiv("eh-il-ust");
    const kare = ust.createSpan("eh-renk-kare");
    kare.style.background = `rgb(${il.renk.join(",")})`;
    ust.createSpan({ text: `province-no ${k ? k.no : "–"} · province-colour ${il.renk.join(",")}` });
    if (!k) g.createDiv({ cls: "eh-soluk", text: "This colour is not in the province CSV." });
    if (k) {
      const tablo = g.createEl("table", { cls: "eh-tablo" });
      for (const [alan, deger] of Object.entries(k.alanlar)) {
        const tr = tablo.createEl("tr");
        tr.createEl("th", { text: CSV_ETIKET[alan] || alan });
        tr.createEl("td", { text: deger });
      }
    }
    if (k && this.boya) {
      const satirlar = BOYA_KATMANLARI.map((kat) => [kat, this.grupAl(kat, k.no)]).filter(([, gr]) => gr);
      if (satirlar.length) {
        g.createEl("h5", { text: `In ${this.boyaYil}` });
        const tablo = g.createEl("table", { cls: "eh-tablo" });
        for (const [kat, gr] of satirlar) {
          const tr = tablo.createEl("tr");
          tr.createEl("th", { text: BOYA_TEKIL[kat] });
          const td = tr.createEl("td");
          td.createSpan("eh-renk-kare").style.background = gr.colour;
          td.appendText(" ");
          const f = this.grupNotu(gr);
          if (f) this.baglantiYap(td, f, gr.name); else td.appendText(gr.name);
        }
      }
    }
    const notlar = this.ilNotlari(k?.no, il.renk);
    g.createEl("h5", { text: "Notes" });
    if (notlar.length) {
      const ul = g.createEl("ul");
      for (const f of notlar) this.baglantiYap(ul.createEl("li"), f, f.basename);
    } else {
      g.createDiv({ cls: "eh-soluk", text: "No note is linked to this province." });
      const b = g.createEl("button", { cls: "mod-cta", text: "Create province note" });
      b.addEventListener("click", () => new AdSor(this.app, "New province note", ad || "", (yeniAd) => this.ilNotuAc(yeniAd, il)).open());
    }
  }

  baglantiYap(ust, f, metin) {
    const a = ust.createEl("a", { cls: "internal-link", text: metin, attr: { href: f.path, "data-href": f.path } });
    a.addEventListener("click", (e) => { e.preventDefault(); this.app.workspace.openLinkText(f.path, this.ctx.sourcePath, Keymap.isModEvent(e)); });
    a.addEventListener("mouseenter", (e) => this.app.workspace.trigger("hover-link", {
      event: e, source: "elma-harita", hoverParent: this, targetEl: a, linktext: f.path, sourcePath: this.ctx.sourcePath,
    }));
    return a;
  }

  async ilNotuAc(ad, il) {
    const klasor = normalizePath(`${this.ayar.klasor}/Regions`);
    const yol = normalizePath(`${klasor}/${ad}.md`);
    let f = this.app.vault.getAbstractFileByPath(yol);
    if (f) { new Notice(`${ad} already exists.`); }
    else {
      if (!this.app.vault.getAbstractFileByPath(klasor)) await this.app.vault.createFolder(klasor);
      f = await this.app.vault.create(yol, await this.eklenti.sablonMetni("Region", ad));
      const mz = this.ilMerkezi(il.key);
      await this.app.fileManager.processFrontMatter(f, (fm) => {
        fm.type = fm.type || "region";
        if (this.ayar.kita) fm.continent = `[[${this.ayar.kita}]]`;
        fm.created = moment().format("YYYY-MM-DD");
        if (il.kayit) fm["province-no"] = il.kayit.no;
        fm["province-colour"] = il.renk.join(",");
        if (mz) fm[this.ayar.alan] = [mz.y, mz.x];
      });
    }
    await this.app.workspace.getLeaf("tab").openFile(f);
  }

  // ---------- Colouring: data ----------

  // From the province image: province-no per pixel, province areas, centres and neighbours; then the colouring file.
  async boyaHazirla() {
    const W = this.W, H = this.H, d = this.il.veri.data;
    const nIl = this.il.iller.length;
    const idx = new Uint16Array(W * H);
    const ilN = new Float64Array(nIl + 1), ilSx = new Float64Array(nIl + 1), ilSy = new Float64Array(nIl + 1);
    const komsu = Array.from({ length: nIl + 1 }, () => new Set());
    let oncekiKey = -1, oncekiNo = 0;
    for (let i = 0, n = W * H; i < n; i++) {
      const j = i * 4;
      if (d[j + 3] === 0) continue;
      const key = (d[j] << 16) | (d[j + 1] << 8) | d[j + 2];
      if (key !== oncekiKey) { oncekiKey = key; oncekiNo = this.il.renkten.get(key)?.no || 0; }
      const no = oncekiNo;
      if (!no) continue;
      idx[i] = no;
      const x = i % W, y = (i - x) / W;
      ilN[no]++; ilSx[no] += x; ilSy[no] += y;
      if (x > 0) { const s = idx[i - 1]; if (s && s !== no) { komsu[no].add(s); komsu[s].add(no); } }
      if (y > 0) { const s = idx[i - W]; if (s && s !== no) { komsu[no].add(s); komsu[s].add(no); } }
    }
    let veri = bosBoyama(), bozuk = false;
    const f = this.dosyaBul(this.ayar.boyama);
    if (f) {
      try {
        veri = Object.assign(bosBoyama(), boyamaGoc(JSON.parse(await this.app.vault.read(f))));
      } catch (e) {
        console.error("Elma Map: could not read the colouring file", e);
        new Notice(`Elma Map: ${f.path} could not be read; the colouring will not be saved.`);
        veri = bosBoyama();
        bozuk = true;
      }
    }
    veri.layers = veri.layers || {};
    for (const k of BOYA_KATMANLARI) {
      veri.layers[k] = Object.assign({ groups: {}, periods: {} }, veri.layers[k]);
    }
    this.boya = { veri, idx, ilN, ilSx, ilSy, komsu, bozuk };
  }

  boyaKaydet() {
    clearTimeout(this.kayitZaman);
    this.kayitZaman = setTimeout(() => { this.kayitZaman = null; this.boyaYaz(); }, 500);
  }

  async boyaYaz() {
    if (!this.boya || this.boya.bozuk) return;
    const yol = normalizePath(this.ayar.boyama);
    const metin = JSON.stringify(this.boya.veri, null, 2) + "\n";
    try {
      const f = this.app.vault.getAbstractFileByPath(yol);
      if (f instanceof TFile) await this.app.vault.modify(f, metin);
      else await this.app.vault.create(yol, metin);
    } catch (e) {
      console.error("Elma Map: could not save the colouring", e);
      new Notice(`Elma Map: the colouring could not be saved (${e.message || e}).`);
    }
  }

  boyaDurumKaydet() {
    this.eklenti.veri.boyama = this.eklenti.veri.boyama || {};
    this.eklenti.veri.boyama[this.kimlik] = {
      katman: this.boyaKatman, yil: this.boyaYil, adlar: !this.containerEl.hasClass("eh-grup-adlari-gizli"),
    };
    this.eklenti.kaydet();
  }

  katmanVerisi(kat = this.boyaKatman) { return this.boya.veri.layers[kat]; }

  // The period in force in year Y: the largest period key less than or equal to Y.
  donemAnahtari(kat = this.boyaKatman, yil = this.boyaYil) {
    let en = null;
    for (const k of Object.keys(this.katmanVerisi(kat).periods)) {
      const n = Number(k);
      if (n <= yil && (en == null || n > en)) en = n;
    }
    return en == null ? null : String(en);
  }

  boyaAtama(kat = this.boyaKatman, yil = this.boyaYil) {
    const k = this.donemAnahtari(kat, yil);
    return k ? this.katmanVerisi(kat).periods[k] : {};
  }

  grupAl(kat, no) {
    const gid = this.boyaAtama(kat)[no];
    return gid ? this.katmanVerisi(kat).groups[gid] || null : null;
  }

  grupNotu(gr) {
    if (!gr?.note) return null;
    const f = this.app.metadataCache.getFirstLinkpathDest(gr.note, this.ctx.sourcePath);
    return f instanceof TFile ? f : null;
  }

  // ---------- Colouring: drawing ----------

  boyaCiz() {
    if (!this.boyaTuval) return;
    const c = this.boyaTuval.getContext("2d");
    c.clearRect(0, 0, this.W, this.H);
    this.grupAdlariniKur();
    if (!this.boya || !this.boyaKatman) return;
    const katman = this.katmanVerisi();
    const nIl = this.il.iller.length;
    const ilGrup = new Int32Array(nIl + 1).fill(-1);
    const renkler = [], sira = new Map();
    for (const [no, gid] of Object.entries(this.boyaAtama())) {
      const gr = katman.groups[gid];
      const n = Number(no);
      if (!gr || !(n >= 1 && n <= nIl)) continue;
      if (!sira.has(gid)) { sira.set(gid, renkler.length); renkler.push(hexRgb(gr.colour)); }
      ilGrup[n] = sira.get(gid);
    }
    if (!renkler.length) return;
    const { idx } = this.boya, W = this.W, H = this.H;
    const out = c.createImageData(W, H), o = out.data;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, gi = ilGrup[idx[i]];
      if (gi < 0) continue;
      const kenar = x === 0 || y === 0 || x === W - 1 || y === H - 1 ||
        ilGrup[idx[i - 1]] !== gi || ilGrup[idx[i + 1]] !== gi || ilGrup[idx[i - W]] !== gi || ilGrup[idx[i + W]] !== gi;
      const r = renkler[gi], j = i * 4;
      if (kenar) { o[j] = r[0] * 0.45; o[j + 1] = r[1] * 0.45; o[j + 2] = r[2] * 0.45; o[j + 3] = 255; }
      else { o[j] = r[0]; o[j + 1] = r[1]; o[j + 2] = r[2]; o[j + 3] = 150; }
    }
    c.putImageData(out, 0, 0);
  }

  // Each group's name is written at the centre of its largest contiguous cluster of provinces.
  grupAdlariniKur() {
    if (!this.adKatmani) return;
    this.adKatmani.empty();
    this.grupAdlari = [];
    if (!this.boya || !this.boyaKatman) return;
    const katman = this.katmanVerisi(), atama = this.boyaAtama();
    const { ilN, ilSx, ilSy, komsu } = this.boya;
    const gezildi = new Set(), enIyi = new Map();
    for (const [noS, gid] of Object.entries(atama)) {
      const no = Number(noS);
      if (gezildi.has(no) || !katman.groups[gid] || !ilN[no]) continue;
      const kume = [], yigin = [no];
      let n = 0, sx = 0, sy = 0;
      gezildi.add(no);
      while (yigin.length) {
        const u = yigin.pop();
        kume.push(u); n += ilN[u]; sx += ilSx[u]; sy += ilSy[u];
        for (const v of komsu[u]) if (!gezildi.has(v) && atama[v] === gid) { gezildi.add(v); yigin.push(v); }
      }
      const onceki = enIyi.get(gid);
      if (!onceki || n > onceki.n) enIyi.set(gid, { n, sx, sy, kume });
    }
    for (const [gid, k] of enIyi) {
      const cx = k.sx / k.n, cy = k.sy / k.n;
      let x = cx, y = cy;
      if (!k.kume.includes(this.boya.idx[Math.round(cy) * this.W + Math.round(cx)])) {
        let enD = Infinity;
        for (const u of k.kume) {
          const ux = ilSx[u] / ilN[u], uy = ilSy[u] / ilN[u], dd = (ux - cx) ** 2 + (uy - cy) ** 2;
          if (dd < enD) { enD = dd; x = ux; y = uy; }
        }
      }
      const el = this.adKatmani.createDiv({ cls: "eh-grup-ad", text: katman.groups[gid].name });
      this.grupAdlari.push({ el, x, y, n: k.n });
    }
    this.ciz();
  }

  grupVurgula(gid) {
    if (gid == null || !this.boya) { this.vurgula(this.secilenIl); return; }
    const c = this.vurguTuval.getContext("2d");
    c.clearRect(0, 0, this.W, this.H);
    const secili = new Uint8Array(this.il.iller.length + 1);
    let var_ = false;
    for (const [no, g] of Object.entries(this.boyaAtama())) if (g === gid && secili[Number(no)] !== undefined) { secili[Number(no)] = 1; var_ = true; }
    if (!var_) return;
    const { idx } = this.boya, W = this.W, H = this.H;
    const out = c.createImageData(W, H), o = out.data;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!secili[idx[i]]) continue;
      const kenar = x === 0 || y === 0 || x === W - 1 || y === H - 1 ||
        !secili[idx[i - 1]] || !secili[idx[i + 1]] || !secili[idx[i - W]] || !secili[idx[i + W]];
      const j = i * 4;
      if (kenar) { o[j] = 255; o[j + 1] = 200; o[j + 2] = 40; o[j + 3] = 255; }
      else { o[j] = 255; o[j + 1] = 255; o[j + 2] = 255; o[j + 3] = 70; }
    }
    c.putImageData(out, 0, 0);
  }

  // ---------- Colouring: brush ----------

  boyamaModu() {
    return this.boyaAcik && !!this.boyaKatman && !!this.boya && !this.cetvel && !this.yerlestirilecek;
  }

  damlalik(e) {
    const il = this.ilBul(this.ekrandanResme(e));
    if (!il?.kayit) return;
    const gid = this.boyaAtama()[il.kayit.no];
    this.aktifGrup = gid && this.katmanVerisi().groups[gid] ? gid : "";
    this.boyaPaneliAc(true);
  }

  fircaBasla(e) {
    this.firca = { kat: this.boyaKatman, anahtar: null, yeniDonem: false, degisim: new Map() };
    this.fircaUygula(e);
  }

  fircaUygula(e) {
    const il = this.ilBul(this.ekrandanResme(e));
    if (!il?.kayit) return;
    const hedef = e.shiftKey ? "" : this.aktifGrup;
    if (hedef == null) { this.bildir("First choose a group in the panel or create a new one."); return; }
    const no = String(il.kayit.no);
    const f = this.firca;
    const donemler = this.katmanVerisi(f.kat).periods;
    if (!f.anahtar) {
      f.anahtar = this.donemAnahtari(f.kat);
      if (!f.anahtar) {
        if (!hedef) return;
        f.anahtar = String(this.boyaYil);
        donemler[f.anahtar] = {};
        f.yeniDonem = true;
      }
    }
    const donem = donemler[f.anahtar];
    const eski = donem[no] || "";
    if (eski === hedef) return;
    if (!f.degisim.has(no)) f.degisim.set(no, eski);
    if (hedef) donem[no] = hedef; else delete donem[no];
    this.bildir();
    this.boyaCiz();
  }

  fircaBitir() {
    const f = this.firca;
    this.firca = null;
    if (!f || (!f.degisim.size && !f.yeniDonem)) return;
    this.geriAl.push(() => {
      const donemler = this.katmanVerisi(f.kat).periods;
      if (f.yeniDonem) { delete donemler[f.anahtar]; return; }
      const d = donemler[f.anahtar];
      if (!d) return;
      for (const [no, eski] of f.degisim) { if (eski) d[no] = eski; else delete d[no]; }
    });
    this.boyaSonrasi();
  }

  geriAlYap() {
    const fn = this.geriAl.pop();
    if (!fn) { new Notice("There is no colouring to undo."); return; }
    fn();
    this.boyaSonrasi();
  }

  boyaSonrasi() {
    this.boyaCiz();
    this.boyaKaydet();
    if (this.boyaAcik) this.boyaPaneliAc(true);
  }

  boyaKatmanSec(kat) {
    this.boyaKatman = kat;
    this.aktifGrup = null;
    this.boyaDurumKaydet();
    this.boyaCiz();
  }

  boyaYilSec(yil) {
    this.boyaYil = yilSinirla(yil);
    this.boyaDurumKaydet();
    this.boyaCiz();
    if (this.boyaAcik) this.boyaPaneliAc(true);
  }

  // ---------- Colouring: periods ----------

  donemEkle(yil) {
    const kat = this.boyaKatman, k = String(yil);
    const donemler = this.katmanVerisi(kat).periods;
    if (donemler[k]) { new Notice(`The ${k} period already exists.`); this.boyaYilSec(yil); return; }
    donemler[k] = Object.assign({}, this.boyaAtama(kat, yil));
    this.geriAl.push(() => { delete this.katmanVerisi(kat).periods[k]; });
    this.boyaYil = yil;
    this.boyaDurumKaydet();
    this.boyaSonrasi();
  }

  donemSil(yil) {
    const kat = this.boyaKatman, k = String(yil);
    const donemler = this.katmanVerisi(kat).periods;
    const eski = donemler[k];
    delete donemler[k];
    this.geriAl.push(() => { this.katmanVerisi(kat).periods[k] = eski; });
    new Notice(`The ${k} period was deleted (Ctrl+Z to undo).`);
    this.boyaSonrasi();
  }

  donemTasi(eskiYil, yeniYil) {
    const kat = this.boyaKatman, e = String(eskiYil), y = String(yeniYil);
    if (e === y) return;
    const donemler = this.katmanVerisi(kat).periods;
    if (donemler[y]) { new Notice(`The ${y} period already exists.`); return; }
    donemler[y] = donemler[e];
    delete donemler[e];
    this.geriAl.push(() => {
      const d = this.katmanVerisi(kat).periods;
      d[e] = d[y];
      delete d[y];
    });
    this.boyaYil = yeniYil;
    this.boyaDurumKaydet();
    this.boyaSonrasi();
  }

  // ---------- Colouring: groups ----------

  notSecAc(geri) {
    const kat = this.boyaKatman, on = this.ayar.klasor ? `${this.ayar.klasor}/` : "";
    const oncelik = (f) => {
      let p = f.path.startsWith(on) ? 1 : 0;
      if (kat === "States" && turAl(this.fm(f)) === "state") p += 2;
      if (kat === "Denominations" && f.path.startsWith("Canon/Religions/")) p += 3;
      return p;
    };
    new NotAra(this.app, this.app.vault.getMarkdownFiles(), oncelik, geri).open();
  }

  grupEkle() {
    const katman = this.katmanVerisi();
    const kullanilan = new Set(Object.values(katman.groups).map((g) => kucuk(g.colour)));
    const renk = PALET.find((r) => !kullanilan.has(r)) || PALET[Object.keys(katman.groups).length % PALET.length];
    new GrupPenceresi(this.app, `New ${kucuk(BOYA_TEKIL[this.boyaKatman])}`, { colour: renk }, (geri) => this.notSecAc(geri), (gr) => {
      let n = 1;
      while (katman.groups[`g${n}`]) n++;
      const id = `g${n}`;
      katman.groups[id] = { name: gr.name, colour: gr.colour };
      if (gr.note) katman.groups[id].note = gr.note;
      this.geriAl.push(() => { delete katman.groups[id]; if (this.aktifGrup === id) this.aktifGrup = null; });
      this.aktifGrup = id;
      this.boyaSonrasi();
    }).open();
  }

  grupDuzenle(gid) {
    const katman = this.katmanVerisi(), eski = katman.groups[gid];
    if (!eski) return;
    new GrupPenceresi(this.app, `Edit ${eski.name}`, Object.assign({}, eski), (geri) => this.notSecAc(geri), (gr) => {
      const yeni = { name: gr.name, colour: gr.colour };
      if (gr.note) yeni.note = gr.note;
      katman.groups[gid] = yeni;
      this.geriAl.push(() => { katman.groups[gid] = eski; });
      this.boyaSonrasi();
    }).open();
  }

  grupSil(gid) {
    const katman = this.katmanVerisi(), gr = katman.groups[gid];
    if (!gr) return;
    const kaldirilan = [];
    for (const [k, d] of Object.entries(katman.periods)) {
      for (const [no, g] of Object.entries(d)) if (g === gid) { kaldirilan.push([k, no]); delete d[no]; }
    }
    delete katman.groups[gid];
    if (this.aktifGrup === gid) this.aktifGrup = null;
    this.geriAl.push(() => {
      katman.groups[gid] = gr;
      for (const [k, no] of kaldirilan) if (katman.periods[k]) katman.periods[k][no] = gid;
    });
    new Notice(`${gr.name} was deleted (Ctrl+Z to undo).`);
    this.boyaSonrasi();
  }

  // ---------- Colouring: panel ----------

  boyaPaneliAc(yenile = false) {
    if (this.boyaAcik && !yenile) { this.panelKapat(); return; }
    const kaydirma = yenile ? this.panel.scrollTop : 0;
    this.panelHazirla("Colouring");
    this.boyaAcik = true;
    this.dugmeler.boya?.addClass("is-active");
    this.gorus.toggleClass("eh-boyama", !!this.boyaKatman);
    const g = this.panelGovde;
    if (this.boya.bozuk) g.createDiv({ cls: "eh-boya-uyari", text: "The colouring file could not be read; changes will not be saved." });

    const sekmeler = g.createDiv("eh-boya-sekmeler");
    for (const kat of [null, ...BOYA_KATMANLARI]) {
      const b = sekmeler.createEl("button", { cls: "eh-sekme", text: kat || "Off" });
      b.toggleClass("is-active", this.boyaKatman === kat);
      b.addEventListener("click", () => { this.boyaKatmanSec(kat); this.boyaPaneliAc(true); });
    }
    if (!this.boyaKatman) {
      g.createDiv({ cls: "eh-soluk", text: "Choose a layer to view or paint borders." });
      return;
    }
    const katman = this.katmanVerisi();
    const anahtar = this.donemAnahtari();
    const atama = this.boyaAtama();

    // Year and periods
    g.createEl("h5", { text: "Year" });
    const yilSatir = g.createDiv("eh-yil");
    const kaydirici = yilSatir.createEl("input", { type: "range", attr: { min: YIL_ILK, max: YIL_SON, step: 1 } });
    kaydirici.value = String(this.boyaYil);
    const yilYazi = yilSatir.createSpan({ cls: "eh-yil-yazi", text: String(this.boyaYil) });
    kaydirici.addEventListener("input", () => {
      yilYazi.setText(kaydirici.value);
      this.boyaYil = Number(kaydirici.value);
      this.boyaCiz();
    });
    kaydirici.addEventListener("change", () => this.boyaYilSec(Number(kaydirici.value)));
    const donemlerEl = g.createDiv("eh-donemler");
    const donemler = Object.keys(katman.periods).map(Number).sort((a, b) => a - b);
    for (const d of donemler) {
      const c = donemlerEl.createEl("button", { cls: "eh-donem", text: String(d) });
      c.toggleClass("is-active", String(d) === anahtar);
      c.addEventListener("click", () => this.boyaYilSec(d));
      c.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const m = new Menu();
        m.addItem((i) => i.setTitle("Change year…").setIcon("pencil").onClick(() =>
          new YilSor(this.app, `Year of the ${d} period`, d, (y) => this.donemTasi(d, y)).open()));
        m.addItem((i) => i.setTitle("Delete period").setIcon("trash").onClick(() => this.donemSil(d)));
        m.showAtMouseEvent(e);
      });
    }
    const yeniDonem = donemlerEl.createEl("button", { cls: "eh-donem eh-donem-yeni", text: "+ New period" });
    yeniDonem.addEventListener("click", () =>
      new YilSor(this.app, "New period (copies the colouring in force that year)", this.boyaYil, (y) => this.donemEkle(y)).open());
    g.createDiv({
      cls: "eh-soluk",
      text: !anahtar ? `No period in ${this.boyaYil}; the first stroke opens a new period for ${this.boyaYil}.`
        : Number(anahtar) === this.boyaYil ? `Editing the ${anahtar} period.`
        : `The ${anahtar} period is in force in ${this.boyaYil}; painting changes the ${anahtar} period.`,
    });

    // Legend
    g.createEl("h5", { text: `${this.boyaKatman} (${this.boyaYil})` });
    const sayac = new Map();
    for (const gid of Object.values(atama)) sayac.set(gid, (sayac.get(gid) || 0) + 1);
    const gruplar = Object.entries(katman.groups).sort((a, b) => a[1].name.localeCompare(b[1].name, "en"));
    const basliklar = new Map();
    for (const [gid, gr] of gruplar) {
      let baslik = "";
      if (this.boyaKatman === "Denominations") {
        const m = /^Canon\/Religions\/([^/]+)\//.exec(this.grupNotu(gr)?.path || "");
        baslik = m ? m[1] : "Other";
      }
      if (!basliklar.has(baslik)) basliklar.set(baslik, []);
      basliklar.get(baslik).push([gid, gr]);
    }
    const sirali = [...basliklar].sort((a, b) => (a[0] === "Other") - (b[0] === "Other") || a[0].localeCompare(b[0], "en"));
    for (const [baslik, liste] of sirali) {
      if (baslik) g.createDiv({ cls: "eh-lejant-baslik", text: baslik });
      for (const [gid, gr] of liste) this.lejantSatiri(g, gid, gr, sayac.get(gid) || 0);
    }
    const silgi = g.createDiv({ cls: "eh-lejant" });
    silgi.toggleClass("is-active", this.aktifGrup === "");
    setIcon(silgi.createSpan("eh-lejant-ikon"), "eraser");
    silgi.createSpan({ cls: "eh-lejant-ad", text: "Eraser" });
    silgi.addEventListener("click", () => { this.aktifGrup = ""; this.boyaPaneliAc(true); });
    const yeni = g.createEl("button", { cls: "mod-cta", text: `+ New ${kucuk(BOYA_TEKIL[this.boyaKatman])}` });
    yeni.addEventListener("click", () => this.grupEkle());

    // Options
    g.createEl("h5", { text: "Options" });
    const adSatir = g.createEl("label", { cls: "eh-secim" });
    const adKutu = adSatir.createEl("input", { type: "checkbox" });
    adKutu.checked = !this.containerEl.hasClass("eh-grup-adlari-gizli");
    adSatir.createSpan({ text: "Names on the map" });
    adKutu.addEventListener("change", () => {
      this.containerEl.toggleClass("eh-grup-adlari-gizli", !adKutu.checked);
      this.boyaDurumKaydet();
    });
    const disa = g.createEl("button", { text: "Export as PNG…" });
    disa.addEventListener("click", (e) => {
      const m = new Menu();
      m.addItem((i) => i.setTitle("Colouring only").setIcon("paintbrush").onClick(() => this.boyaDisaAktar(false)));
      m.addItem((i) => i.setTitle(this.katmanEl.has("Physical") ? "With the physical map" : "With the visible map")
        .setIcon("map").onClick(() => this.boyaDisaAktar(true)));
      m.showAtMouseEvent(e);
    });
    g.createDiv({
      cls: "eh-soluk eh-boya-ipucu",
      text: "Click or drag: paint · Shift: erase · Alt: pick the province's group · Space + drag: pan · Ctrl+Z: undo · Esc: close",
    });
    this.panel.scrollTop = kaydirma;
  }

  lejantSatiri(ust, gid, gr, sayi) {
    const satir = ust.createDiv({ cls: "eh-lejant" });
    satir.toggleClass("is-active", this.aktifGrup === gid);
    satir.createSpan("eh-renk-kare").style.background = gr.colour;
    satir.createSpan({ cls: "eh-lejant-ad", text: gr.name });
    const f = this.grupNotu(gr);
    if (f) setIcon(satir.createSpan({ cls: "eh-lejant-not", attr: { "aria-label": `[[${f.basename}]] (Ctrl+click: open)` } }), "file-text");
    else if (gr.note) satir.createSpan({ cls: "eh-lejant-not eh-kirik", text: "?", attr: { "aria-label": `[[${gr.note}]] not found` } });
    satir.createSpan({ cls: "eh-sayi", text: sayi ? `${sayi} ${sayi === 1 ? "province" : "provinces"}` : "–" });
    satir.addEventListener("click", (e) => {
      if (f && Keymap.isModEvent(e)) { this.app.workspace.openLinkText(f.path, this.ctx.sourcePath, Keymap.isModEvent(e)); return; }
      this.aktifGrup = gid;
      this.boyaPaneliAc(true);
    });
    satir.addEventListener("mouseenter", () => this.grupVurgula(gid));
    satir.addEventListener("mouseleave", () => this.grupVurgula(null));
    satir.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const m = new Menu();
      m.addItem((i) => i.setTitle("Edit…").setIcon("pencil").onClick(() => this.grupDuzenle(gid)));
      if (f) m.addItem((i) => i.setTitle("Open note").setIcon("file-text").onClick(() =>
        this.app.workspace.openLinkText(f.path, this.ctx.sourcePath, false)));
      m.addSeparator();
      m.addItem((i) => i.setTitle("Delete").setIcon("trash").onClick(() => this.grupSil(gid)));
      m.showAtMouseEvent(e);
    });
  }

  // ---------- Colouring: export ----------

  async boyaDisaAktar(altlikli) {
    if (!this.boya || !this.boyaKatman) return;
    let olcek = 1, altlik = null;
    if (altlikli) {
      altlik = this.katmanEl.get("Physical") || this.katmanEl.get(this.aktifKatman);
      try { await altlik?.decode(); } catch (e) { altlik = null; }
      if (altlik?.naturalWidth) olcek = altlik.naturalWidth / this.W;
    }
    const w = Math.round(this.W * olcek), h = Math.round(this.H * olcek);
    const tuval = createEl("canvas", { attr: { width: w, height: h } });
    const c = tuval.getContext("2d");
    if (altlik) c.drawImage(altlik, 0, 0, w, h);
    c.imageSmoothingEnabled = false;
    c.drawImage(this.boyaTuval, 0, 0, w, h);
    if (!this.containerEl.hasClass("eh-grup-adlari-gizli")) {
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.lineJoin = "round";
      for (const a of this.grupAdlari) {
        const boy = Math.max(9, Math.min(40, Math.sqrt(a.n) * 0.12)) * olcek;
        c.font = `600 ${boy}px Georgia, serif`;
        c.lineWidth = Math.max(2, boy / 5);
        c.strokeStyle = "rgba(0, 0, 0, 0.85)";
        c.fillStyle = "#fff";
        const metin = a.el.textContent.toUpperCase();
        c.strokeText(metin, a.x * olcek, a.y * olcek);
        c.fillText(metin, a.x * olcek, a.y * olcek);
      }
    }
    const blob = await new Promise((r) => tuval.toBlob(r, "image/png"));
    if (!blob) { new Notice("The PNG could not be created."); return; }
    const veri = await blob.arrayBuffer();
    const ust = normalizePath(this.ayar.boyama).split("/").slice(0, -1).join("/");
    const klasor = normalizePath(`${ust ? `${ust}/` : ""}coloring`);
    const ad = `${kucuk(this.ayar.kita || "map")}_${kucuk(this.boyaKatman)}_${this.boyaYil}${altlikli ? "_map" : ""}.png`;
    const yol = normalizePath(`${klasor}/${ad}`);
    try {
      if (!this.app.vault.getAbstractFileByPath(klasor)) await this.app.vault.createFolder(klasor);
      const f = this.app.vault.getAbstractFileByPath(yol);
      if (f instanceof TFile) await this.app.vault.modifyBinary(f, veri);
      else await this.app.vault.createBinary(yol, veri);
      new Notice(`Saved: ${yol}`);
    } catch (e) {
      new Notice(`The PNG could not be saved: ${e.message || e}`);
    }
  }

  // ---------- Distance measurement ----------

  cetvelAcKapa() {
    this.cetvel = this.cetvel ? null : [];
    this.gorus.toggleClass("eh-olcum", !!this.cetvel);
    this.dugmeler.cetvel.toggleClass("is-active", !!this.cetvel);
    this.bildir(this.cetvel ? "Measuring: click the map to add points · Backspace: remove the last point · Esc: finish" : "");
    this.ciz();
  }

  mesafe(px) {
    return this.ayar.olcek ? `${sayiYaz(px * this.ayar.olcek)} ${this.ayar.birim}` : `${sayiYaz(px)} px`;
  }

  cetvelCiz() {
    const svg = this.cetvelSvg;
    svg.empty();
    if (!this.cetvel) { this.cetvelYazi.removeClass("is-active"); return; }
    const pts = [...this.cetvel];
    if (this.imlec && pts.length && this.icindeMi(this.imlec)) pts.push(this.imlec);
    const ekran = pts.map((p) => [this.tx + p.x * this.k, this.ty + p.y * this.k]);
    if (ekran.length > 1) {
      const pl = document.createElementNS(SVG_NS, "polyline");
      pl.setAttribute("points", ekran.map((e) => e.join(",")).join(" "));
      svg.appendChild(pl);
    }
    ekran.slice(0, this.cetvel.length).forEach(([x, y]) => {
      const c = document.createElementNS(SVG_NS, "circle");
      c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", 4);
      svg.appendChild(c);
    });
    let toplam = 0, son = 0;
    for (let i = 1; i < pts.length; i++) {
      son = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      toplam += son;
    }
    this.cetvelYazi.addClass("is-active");
    this.cetvelYazi.setText(pts.length < 2
      ? "Place the first point"
      : `Total ${this.mesafe(toplam)} · last segment ${this.mesafe(son)}${this.ayar.olcek ? "" : " (no scale defined)"}`);
  }
}

module.exports = class ElmaHaritaEklentisi extends Plugin {
  async onload() {
    this.veri = Object.assign({ katman: {}, boyama: {} }, await this.loadData());
    // Saved tab names from the old Turkish layer names.
    const eskiSekme = { Fiziki: "Physical", "İller": "Provinces", "Bölünmüş": "Divided", "Boş": "Blank" };
    for (const [k, v] of Object.entries(this.veri.katman)) this.veri.katman[k] = eskiSekme[v] || v;
    for (const b of Object.values(this.veri.boyama)) if (b && ESKI_KATMAN[b.katman]) b.katman = ESKI_KATMAN[b.katman];
    this.haritalar = new Set();
    this.registerHoverLinkSource("elma-harita", { display: "Elma Map", defaultMod: false });

    const haritaBlokIsleyici = (kaynak, el, ctx) => {
      let ayar;
      try {
        ayar = ayarCoz(kaynak);
      } catch (e) {
        el.createDiv({ cls: "eh-hata", text: `Elma Map: the settings could not be read. ${e.message}` });
        return;
      }
      ctx.addChild(new ElmaHarita(this, el, ayar, ctx));
    };
    // Support the current English fence name and the legacy Turkish name.
    this.registerMarkdownCodeBlockProcessor("elma-map", haritaBlokIsleyici);
    this.registerMarkdownCodeBlockProcessor("elma-harita", haritaBlokIsleyici);

    const yenile = debounce(() => this.haritalar.forEach((h) => h.isaretleriYenile()), 250, true);
    this.registerEvent(this.app.metadataCache.on("changed", yenile));
    this.registerEvent(this.app.metadataCache.on("resolved", yenile));
    this.registerEvent(this.app.vault.on("rename", yenile));
    this.registerEvent(this.app.vault.on("delete", yenile));
  }

  async kaydet() { await this.saveData(this.veri); }

  // Strips Templater commands and turns the template into plain text; properties are filled in afterwards with processFrontMatter.
  async sablonMetni(ad, baslik) {
    const f = this.app.vault.getAbstractFileByPath(`Templates/${ad}.md`);
    if (!(f instanceof TFile)) return `---\ntype: place\n---\n\n**${baslik}**\n`;
    return (await this.app.vault.read(f))
      .replace(/^<%\*[\s\S]*?-?%>\r?\n?/, "")
      .replace(/<%\s*tp\.file\.title\s*%>/g, baslik)
      .replace(/<%[\s\S]*?%>/g, "");
  }
};
