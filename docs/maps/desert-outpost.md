# Map 1 — Desert Outpost (MVP map)

**Status: theme decided by the user. Layout proposed.** This is an abandoned oil-pumping outpost at midday. A dry riverbed on the west side is the sniper lane, a market courtyard in the middle is the AR lane, and tight pump-house alleys on the east side are the SMG lane.

## Lanes

| Lane | Range | Description |
|---|---|---|
| **West: Wadi** (Long) | 50–70 m | A dry riverbed 1.5 m below ground level, with low rocks for cover. It runs the full length of the map. A **water tower platform** (3.5 m, two ladders) at the north end overlooks it |
| **Middle: Market** (Medium) | 20–40 m | An open courtyard with market stalls and a well, plus a 2-story **mudbrick building** in the center. Its roof platform is reached by an interior ladder and an exterior crate-stack mantle |
| **East: Pump house** (Short) | ≤ 15 m | Garages, a pump house interior, and narrow alleys with doorways. A **catwalk over the pumps** (3.5 m) connects the pump house to the garage roof |

**Cross-connectors:** north road (all lanes), south gate (all lanes), a collapsed wall from the wadi to the market at midfield, and a garage passage from the market to the pump house.

## Sketch (top-down, north up)

```
 N  ┌───────────────────────────────────────────────┐
    │ [TOWER]~~~~~|      north road           |      │
    │   ~~~~~~~~~~|                           |GARAGE│
    │   ~ wadi ~~~|   stalls      stalls      |══╗   │
    │   ~~~~~~~~~~|                           |  ║cat│
    │   ~~~ rocks~ ╳ collapsed  [MUDBRICK]  ──┼──║walk
    │   ~~~~~~~~~~|   wall      (2F roof)     |  ║   │
    │   ~~~~~~~~~~|      well                 |PUMP  │
    │   ~~~~~~~~~~|   stalls      stalls      |HOUSE │
    │   ~~~~~~~~~~|      south gate           |alleys│
 S  └───────────────────────────────────────────────┘
       LONG             MEDIUM                 SHORT
```

## Look
- Sand, sun-bleached adobe, rusted corrugated metal, and faded canvas awnings.
- Hard midday sun with strong shadows. Heat haze in the distance (fog only, no post-processing).
- Palette: tan and ochre with teal accents on doors, which double as callout landmarks.

## Callouts (for the kill feed and players)
Tower, Wadi, Rocks, Market, Well, Mudbrick, Roof, Garage, Catwalk, Pump House, North Road, South Gate.

## As built (track G, merged)
`packages/shared/src/maps/desert-outpost.json` has 165 brushes, 3 ramps, 8 ladders and 15 spawns (4 long, 6 medium, 5 short). The validator passes with 0 errors and 0 warnings. Preview it with `pnpm map:render`.
- **Platform share:** 781 m² of 4001 m² walkable is platform, or **19.5%**. That's below the 25% target but inside the allowed 15–35%. More roof area could be added at the art pass.
- **Pacing:** the farthest pair of spawns is 57.3 m apart in a straight line, about 10.4 s at run speed.
- **`bounds.min.y = -2`:** the wadi bed is at -1.5 m. The tower stands in the wadi, so its ladders are 5 m (from -1.5 up to 3.5).
- **Additions not in the original design:**
  - the pump-house roof is a 3.5 m platform;
  - an east perimeter alley with staggered crates, to keep sightlines under 15 m;
  - a South Gate arch;
  - roof parapets.
- **Ways up:** the mudbrick roof can be reached by an interior ladder through a hatch, or by an exterior crate mantle chain (0 → 1.2 → 2.4 → 3.5 m). Every platform still has a way up if any single ladder is removed.
- **No prop collision:** all props are `collide: 'none'`, so collision comes only from brushes.
- **Materials:** `sand`, `rock`, `adobe_wall`, `concrete`, `rusted_metal`, `wood_crate`, `wood`, `canvas`.
