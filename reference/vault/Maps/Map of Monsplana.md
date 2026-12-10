---
type: map
continent: "[[Monsplana]]"
tags: [map]
source: author
created: 2026-10-24
---
Continent note: [[Monsplana]] · The map opens with the Elma Map plugin. The tabs at the top switch between the physical, province, divided and blank maps. Notes in `Canon/` whose `continent` is [[Monsplana]] and that have a `map-location: [y, x]` property are marked on the map automatically. Clicking a province opens its details. Right-clicking and choosing "Place note here…" writes the note's `map-location` (and fills an empty `continent`).

**Colouring:** the brush button opens province-by-province colouring of country, culture and denomination borders. Each layer has periods tied to years between 850 and 930; for any given year, the latest period up to that year is shown. Groups can be linked to a note (a state, a denomination). The colouring starts empty in this vault and is saved to `Maps/monsplana/monsplana_coloring.json`, and PNG exports are written to `Maps/monsplana/coloring/`.

```elma-map
continent: Monsplana
folder: Canon
field: map-location
layers:
  Physical: Maps/monsplana/monsplana_physical_map.png
  Provinces: Maps/monsplana/monsplana_provinces.png
  Divided: Maps/monsplana/monsplana_divided.png
  Blank: Maps/monsplana/monsplana_mute_map.png
provinces: Maps/monsplana/monsplana_provinces.png
csv: Maps/monsplana/monsplana_provinces.csv
scale: 2.91
height: 700
```

> [!info] Scale
> 1 pixel ≈ 2.9 km. The map covers an area of about 4,780 × 1,910 km, and the continent's land area is about 4.8 million km². The scale was derived from the continent's size on the world map ([[Elma#Geography]]). The ruler button on the map measures distances in km.
