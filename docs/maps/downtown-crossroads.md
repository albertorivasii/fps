# Map 2 — Downtown Crossroads

**Status: theme decided by the user. Layout proposed.** This is a city intersection shortly after an evacuation, on an overcast afternoon. An elevated rail line is the sniper lane, the main street is the AR lane, and back alleys with fire escapes are the SMG lane.

## Lanes

| Lane | Range | Description |
|---|---|---|
| **West: Elevated rail** (Long) | 50–70 m | A raised rail track at 3.5 m running the full length, with a stalled train car for cover. Stairs or ladders at both ends plus a **station platform** in the middle. Under it is a ground-level walkway lined with pillars, which counts as ground for the 75/25 split |
| **Middle: Main street** (Medium) | 20–40 m | A four-lane street with a burned-out city bus, crashed cars, a newsstand, and planters. Two corner shops can be entered and connect to both side lanes |
| **East: Back alleys** (Short) | ≤ 15 m | Dumpsters, loading docks, and a laundromat interior. **Fire escapes** (ladders) lead to a 3.5 m rooftop walkway across two buildings |

**Cross-connectors:** the intersection crosswalk at midfield (all lanes), the north corner shop, the south parking-garage ramp, and stairs from the rail station down to the street.

## Sketch (top-down, north up)

```
 N  ┌───────────────────────────────────────────────┐
    │ ═rail═══  | shop  |  main street  | alley  FE│
    │ ═══train═ |       |   cars        | dumpster │
    │ ═══════   |       |               | laundro- │
    │ [STATION]─┼───────┼── crosswalk ──┼─ mat     │
    │ ═══════   |       |    BUS        | ▓roof▓FE │
    │ ═══════   |       |   newsstand   | loading  │
    │ ═rail═══  |garage |               | docks    │
 S  └───────────────────────────────────────────────┘
      LONG                MEDIUM            SHORT     (FE = fire escape)
```

## Look
- Wet asphalt with puddles (a reflective material on High only), brick and glass storefronts, and dead traffic lights.
- Overcast HDRI with soft shadows, which is cheaper and hides low shadow-map resolution.
- Palette: grey and blue, with yellow taxi and orange construction-barrier accents as landmarks.

## Callouts
Rail, Train, Station, Bus, Newsstand, Crosswalk, North Shop, Garage, Alley, Laundromat, Fire Escape, Rooftop, Loading Dock.

## As built (track G)
`packages/shared/src/maps/downtown-crossroads.json` has 311 brushes, 2 ramps, 5 ladders and 15 spawns (4 long, 6 medium, 5 short). The validator passes with 0 errors and 0 warnings. Preview it with `pnpm map:render`. Bounds are 55 × 70 m and north is −z. Lanes are `x < −17` (long), `−17 ≤ x ≤ 10` (medium) and `x > 10` (short).

- **Platform share:** 1100 m² of 3981 m² walkable is platform, or **27.6%**. There are two platform groups. The west one is the rail deck, station, garage upper deck and bridge (2 ladders, 2 ramps). The east one is the two roofs and the catwalk (3 ladders, plus a mantle chain from the loading dock: 1.2 → 2.4 → 3.5 m). Every platform stays reachable if any single ladder is removed.
- **Pacing:** the farthest pair of spawns is 65.3 m apart in a straight line, about 11.9 s at run speed.
- **Sightlines:** checked by `downtown-crossroads.sightlines.test.ts`. It measures eye-to-eye at 1.65 m between standing points on a 1 m grid. "Typical" is the median, over all points, of the farthest point each one can see. "Longest" is the longest sightline between any two points of the group.

  | Lane | Typical | Longest | Target |
  |---|---|---|---|
  | Long: rail deck | 44 m | 67 m | 50–70 m |
  | Long: walkway under the deck | 48 m | 67 m | 50–70 m |
  | Medium: main street | 23 m | 34 m (41 m counting the plaza and garage) | 20–40 m |
  | Short: all ground east of x = 10 | 11 m | 18 m | ≤ 15 m |
  | Short: back alley alone | 11 m | 18 m | ≤ 15 m |
  | Short: rooftops | 15 m | 23 m | none set |

  The short lane's typical sightline is inside the target. Its longest ground sightlines are 18 m diagonals (the widest is from the north road through the first alley gap), 3 m over. The rooftops are not held to the short-lane target.
