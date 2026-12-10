import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIXTURE_ROOT } from "./helpers/fixture-source.ts";
import { writeProp, fieldsFor, templateKeys, parseDated, formatDated, asLink, linkText } from "../src/edit/props.ts";
import { folderTemplates, templateForPath, instantiate, titleProblem, newNotePath, pairLabel } from "../src/edit/templates.ts";
import { parseNote } from "../src/vault/parse.ts";

const clara = readFileSync(`${FIXTURE_ROOT}/Canon/People/Clara.md`, "utf8");
const person = readFileSync(`${FIXTURE_ROOT}/Templates/Person.md`, "utf8");
const pairs = folderTemplates(readFileSync(new URL("../reference/plugins/templater-obsidian/data.json", import.meta.url), "utf8"));

const changedLines = (a: string, b: string): number[] => {
  const x = a.split("\n");
  const y = b.split("\n");
  return x.map((l, i) => (l === y[i] ? -1 : i + 1)).filter((i) => i > 0);
};

describe("writeProp", () => {
  test("rewrites one line in place, quoting as Elma Entry does", () => {
    const out = writeProp(clara, "born", "Winter 3, 845");
    assert.deepEqual(changedLines(clara, out), [clara.split("\n").indexOf("born:") + 1]);
    assert.match(out, /\nborn: "Winter 3, 845"\n/);
  });

  test("a list replaces its block of indented lines with the vault's [\"…\"] style", () => {
    const out = writeProp(clara, "spouse", ["[[Lucantonio]]", "[[Someone]]"]);
    assert.match(out, /\nspouse: \["\[\[Lucantonio\]\]", "\[\[Someone\]\]"\]\nsiblings:\n  - "\[\[Simon of Ferranido\]\]"\n/);
    assert.equal(parseNote(out).body, parseNote(clara).body);
  });

  test("empty values stay: `key:` for text, `key: []` for lists", () => {
    assert.match(writeProp(clara, "class", [], true), /\nclass: \[\]\n/);
    assert.match(writeProp(clara, "culture", null), /\nculture:\n/);
    assert.match(writeProp(clara, "culture", "  "), /\nculture:\n/);
  });

  test("a property not in the note goes before aliases; CRLF kept", () => {
    const out = writeProp(clara.replace(/\n/g, "\r\n"), "nickname", "Clarissa");
    assert.match(out, /\r\nnickname: "Clarissa"\r\naliases: \[\]\r\n/);
    assert.ok(!/[^\r]\n/.test(out));
  });
});

describe("form fields", () => {
  test("template order, link and dated kinds, nothing dropped", () => {
    const data = { ...parseNote(clara).data, nickname: "C" };
    const fields = fieldsFor(data, person);
    const keys = fields.map((f) => f.key);
    assert.deepEqual(keys.slice(0, 4), ["continent", "culture", "religion", "class"]);
    assert.ok(keys.includes("nickname"), "a property beyond the template is kept");
    assert.ok(!keys.includes("image") && !keys.includes("type") && !keys.includes("created"));
    const kind = (k: string) => fields.find((f) => f.key === k)!.kind;
    assert.equal(kind("continent"), "link");
    assert.equal(kind("spouse"), "links");
    assert.equal(kind("offices"), "dated");
    assert.equal(kind("born"), "text");
    assert.equal(kind("class"), "list");
    assert.equal(kind("epigraph-source"), "text", "free text, not wrapped in [[ ]]");
    assert.deepEqual(fields.find((f) => f.key === "continent")!.value, "[[Monsplana]]");
  });

  test("template keys skip Templater tags", () => {
    const keys = templateKeys(person);
    assert.equal(keys.at(-1)!.key, "created");
    assert.deepEqual(keys.find((k) => k.key === "offices"), { key: "offices", list: true });
  });

  test("links", () => {
    assert.equal(asLink("Clara"), "[[Clara]]");
    assert.equal(asLink("[[Clara|C]]"), "[[Clara|C]]");
    assert.equal(linkText("[[Clara]]"), "Clara");
  });
});

describe("dated lists", () => {
  test("parse and format the vault's forms; unchanged rows keep their text", () => {
    for (const s of ["[[Lakujen Empire]] (853–883)", "[[Ardencourt]] (838–)", "500000 (900)", "[[X]] (120 B.S.–4)"]) {
      assert.equal(formatDated(parseDated(s)), s, s);
    }
    assert.deepEqual(parseDated("[[Ardencourt]] (838–)"), { value: "[[Ardencourt]]", from: "838", to: "", open: true, original: "[[Ardencourt]] (838–)" });
    assert.equal(formatDated({ value: "[[Sparvagna]]", from: "883", to: "", open: true }), "[[Sparvagna]] (883–)");
    assert.equal(formatDated({ value: "300000", from: "905", to: "905", open: false }), "300000 (905)");
    assert.equal(formatDated({ value: "[[A]]", from: "850", to: "860", open: false }), "[[A]] (850–860)");
  });

  test("offices: Title: from–to", () => {
    const r = parseDated("Crown-Bearer: 900–", true);
    assert.deepEqual([r.value, r.from, r.to, r.open], ["Crown-Bearer", "900", "", true]);
    assert.equal(formatDated(r, true), "Crown-Bearer: 900–");
    assert.equal(formatDated({ value: "Queen of Sparvagna", from: "860", to: "", open: true }, true), "Queen of Sparvagna: 860–");
  });
});

describe("templates", () => {
  test("folder pairs, longest prefix first", () => {
    assert.equal(templateForPath(pairs, "Canon/People/Clara.md")!.template, "Templates/Person.md");
    assert.equal(templateForPath(pairs, "Canon/States/Offices/Crown-Bearer.md")!.template, "Templates/Office.md");
    assert.equal(templateForPath(pairs, "Canon/States/Sparvagna.md")!.template, "Templates/State.md");
    assert.equal(templateForPath(pairs, "Maps/Map of Elma.md"), null);
    assert.equal(pairLabel(pairs.find((p) => p.folder === "Canon/People")!, pairs), "Person");
    assert.equal(pairLabel(pairs.find((p) => p.folder === "Canon/States/Offices")!, pairs), "Office (Canon/States/Offices)");
  });

  test("tp.date.now is filled; every property and empty section stays", () => {
    const { text, unknown } = instantiate(person, new Date(2026, 11, 10));
    assert.deepEqual(unknown, []);
    assert.match(text, /\ncreated: 2026-12-10\n/);
    assert.equal(text, person.replace('<% tp.date.now("YYYY-MM-DD") %>', "2026-12-10"));
    assert.match(instantiate("<% tp.file.title %>", new Date()).unknown[0]!, /tp\.file\.title/);
  });

  test("titles and paths", () => {
    assert.equal(titleProblem("Clara"), null);
    assert.equal(titleProblem("Ülkü"), null);
    assert.match(titleProblem("clara")!, /capital/);
    assert.match(titleProblem("A/B")!, /cannot contain/);
    assert.match(titleProblem(" ")!, /title/);
    assert.equal(newNotePath("Canon/People/", " Clara "), "Canon/People/Clara.md");
  });
});

describe("map positions", () => {
  test("written as numbers, one line, as Elma Map writes them", async () => {
    const { writeRawProp } = await import("../src/edit/props.ts");
    const out = writeRawProp(clara, "map-location", "[300, 812]");
    assert.match(out, /\nmap-location: \[300, 812\]\naliases: \[\]\n/);
    assert.deepEqual(parseNote(out).data["map-location"], [300, 812]);
  });
});
