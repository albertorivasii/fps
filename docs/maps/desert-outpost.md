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
- Hard midday sun with strong shadows. A light haze in the distance (fog), plus the warm grade of D129 on Medium and High.
- Palette: tan and ochre with teal accents on doors, which double as callout landmarks.

## Callouts (for the kill feed and players)
Tower, Wadi, Rocks, Market, Well, Mudbrick, Roof, Garage, Catwalk, Pump House, North Road, South Gate.

## As built (track G, merged)
`packages/shared/src/maps/desert-outpost.json` has 169 brushes, 3 ramps, 8 ladders and 15 spawns (4 long, 6 medium, 5 short). The validator passes with 0 errors and 0 warnings. Preview it with `pnpm map:render`.
- **Platform share:** 781 m² of 4001 m² walkable is platform, or **19.5%**. That's below the 25% target but inside the allowed 15–35%. More roof area could be added at the art pass.
- **Pacing:** the farthest pair of spawns is 57.3 m apart in a straight line, about 10.4 s at run speed.
- **`bounds.min.y = -2`:** the wadi bed is at -1.5 m. The tower stands in the wadi, so its ladders are 5 m (from -1.5 up to 3.5).
- **Additions not in the original design:**
  - the pump-house roof is a 3.5 m platform;
  - an east perimeter alley with staggered crates, to keep sightlines under 15 m;
  - a South Gate arch;
  - roof parapets on the mudbrick building: three runs (west x −6…−5.7, z −6…−2.5; east x 5.7…6, z 2.5…6; north x −1.5…1.5, z −6…−5.7), **1.35 m tall** (D195, was 0.9 m) so a standing player is covered to mid-chest (~1.29 m) and can still see over them; crouched, they hide completely. Collision checksum `ab234aeb` → `9d1fe236`.
- **Back gate ajar (s17, D203):** the plank gate in the north wall (x −2…2, z 25.5) used to be shut, which left the strip between that wall and the north perimeter (z 26…34.5) reachable only round the ends. Now the west leaf stays closed (x −2…0) and the east leaf stands swung open against its post (x 1.85…2, z 26…27.9), leaving a **1.85 m** way through at x 0…1.85. A sim test walks through it both ways. 170 brushes. Collision checksum `9d1fe236` → `7cd9aaf1`.
- **Windows (s12):** every window is 1.2 m wide, with a 1.1 m sill, a 1.0 m opening and a 0.4 m wall, so players vault through them (doc 07, window vault). No geometry changed for this; `maps/windows.test.ts` checks each one. The mudbrick building has three: north wall (x −5…−3.8, z −5.8) and south wall (x 3.5…4.7, z 5.8), both ways, and east wall (x 5.8, z 3…4.2), inward only, because the crate just inside it is a step in but blocks the way out. The pump house's west wall (x 12.2, z −1…0.2) and the south shed's west wall (x 12.2, z 19…20.2) join the market to the short lane both ways.
- **Ways up:** the mudbrick roof can be reached by an interior ladder through a hatch, or by an exterior crate mantle chain (0 → 1.2 → 2.4 → 3.5 m). Every platform still has a way up if any single ladder is removed.
- **No prop collision:** all props are `collide: 'none'`, so collision comes only from brushes.
- **Materials:** `sand`, `rock`, `adobe_wall`, `concrete`, `rusted_metal`, `wood_crate`, `wood`, `canvas`.

## Polish pass (track I2)
**Status: built, not yet checked in a browser.** The brushes, ramps, ladders, spawns, lanes and bounds are exactly as track G built them (a test pins a checksum of them). Everything below is render-only.

**How it works.** The map builder dresses each brush from its tags, material and size (`apps/client/src/render/mapDetail.ts`), and draws props as procedural models (`props.ts`). All of it merges into the per-material meshes, so the cost is triangles, not draw calls. A dressed brush stays inside its collision box, give or take a few centimetres of trim, and its top stays where you stand.

| Tag or material on a brush | Drawn as |
|---|---|
| `floor` | ground tessellated every 2.5 m with baked large-scale tone variation; sand floors show rock on their vertical sides (the wadi bank) |
| `wall`, `parapet`, `gate` | coping on tops that nothing sits on, a dark plinth at the ground, and casings around every door and window gap (teal doors and wood windows in adobe, rusted steel in concrete) |
| `perimeter` | pilasters along the inside face; a rock perimeter becomes a cliff with raised strata and a broken crest |
| `door` | a wall segment drawn as a plank gate leaf (the back gate: one leaf shut, one swung open) |
| `platform`, `roof`, `catwalk` (thin) | a darker fascia along every open edge |
| `rocks`, `rubble` | chamfered boulders |
| `truck`, `car`, `bus`, `van`, `taxi`, `vehicle`, `box-truck`, `delivery-truck`, `wreck` | a vehicle with wheels and windows along the box's long axis. A vehicle made of several touching brushes is drawn part by part, with wheels on its lowest part |
| `drums` | a grid of oil drums |
| `pump`, `machine`, `generator` | a finned housing on a concrete plinth with side pipes |
| `pipe`, `tank`, `water-tank`, `silo`, `bollard`, `reel` | a flanged round pipe or drum along the longest axis |
| `stall`, `bench`, `desk`, `counter`, `table` | a counter with an overhanging top |
| `awning` (canvas, cloth or tarp material) | striped canvas with a valance, and a 5 cm pole under each corner that nothing holds up. Other materials are drawn as a plain canopy |
| `well` | a round stone ring with dark water |
| `tower`, `scaffold` (thin posts) | girts and X-bracing between the legs, all above head height |
| material contains `crate`, or `container_*` | framed boxes, stacked when the brush is tall |