- **West block:** the North Shop and a two-level **parking garage**. The shop has doors to the street, the rail side and the north road. The garage's ground floor is a drive-through between the street and the rail walkway. Its ramp leads to an upper deck at 3.5 m, which a short **bridge** joins to the rail deck. This is the "south parking-garage ramp" connector.
- **Station:** a 3.5 m platform east of the rail deck at midfield, over an open concourse that the crosswalk passes through. The "stairs" down to the street are a ramp on the station's north-east corner. A canopy above it, out of reach, is the landmark.
- **Main street:** two lines of wrecks split the roadway into three cells, with the bus across midfield. The north line (box truck and hoarding near z = −15) is open on the west side. The south line (delivery truck and hoarding near z = +17) is open on the east side. Each line also has a tight chicane a player can squeeze through.
- **East block:** the Laundromat (north) and the Loading Dock building (south) both connect the street to the back alley. The Loading Dock building has a shop front on the street and a truck bay on the alley, and stands in for the second "corner shop". The two roofs are the rooftop walkway, joined by a catwalk over the cross alley. The street-side facade rises 2 m above the roofs, with one firing notch per roof, so the roofs don't overlook the whole street.
- **Back alley:** four slalom walls. A 2.5 m crate stack stands in line with each gap, and two more stand between the walls. A van is parked at the cross-alley junction and another across the south mouth. Every wall keeps its gap, and both buildings stay open as side routes.
- **Interiors:** every doorway of the Laundromat and the Loading Dock building has a tall screen (dryer bank, lockers, shelves or a crate stack) 1.5–2.5 m behind it, so no sightline runs through two rooms. The Laundromat's cross-alley window is bricked up.
- **Deck ends:** 2 m noise barriers at both ends of the rail deck stop it from overlooking the north and south roads.
- **Curbs:** sidewalks, the plaza and building floors are 0.15 m above the asphalt, which is below the 0.4 m step height. Floor brushes never overlap, so the validator doesn't count any area twice.
- **Windows** (1.1 m sill above the kerb, 0.9 m opening, 0.4 m wall): since s12 they are routes too, vaulted through with a jump (doc 07, window vault). Four, checked both ways by `maps/windows.test.ts`: the North Shop's north wall (x −14.6…−12.6, z −10.2) and street side (x −10.2, z −25.6…−23.6), the Laundromat's street side (x 10.2, z −22…−20) and the Loading Dock building's street side (x 10.2, z 20…22). They connect the street to both buildings without a door. No geometry changed. Side effects of the vault rule: standing on the Laundromat washers you can vault over the 2.25 m lockers under the 3.2 m ceiling, and at the edge of a roof firing notch you can vault out onto the bus shelter (both were already reachable).
- **`storefront_glass` is opaque in this map.** It is used for solid display panels and upper-floor window bands, because a see-through brush would still block shots and line-of-sight checks.
- **Props are decoration only** (145 of them, all `collide: "none"`, see "Polish pass" below). Collision comes only from brushes and ramps.
- **Materials:** `asphalt`, `asphalt_wet`, `sidewalk`, `brick`, `storefront_glass`, `metal`, `plaster`, `taxi_yellow`, `barrier_orange`, `concrete`, `rusted_metal`, `wood`, `wood_crate`.
- **Environment:** HDRI `overcast_city`, sun intensity 1.4, grey-blue fog from 45 m to 130 m.
- **Extra callouts:** Garage Deck, Bridge, Kiosk, North Road, South Road, Cross Alley, Catwalk.

## Polish pass (track I2)
Render-only. Brush boxes, ramps, ladders, spawns, lanes and bounds are unchanged; `mapPolish.test.ts` pins their checksum (`31d260ec`). The per-lane sightline tests pass unchanged.

- **Brush dressing** comes from the tags the map already had (the full tag list is in the header of `apps/client/src/render/mapDetail.ts`). New styles this map uses: `dumpster` (tapered tub, lid, wheels), `planter` (trough with clipped greenery flush with the box top), `phone-booth` / `bus-shelter` / `ticket-booth` / `kiosk` / `newsstand` (cabin with corner posts, glazing on open faces, roof slab), `ac-unit` (louvres and a fan), `lockers` / `signal-box` / `ticket-machines` (door fronts), `dryers` / `washers` (enamel fronts with round doors), `shelf` (boards and goods in front of a dark core, so a solid box never looks see-through), `barrier_orange` covers up to 1.3 m (jersey units, orange and white alternating), taller ones and `hoarding` / `billboard` / `fence` (framed panels on concrete feet), `train` (a rail car with windows). No tags were added or changed in this map's JSON.
- **Raised floors:** the side faces of every floor slab are drawn 1.5 cm inside the slab. Walls that stand flush with the edge of a 0.15 m kerb used to be coplanar with the kerb face.
- **Props (145):** 9 street lamps on the kerbs, 17 wall lamps (over every building door, along the alley wall and under the rail deck), 11 bollards at the crossings and the plaza edge, 11 cones, 4 road signs at the roadblocks, 7 bins (each against a kiosk, shelter or wall), 18 litter scatters, 6 manholes, 5 wet stains, zebra crossings on both crosswalks, stop lines, lane dashes and edge lines on the main street, parking-bay lines on both garage levels, a rail track under the train, checkerboard tiles in both laundromat rooms, a hazard band at the loading bay, and AC units, vents and aerials on roofs nobody can reach (north shop, station canopy, stair heads).
- **Skyline:** 26 building blocks (`building_brick`, `building_concrete`, `building_plaster`, 25 to 56 m tall) in two rings outside the bounds. They are on the backdrop layer: no shadows, and not part of the AABB the sun's shadow camera is fitted to.
- **Placement rules (tested for every map):** a prop with a footprint (taller than 0.3 m and wider than a post) hugs a brush or stands on something that is not a walkable platform; nothing taller than 0.3 m is within 1.5 m of a spawn; every prop stands on a surface and none is buried in a brush; wall lamps are on a wall, at least 2.4 m above the floor.
- **Cost:** 58.3k triangles and 21 draw calls at `full`, 32.5k and 21 at `low` (doc 12 allows 500k and 250).
- **Picture vs collision:** posts (lamps, bollards, signs, cones) and flat things (paint, litter, track, pallets) have no collision. The rails stand 15 cm proud of the deck and feet pass through them. The signal box at z = 17 sits on the track.

## Rocket Launcher pickup (was the Super Shotgun until D185)
At `[1.5, 0, 4.5]`: on the midfield crosswalk, in the open between the bus, van and car wrecks. It is at the centre of the map, so taking it means stepping into the intersection.

## Flamethrower pickup (s15)
At `[24.5, 0, 14]`: a tight alley on the short lane, close corners for the flame. It is 10 m from the nearest spawn, 25 m from the Rocket Launcher pad and 19 m from the nearest health pack, with two ways in.
