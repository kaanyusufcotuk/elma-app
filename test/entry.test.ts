import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { fixtureSource } from "./helpers/fixture-source.ts";
import { VaultIndex } from "../src/vault/index.ts";
import { ageText, driveId, embedFor, entryOf, hasEntry, isDriveFolder, parseGallery, siteName } from "../src/entry/model.ts";

let index: VaultIndex;
const extra = {
  "Canon/People/Test Person.md": [
    "---",
    "type: person",
    "continent: \"[[Monsplana]]\"",
    "culture:",
    "born: Spring 21, 853",
    "died: Winter 3, 878",
    "spouse: [\"[[Clara]]\"]",
    "nickname: The Test",
    "image: \"[[World_Map.png]]\"",
    "caption: A map, as a [[Clara|portrait]]",
    "music: [\"[[Forbidden Waltz - Release.mp3]]\", \"[Bandcamp](https://x.bandcamp.com/track/y)\", \"[[Nope.mp3]]\"]",
    "gallery: [\"[[World_Map.png|The world]]\", \"https://drive.google.com/drive/folders/abcdefghijk\"]",
    "tags: []",
    "---",
    "Body.",
  ].join("\n"),
};

before(async () => {
  index = await VaultIndex.build(fixtureSource(undefined, extra));
});

describe("Elma Entry rules", () => {
  test("age at death, with full dates, years only, and across B.S. (no year 0)", () => {
    assert.equal(ageText("Spring 21, 853", "Winter 3, 878"), "aged 24");
    assert.equal(ageText("Spring 21, 853", "Spring 21, 878"), "aged 25");
    assert.equal(ageText(853, 878), "aged 24–25");
    assert.equal(ageText("10 B.S.", "10"), "aged 18–19");
    assert.equal(ageText("878", "853"), "");
    assert.equal(ageText("853", null), "");
  });

  test("Drive links", () => {
    assert.equal(driveId("https://drive.google.com/file/d/1MTJVNW-vG2kRgLCQHv_LbfC--F92lsjM/view?usp=drive_link"), "1MTJVNW-vG2kRgLCQHv_LbfC--F92lsjM");
    assert.equal(driveId("https://drive.google.com/open?id=abcdefghijkl"), "abcdefghijkl");
    assert.ok(isDriveFolder("https://drive.google.com/drive/u/0/folders/xyz"));
  });

  test("music links", () => {
    assert.deepEqual(embedFor("https://www.youtube.com/watch?v=bOVZ8Of2tdQ"), { src: "https://www.youtube.com/embed/bOVZ8Of2tdQ?rel=0", height: 190 });
    assert.deepEqual(embedFor("https://open.spotify.com/track/2ERnXyKUSZeY1sUIFCKHhG?si=x"), { src: "https://open.spotify.com/embed/track/2ERnXyKUSZeY1sUIFCKHhG", height: 152 });
    assert.equal(embedFor("https://example.com/x"), null);
    assert.equal(siteName("https://foo.bandcamp.com/x"), "Bandcamp");
  });

  test("gallery items", () => {
    assert.deepEqual(parseGallery("[Caption](https://x/y.png)"), { caption: "Caption", ref: "https://x/y.png", vault: false });
    assert.deepEqual(parseGallery("[[Name.png|The harbour]]"), { caption: "The harbour", ref: "[[Name.png|The harbour]]", vault: true });
  });
});

describe("entry of a note", () => {
  test("only Canon notes, not registers", () => {
    assert.ok(hasEntry(index.resolveNote("Clara")!));
    assert.ok(!hasEntry(index.resolveNote("Monsplana Questions")!));
    assert.ok(!hasEntry(index.resolveNote("Technology Timeline")!), "type: agenda");
  });

  test("Margherita II: Drive image, epigraph, Spotify track, Drive gallery", () => {
    const e = entryOf(index.resolveNote("Margherita II")!, index);
    assert.equal(e.name, "Margherita II");
    assert.match(e.kind, /^Person · \[\[Monsplana\]\]/);
    assert.deepEqual(e.image!.thumb, [
      "https://drive.google.com/thumbnail?id=1MTJVNW-vG2kRgLCQHv_LbfC--F92lsjM&sz=w1200",
      "https://lh3.googleusercontent.com/d/1MTJVNW-vG2kRgLCQHv_LbfC--F92lsjM=w1200",
    ]);
    assert.equal(e.epigraph!.text, "I have never required a man to become the mother of this nation.");
    assert.match(e.epigraph!.source!, /^Queen Margherita/);
    assert.equal(e.music[0]!.title, "The Forbidden Waltz");
    assert.equal(e.music[0]!.embed!.src, "https://open.spotify.com/embed/track/2ERnXyKUSZeY1sUIFCKHhG");
    assert.equal(e.gallery[0]!.caption, "Pirate Queen Margherita");
    assert.equal(e.groups[0]!.heading, "Life", "aliases empty: no unheaded group");
  });

  test("groups by type, Other for the rest, age at death, vault media", () => {
    const e = entryOf(index.resolveNote("Test Person")!, index);
    assert.deepEqual(e.groups.map((g) => g.heading), ["Life", "Family", "Other"]);
    const life = e.groups[0]!.rows;
    assert.deepEqual(life.map((r) => r.label), ["Born", "Died"]);
    assert.equal(life[1]!.note, "(aged 24)");
    assert.deepEqual(e.groups[2]!.rows.map((r) => [r.label, r.values]), [["Nickname", ["The Test"]]]);
    assert.ok(!e.groups.flatMap((g) => g.rows).some((r) => ["culture", "tags", "image", "music"].includes(r.key)));
    assert.deepEqual(e.image!.thumb, ["media:Maps/World_Map.png"]);
    assert.equal(e.image!.caption, "A map, as a [[Clara|portrait]]");
    assert.deepEqual(e.music.map((m) => [m.title, m.key !== null, !!m.missing]), [
      ["Forbidden Waltz - Release", true, false],
      ["Bandcamp", false, false],
      ["Nope.mp3", false, true],
    ]);
    assert.equal(e.music[0]!.audio, "media:Music/Forbidden Waltz - Release.mp3");
    assert.equal(e.gallery[0]!.caption, "The world");
    assert.match(e.gallery[1]!.picture.error!, /Drive folder link/);
  });

  test("a belief's subtype leads the kind line", () => {
    assert.match(entryOf(index.resolveNote("Sacrifen")!, index).kind, /^Religion/);
  });
});