Every brush also gets a baked dark-to-light gradient up its sides, a slight per-object tint, and a soft contact shadow on whatever surface it rises from.

**Props.** 84 props, all `collide: 'none'`. `MapProp.scale` (optional, render-only) sizes them.
- *Stand-ins:* the water tank on the tower draws in place of its square collision box; a pumpjack sits on each of the two yard pumps.
- *Floor finishes* (`patch:<material>`, flat, 2 cm): a concrete slab through the garage, pump yard and pump house, packed earth inside the mudbrick building, an apron round the well. `tracks` are soft tyre ruts on the north and south roads.
- *Against walls:* barrels, a tyre stack, jerrycans, sandbags. Anything with a footprint hugs a wall, because props don't collide.
- *Step-over litter:* pallets, tyres, planks, rubble, oil stains.
- *Above head height:* a lamp over each door, three rooftop aerials.
- *Skyline, outside the walls:* three oil derricks, four storage tanks, utility poles, and eight mesas in the haze. These are drawn without shadows and are left out of the AABB that fits the sun's shadow map.

A test fails if a prop taller than 0.3 m with a footprint is placed away from a wall, or within 1.5 m of a spawn.

**Fog:** 90–420 m (D132; was 45–160 m). Clear desert air: at 160 m the mesas had faded to flat beige cut-outs, so they now keep their rock texture and only pick up a light haze. Colour `#cfc3ad`.

**Cost:** 32.8k triangles and 20 draw calls for the whole map (was 3.4k and 10). `buildMap(map, materials, { detail: 'low' })` drops the trim, frames and battens: 22.1k triangles, same draw calls.

**Where the picture and the collision differ** (all small, all deliberate):
- Rocks are chamfered, and the tank, pipes, drums and well are round inside square boxes. The corners of those boxes still block shots and movement without being drawn: up to about 0.45 m on the diagonal for the 2.2 m tank and the well, 0.25 m for pipes and rocks.
- The car's bonnet is drawn about 0.3 m below the top of its box.
- Awning poles, tower bracing, aerials and every prop are not solid.
- The well is drawn round inside its square box; its posts and beam match their collision.

## Gameplay fixes (track I2, second pass)
**Status: built and walked in the Rapier sim; not yet played.** Two deliberate collision changes, the only ones since track G. The checksum pinned in `mapPolish.test.ts` moved from `94438d2c` to `81b3d179`. The validator still reports 0 errors and 0 warnings.

**The collapsed wall is open.** Brush 22 was a full-height wall across the midfield gap, so the rock ramp from the wadi ended at a wall and the connector the design calls for was closed. Now:
- The wall has a 1.6 m gap (z = -0.8 to 0.8, open to the sky) between two broken ends 2.5 m tall.
- A standing wall fragment (4.8 m long, 2 m tall) sits 1.6 m inside the market, so the route is a dog-leg: through the gap, then left or right round the fragment. Nobody in the wadi alongside the wall can see the market spawn behind it.
- The three rubble blocks moved out of the wall line and now sit on the market side as low cover.
- Walk time from the wadi floor to the market side is under 5 s; `desert-outpost.sim.test.ts` walks it both ways round and back.

**The well has a frame, not a board.** The 2.2 x 1.5 m solid slab on the well is now two posts and a crossbeam, drawn exactly as they collide. You can see and shoot between the posts, over the 0.9 m well wall.

**Sightlines** (standing eye height, 1 m grid over the whole map, Rapier rays):
- Spawn-to-spawn lines of sight: the same 17 pairs before and after. No spawn gained a view of another.
- Lines over 40 m anywhere on the map: 99,122 pairs before, 97,885 after. The fragment blocks more than the two openings add.
- Through the old wall segment: 1,359 pairs can now see each other (0 before), 318 of them over 40 m. These are shallow diagonals from far up or down the wadi, the longest 65 m.
- Through the old well board: 7,419 pairs (17 before), 137 of them over 40 m, the longest 51 m; the long ones also thread a window and a door.

## Rocket Launcher pickup (was the Super Shotgun until D185)
At `[0, 0, 10]`: the market courtyard, on open ground between the south wall of the mudbrick building and the well. It is near the middle of the map and 8 m or more from every spawn.

## Flamethrower pickup (s15)
At `[23.5, 0, -26.5]`: the north alleys by the garage, on the short lane, where the flame's 8 m reach matters. It is 9.3 m from the nearest spawn, 43 m from the Rocket Launcher pad and 26 m from the nearest health pack, with two ways in.
