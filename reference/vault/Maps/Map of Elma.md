---
type: map
continent: "[[Elma]]"
tags: [map]
source: author
created: 2026-10-24
---
World note: Elma · Continent maps: Map of Monsplana · Map of Ebedisahar · Map of Madhyaka · Map of Purvaka

| On the map | Landmass |
|---|---|
| The topmost and bottommost strips | The North and South Poles |
| Top left, just below the North Pole | Monsplana |
| Centre | Madhyaka |
| Bottom left | Ebedisahar |
| Right, the largest landmass | Purvaka |

The map opens with the Elma Map plugin. The tabs switch between the propaganda map and the plain outline map. To place continent notes on the world map, right-click the map and choose "Place note here…". The position on the world map is written to the `world-location: [y, x]` field, so it does not clash with the `map-location` property used on the continental maps.

The "Propaganda" layer is the map panel of an industrial propaganda poster: Labour and the steam engine carry the world together, framed by magical workers labouring beside machines. It is drawn for effect, not as a survey; coastlines are approximate, and the continental maps take precedence. The "Outline" layer is the earlier plain world map.

> [!info] Scale
> The map covers an area the size of Eurasia (~55 million km², ≈ 10,240 × 5,370 km): 1 pixel ≈ 4.2 km on the 2,426 × 1,272 px layer. Distances measured on the propaganda layer are approximate. Details: Elma.

```elma-map
continent: Elma
folder: Canon
field: world-location
scale: 4.22
layers:
  Propaganda: Maps/world_propaganda_map.png
  Outline: Maps/maps.png
height: 600
```

## The full poster

![[World_Map.png]]
