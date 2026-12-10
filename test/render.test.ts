import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { fixtureSource } from "./helpers/fixture-source.ts";
import { VaultIndex, type Note } from "../src/vault/index.ts";
import { renderBody, renderProperties, sectionOf } from "../src/render/markdown.ts";

let index: VaultIndex;
const extra: Record<string, string> = {
  "Canon/Test/Syntax.md": [
    "---",
    "type: test",
    "---",
    "Links: [[Clara]], [[Margherita II#Life|the queen's life]], [[Nowhere]], [[#Section]].",
    "",
    "> [!info] Scale",
    "> 1 pixel ≈ 2.9 km, see [[Map of Monsplana]].",
    "",
    "> [!note]",
    "> Untitled callout.",
    "",
    "> A plain quote.",
    "",
    "| Person | Relationship |",
    "|---|---|",
    "| [[Clara\\|Clara of Ferranido]] | Companion |",
    "",
    "- [ ] open question",
    "- [x] answered",
    "",
    "A #tag, not #123, and ==highlight==. %%hidden comment%%",
    "",
    "![[World_Map.png|300]] ![[Forbidden Waltz - Release.mp3]] ![[Missing.png]]",
    "",
    "![[Clara#Name and origin]]",
    "",
    "## Section",
    "<script>alert(1)</script>",
    "",
    "```elma-map",
    "continent: Monsplana",
    "```",
  ].join("\n"),
};

before(async () => {
  index = await VaultIndex.build(fixtureSource(undefined, extra));
});

const html = (): string => renderBody(index.byPath("Canon/Test/Syntax.md") as Note, index);

describe("render", () => {
  test("wiki links: resolved, with heading and alias, unresolved, same-note", () => {
    const h = html();
    assert.match(h, /<a class="internal-link" data-href="Clara" href="#\/note\?p=Canon%2FPeople%2FClara\.md">Clara<\/a>/);
    assert.match(h, /href="#\/note\?p=Canon%2FPeople%2FMargherita\+II\.md&amp;h=Life">the queen&#39;s life|href="#\/note\?p=Canon%2FPeople%2FMargherita\+II\.md&amp;h=Life">the queen's life/);
    assert.match(h, /<a class="internal-link is-unresolved" data-href="Nowhere" href="#\/missing\?n=Nowhere">Nowhere<\/a>/);
    assert.match(h, /href="#\/note\?p=Canon%2FTest%2FSyntax\.md&amp;h=Section">Section<\/a>/);
  });

  test("callouts, with and without a title; plain quotes stay quotes", () => {
    const h = html();
    assert.match(h, /<div class="callout" data-callout="info"><div class="callout-title"><div class="callout-title-inner">Scale<\/div><\/div><div class="callout-content">\s*<p>1 pixel ≈ 2.9 km, see <a class="internal-link"[^>]*>Map of Monsplana<\/a>\.<\/p>\s*<\/div><\/div>/);
    assert.match(h, /data-callout="note"><div class="callout-title"><div class="callout-title-inner">Note<\/div>/);
    assert.match(h, /<blockquote>\s*<p>A plain quote\.<\/p>\s*<\/blockquote>/);
  });

  test("tables keep escaped-pipe aliases in links", () => {
    assert.match(html(), /<td><a class="internal-link" data-href="Clara" href="[^"]+">Clara of Ferranido<\/a><\/td>\s*<td>Companion<\/td>/);
  });

  test("tasks, tags, highlights, comments", () => {
    const h = html();
    assert.match(h, /<li class="task-list-item" data-task=" "><input type="checkbox" class="task-list-item-checkbox" disabled> open question<\/li>/);
    assert.match(h, /<li class="task-list-item is-checked" data-task="x"><input [^>]*checked> answered<\/li>/);
    assert.match(h, /<a class="tag" href="#\/search\?q=%23tag">#tag<\/a>/);
    assert.doesNotMatch(h, /#123<\/a>/);
    assert.match(h, /<mark>highlight<\/mark>/);
    assert.doesNotMatch(h, /hidden comment/);
  });

  test("embeds: images with size, audio, missing, note sections", () => {
    const h = html();
    assert.match(h, /<img src="media:Maps\/World_Map\.png" alt="World_Map\.png" loading="lazy" width="300">/);
    assert.match(h, /<audio controls preload="none" src="media:Music\/Forbidden Waltz - Release\.mp3">/);
    assert.match(h, /<span class="internal-embed is-unresolved">Missing\.png<\/span>/);
    assert.match(h, /<div class="internal-embed markdown-embed"><div class="markdown-embed-title"><a [^>]*>Clara › Name and origin<\/a><\/div><div class="markdown-embed-content"><h2 id="h-name-and-origin">Name and origin<\/h2>\s*<p>She was the third daughter/);
  });

  test("raw HTML is shown as text, never run", () => {
    const h = html();
    assert.doesNotMatch(h, /<script>/);
    assert.match(h, /&lt;script&gt;/);
  });

  test("headings get ids; the elma-map block is a placeholder", () => {
    const h = html();
    assert.match(h, /<h2 id="h-section">Section<\/h2>/);
    assert.match(h, /<div class="elma-map-placeholder"><p class="elma-map-placeholder-title">Map of Monsplana<\/p>.*href="#\/map\?p=Canon%2FTest%2FSyntax\.md">Open the map<\/a>/);
  });

  test("renders every fixture note without throwing", () => {
    for (const note of index.notes) {
      assert.equal(typeof renderBody(note, index), "string");
      assert.equal(typeof renderProperties(note, index), "string");
    }
  });

  test("properties: non-empty only, with links", () => {
    const clara = index.resolveNote("Clara")!;
    const p = renderProperties(clara, index);
    assert.match(p, /<th scope="row">spouse<\/th><td><span class="elma-property-value"><a class="internal-link is-unresolved"[^>]*>Lucantonio<\/a>/);
    assert.match(p, /<th scope="row">continent<\/th>/);
    assert.doesNotMatch(p, />culture</);
    assert.doesNotMatch(p, />gallery</);
  });

  test("sections end at the next heading of the same level", () => {
    const s = sectionOf("## A\na\n### A1\nx\n## B\nb", "A")!;
    assert.equal(s, "## A\na\n### A1\nx");
  });
});
