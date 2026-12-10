import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { fixtureSource } from "./helpers/fixture-source.ts";
import { VaultIndex, typeLabel, plainText } from "../src/vault/index.ts";
import { parseNote, yearSpan, yearValue, coversYear, linksIn, fold } from "../src/vault/parse.ts";

let index: VaultIndex;
before(async () => {
  index = await VaultIndex.build(fixtureSource());
});

describe("parse", () => {
  test("reads frontmatter, keeping empty properties and dates as text", () => {
    const n = parseNote("---\ntype: person\nculture:\nspouse:\n  - \"[[Lucantonio]]\"\ncreated: 2026-12-08\n---\nBody\n");
    assert.equal(n.error, null);
    assert.deepEqual(n.data, { type: "person", culture: null, spouse: ["[[Lucantonio]]"], created: "2026-12-08" });
    assert.equal(n.body, "Body\n");
  });

  test("reports broken YAML instead of failing", () => {
    const n = parseNote("---\ntype: [person\n---\nBody");
    assert.match(n.error!, /not valid YAML/);
    assert.equal(n.body, "Body");
  });

  test("links as vault.py finds them", () => {
    assert.deepEqual(linksIn("[[A]], [[B#Life|b]], [[C\\|c]] and [[D^x]]"), ["A", "B", "C", "D"]);
    assert.deepEqual(linksIn(["[[Lakujen Empire]] (853–883)", 5]), ["Lakujen Empire"]);
  });

  test("years, B.S. years and dated lists", () => {
    assert.equal(yearValue("Winter 19, 905"), 905);
    assert.equal(yearValue("120 B.S."), -120);
    assert.equal(yearValue(883), 883);
    assert.deepEqual(yearSpan({ born: "Summer 3, 838", died: 890 }), { from: 838, to: 890 });
    assert.deepEqual(yearSpan({ state: ["[[Lakujen Empire]] (853–883)", "[[Sparvagna]] (883–)"] }), { from: 853, to: null });
    assert.deepEqual(yearSpan({ population: ["500000 (900)"] }), { from: 900, to: 900 });
    assert.equal(yearSpan({ born: null }), null);
    assert.ok(coversYear({ from: 838, to: null }, 905));
    assert.ok(!coversYear({ from: 838, to: 890 }, 891));
  });

  test("fold ignores case and accents", () => {
    assert.equal(fold("Gülsüm Çelik"), fold("gulsum celik"));
  });
});

describe("index", () => {
  test("indexes notes but not templates", () => {
    assert.ok(index.resolveNote("Clara"));
    assert.ok(index.resolveNote("canon/people/clara"));
    assert.equal(index.notes.some((n) => n.area === "Templates"), false);
  });

  test("backlinks", () => {
    const margherita = index.resolveNote("Margherita II")!;
    const from = index.backlinks(margherita).map((n) => n.title);
    assert.ok(from.includes("Clara"), from.join(", "));
  });

  test("links to notes not yet written, most-linked first", () => {
    const missing = index.missing();
    assert.ok(missing.length > 0);
    assert.ok(missing.every((m, i) => i === 0 || missing[i - 1]!.count >= m.count));
    const ferranido = missing.find((m) => m.name === "Ferranido")!;
    assert.ok(ferranido.from.some((n) => n.title === "Clara"));
    assert.equal(missing.some((m) => m.name === "Clara"), false);
  });

  test("groups Canon by note type", () => {
    const groups = index.groups().map((g) => g.title);
    assert.ok(groups.includes("People"));
    assert.ok(groups.includes("Regions"));
    assert.ok(groups.includes("Questions"));
    assert.equal(typeLabel("true-canon"), "True canon");
    assert.equal(typeLabel("state"), "States");
    assert.equal(typeLabel("technology"), "Technology");
  });

  test("filters by type, continent and year", () => {
    const people = index.filter({ type: "person" });
    assert.ok(people.length >= 5 && people.every((n) => n.type === "person"));
    const monsplana = index.filter({ type: "person", continent: "monsplana" });
    assert.ok(monsplana.some((n) => n.title === "Clara"));
    const facets = index.facets();
    assert.ok(facets.types.includes("person"));
    assert.ok(facets.continents.includes("Monsplana"));
    const in1700 = index.filter({ year: 1700 });
    assert.ok(in1700.every((n) => n.span !== null));
  });

  test("full-text search finds titles, prefixes and body text", () => {
    assert.equal(index.query("clara")[0]!.note.title, "Clara");
    assert.ok(index.query("Ferran").some((h) => h.note.title === "Clara"), "prefix");
    const hit = index.query("rejected the queen").find((h) => h.note.title === "Clara")!;
    assert.match(hit.snippet, /rejected/i);
    assert.ok(index.query("homosexuality").some((h) => h.note.title === "Caldemar"));
    assert.deepEqual(index.query("clara", { type: "region" }), []);
  });

  test("plain text drops markup but keeps link labels", () => {
    assert.equal(plainText("## Life\nShe met [[Margherita II|the queen]] in **862**."), "Life She met the queen in 862.");
  });
});
