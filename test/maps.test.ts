import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIXTURE_ROOT, fixtureSource } from "./helpers/fixture-source.ts";
import { VaultIndex } from "../src/vault/index.ts";
import {
  assignment, distance, groupOf, mapBlock, mapsOf, markersOf, parseConfig, pathLength, periodKey, provinceNotes,
  readColouring, readCsv, readLocation, resolveFile, savedView, clampYear, locationValue,
} from "../src/maps/model.ts";

const monsplanaNote = readFileSync(`${FIXTURE_ROOT}/Maps/Map of Monsplana.md`, "utf8");
const csv = readFileSync(`${FIXTURE_ROOT}/Maps/monsplana/monsplana_provinces.csv`, "utf8");
const colouringJson = readFileSync(`${FIXTURE_ROOT}/Maps/monsplana/monsplana_coloring.json`, "utf8");
const pluginData = readFileSync(new URL("../reference/plugins/elma-harita/data.json", import.meta.url), "utf8");

let index: VaultIndex;
before(async () => {
  index = await VaultIndex.build(
    fixtureSource(undefined, {
      "Canon/Places/Placed.md": "---\ntype: place\ncontinent: \"[[Monsplana]]\"\nmap-location: [300, 812]\nprovince-no: 120\n---\n",
      "Canon/Places/Elsewhere.md": "---\ntype: place\ncontinent: \"[[Purvaka]]\"\nmap-location: [10, 10]\nworld-location: [400, 1200]\n---\n",
      "Canon/Regions/Coloured.md": "---\ntype: region\nprovince-colour: \"20, 165, 127\"\n---\n",
    }),
  );
});

describe("settings", () => {
  test("the Monsplana block", () => {
    const c = parseConfig(mapBlock(monsplanaNote)!);
    assert.equal(c.continent, "Monsplana");
    assert.equal(c.folder, "Canon");
    assert.equal(c.field, "map-location");
    assert.deepEqual(Object.keys(c.layers), ["Physical", "Provinces", "Divided", "Blank"]);
    assert.equal(c.provinces, "Maps/monsplana/monsplana_provinces.png");
    assert.equal(c.coloring, "Maps/monsplana/monsplana_coloring.json");
    assert.equal(c.scale, 2.91);
  });

  test("old Turkish keys and a list of layers", () => {
    const c = parseConfig("kıta: \"[[Elma]]\"\nalan: world-location\nkatmanlar: [Maps/maps.png]\nölçek: 4.22\n");
    assert.deepEqual([c.continent, c.field, c.layers, c.scale], ["Elma", "world-location", { maps: "Maps/maps.png" }, 4.22]);
  });

  test("map notes in the vault, world map first; files resolve", () => {
    const maps = mapsOf(index);
    assert.deepEqual(maps.map((m) => m.note.title), ["Map of Elma", "Map of Monsplana"]);
    assert.equal(resolveFile(index, "Maps/monsplana/monsplana_provinces.png"), "Maps/monsplana/monsplana_provinces.png");
    assert.equal(resolveFile(index, "[[World_Map.png]]"), "Maps/World_Map.png");
    assert.equal(resolveFile(index, "Maps/nowhere.png"), null);
  });
});

describe("provinces", () => {
  test("rows after the R,G,B header, numbered from 1", () => {
    const { provinces, byColour } = readCsv(csv);
    assert.equal(provinces.length, 218);
    assert.equal(provinces[0]!.no, 1);
    assert.deepEqual(provinces[0]!.colour, [20, 165, 127]);
    assert.equal(byColour.get((193 << 16) | (41 << 8) | 131)!.no, 2);
  });

  test("notes linked by province-no or province-colour", () => {
    const c = parseConfig(mapBlock(monsplanaNote)!);
    assert.deepEqual(provinceNotes(index, c, 120, [1, 2, 3]).map((n) => n.title), ["Placed"]);
    assert.deepEqual(provinceNotes(index, c, 1, [20, 165, 127]).map((n) => n.title), ["Coloured"]);
  });
});

describe("markers", () => {
  test("a continental map shows its continent's notes; the world map its own field", () => {
    const maps = mapsOf(index);
    const mons = markersOf(index, maps.find((m) => m.note.title === "Map of Monsplana")!.config).map((m) => m.note.title);
    assert.ok(mons.includes("Placed"));
    assert.ok(!mons.includes("Elsewhere"));
    const world = markersOf(index, maps.find((m) => m.note.title === "Map of Elma")!.config).map((m) => m.note.title);
    assert.deepEqual(world, ["Elsewhere"]);
  });

  test("positions", () => {
    assert.deepEqual(readLocation([300, 812]), { y: 300, x: 812 });
    assert.deepEqual(readLocation("12.5, 40"), { y: 12.5, x: 40 });
    assert.equal(readLocation("nowhere"), null);
    assert.deepEqual(locationValue({ y: 12.6, x: 40.2 }), [13, 40]);
  });
});

describe("colouring", () => {
  test("periods: the latest up to the year", () => {
    const c = readColouring(colouringJson);
    assert.equal(periodKey(c, "States", 892), null);
    assert.equal(periodKey(c, "States", 893), "893");
    assert.equal(periodKey(c, "States", 930), "893");
    assert.equal(groupOf(c, "States", 900, 120)!.name, "Sparvagna");
    assert.equal(groupOf(c, "States", 900, 1), null);
    assert.equal(Object.keys(assignment(c, "Cultures", 900)).length, 0);
    assert.equal(clampYear(2000), 930);
  });

  test("the old Turkish schema", () => {
    const c = readColouring(JSON.stringify({ "sürüm": 1, katmanlar: { "Ülkeler": { gruplar: { g1: { ad: "A", renk: "#112233" } }, "dönemler": { "850": { "3": "g1" } } } } }));
    assert.equal(groupOf(c, "States", 860, 3)!.name, "A");
  });

  test("the PC's last view opens on the phone", () => {
    assert.deepEqual(savedView(pluginData, "Monsplana"), { layer: "Physical", colouring: { layer: "States", year: 893, names: true } });
    assert.deepEqual(savedView(pluginData, "Elma"), { layer: "Propaganda", colouring: undefined });
  });
});

test("distances by the map's scale", () => {
  const { total, last } = pathLength([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 14 }]);
  assert.deepEqual([total, last], [15, 10]);
  assert.equal(distance(total, { scale: 2.91, unit: "km" }), "43.7 km");
  assert.equal(distance(15, { scale: null, unit: "km" }), "15 px");
});
