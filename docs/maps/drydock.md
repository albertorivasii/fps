# Map 3 — Drydock (the surprise map)

**Status: proposed. The user asked to be surprised and still needs to OK this.** This is a container port at dusk. The open quay beside a docked cargo ship is the sniper lane, a maze of stacked containers is the AR lane, and a warehouse with catwalks is the SMG lane. Containers are mostly boxes, which makes this the cheapest map to build and the easiest to give a second floor.

## Lanes

| Lane | Range | Description |
|---|---|---|
| **West: Quay** (Long) | 50–70 m | A concrete dock along the hull of a docked cargo ship (the hull is the map edge). Bollards and rope coils for low cover. A **gantry crane** spans the quay. Its 3.5 m cross-beam walkway (two ladders) is the sniper perch, exposed on purpose |
| **Middle: Container yard** (Medium) | 20–40 m | Containers stacked 1–2 high in staggered rows. The 2-high stacks are the 3.5 m platforms, reached by ladders welded to the container ends. Gaps between stacks make 20–40 m sightlines with constant peeking angles |
| **East: Warehouse** (Short) | ≤ 15 m | A large shed with pallet racks, a forklift, and an office. A **catwalk** runs along the inside walls at 3.5 m, reached by a ladder at each end |

**Cross-connectors:** the north truck gate (all lanes), a warehouse loading door into the container yard at midfield, a gap under the crane legs from the yard to the quay, and the south fuel-depot path.

## Sketch (top-down, north up)

```
 N  ┌───────────────────────────────────────────────┐
 S  │ bollards  |   truck gate        | WAREHOUSE   │
 H  │   ┌crane┐ | ▭▭  ▭▭▭   ▭▭        | racks  ═cat │
 I  │   │ beam│ |   ▭▭▭  ▭▭  ▭▭▭      | forklift    │
 P  │   │     │─┼── ▭▭   ▭▭▭   ▭▭ ────┼─ loading  ═ │
    │   └─────┘ | ▭▭▭  ▭▭   ▭▭▭       |   door      │
 H  │  quay     |   ▭▭  ▭▭▭  ▭▭       | office  ═cat│
 U  │ rope coils|   fuel depot        |             │
 L  └───────────────────────────────────────────────┘
 L    LONG            MEDIUM               SHORT        (▭ = container)
```

## Look
- A low orange sun with long shadows and harbor lights starting to come on. Containers are painted red, blue, green, and yellow, which doubles as navigation ("blue stack").
- Wet concrete, rust, and a giant ship hull as the backdrop, plus a sea and skyline skybox outside the playable area.
- The sun's low angle means shadows need tuning. Use a tight shadow camera around the playable bounds.

## Callouts
Quay, Crane, Beam, Ship, Bollards, Yard, Blue Stack, Red Stack, Truck Gate, Fuel Depot, Warehouse, Catwalk, Office, Loading Door.

## As built (track G)
`packages/shared/src/maps/drydock.json` has 196 brushes (202 since the s12 windows), 0 ramps, 10 ladders and 16 spawns (4 long, 6 medium, 6 short; every lane has spawns at both ends). The validator passes with 0 errors and 0 warnings. Preview it with `pnpm map:render`. North is -z; the ship is the west edge.
- **Bounds:** 55 x 70 m, floor at y = 0. Lanes: long `x<-12`, medium `-12<=x<=11`, short `x>11`.
- **Platform share:** 752 m² of 3289 m² walkable is platform, or **22.9%** (target about 25%, allowed 15-35%). Every platform is at 3.5 m and keeps a way up if any single ladder is removed.
- **Pacing:** the farthest pair of spawns is 65.2 m apart in a straight line, about 11.9 s at run speed.
- **Containers are 2.5 m wide and 1.75 m per level**, so a 2-high stack is exactly the 3.5 m platform height. A 1-high container blocks standing eye level (1.65 m) but can be seen over with a jump. Some stacks carry a third container (5.25 m) as cover on the roof level; it can't be climbed.
- **Sightlines** (eye level, ground to ground, both ends inside the lane, sampled on a 1.25 m grid; `drydock.test.ts` measures the same thing and asserts the doc 10 bounds):

  | Lane | Longest | Typical (median of each point's longest view) | 90th percentile |
  |---|---|---|---|
  | Long (quay) | 66.7 m | 42.8 m | 60.5 m |
  | Medium (yard) | 39.5 m | 24.3 m | 35.2 m |
  | Short (warehouse) | 17.9 m | 11.9 m | 15.1 m |

  The short lane's longest lines are diagonals across the centre bay and one rack gap. From the stack tops the views are longer (up to about 60 m down onto the aprons), which is the price of standing in the open up there.
- **Quay (long):** the hull side is a clear strip the whole length of the map, with only bollards and rope coils (crouch cover). Tall cover (crates, cable reels, two containers lying across the quay) is staggered on the yard side every 8-12 m. The crane's cross-beam walkway is 10 x 3 m at midfield with a ladder at each end and hip-high rails; its legs and boom are scenery.
- **Quay/yard boundary:** Blue Stack (north) and Red Stack (south) stand on the lane line, each with a ladder on its outer end and a crate chain (1.2 -> 1.75 -> 2.65 -> 3.5 m) on its midfield end. The openings are the north apron, the 12 m crane gap at midfield, and the south apron.
- **Yard (medium):** five 2-high stacks placed so that no aisle runs the length of the yard: each north-south aisle ends in a T after 20-40 m. Yellow Stack sits on the crossroads between the crane gap and the loading door.
- **Warehouse (short):** the shed has walls and open roof trusses, no roof sheeting, so the low sun reaches the floor. Inside, 5.4 m pallet racks alternate between the west and east side and cut it into six short bays (a zigzag). Each rack gap is 4-6.5 m wide and partly screened by a pallet stack, and each bay has a tall piece in the middle (pallet stacks, a 1-high container beside the forklift, office lockers), so consecutive gaps and the office doors never line up. The catwalk runs along all four walls and has three ladders (north bay, south bay, and opposite the loading door).
- **Additions not in the original design:**
  - gangways between the yard stack tops (a "high road" from Blue Stack to the stack by the fuel depot);
  - the two quay containers are 2-high and join Blue Stack and Red Stack, so each stack has a perch over the quay;
  - the office roof and a storage loft are platforms, joined to the catwalk by bridges;
  - a container truck at the truck gate, guard booths, and a 1-high container dropped in front of the loading door.
- **Windows (s12):** two vaultable office windows (sill 1.0 m, opening 1.1 m, 0.9–1.0 m wide; doc 07, window vault), checked both ways by `maps/windows.test.ts`. The **office back window** in the warehouse's yard wall (x 11–11.5, z 11.2–12.2) is a yard ↔ office flank between the loading door and the south door; the **office north window** (x 16.6–17.5, z 10–10.3) joins the north aisle to the office. It sits at the east end of the wall on purpose: further west, a line through it and the counter window ran 22.8 m, past the short lane's 18 m cap. The service counter (1 m, under a 2.2 m opening) stays a normal mantle. Collision checksum `58f75e53` → `d43b69f2`.
- **Dressing tags:** the truck trailer is tagged `truck`, the forklift `forklift`, the fuel tanks `machine`, the pipe `pipe` and the desk `desk`; containers and crates are dressed by material. Track I2 added `truck` to the trailer's container and to the cab, and `scaffold` to the four crane legs (see "Polish pass" below). Props are decoration only (`collide: "none"`), so collision comes only from brushes.
- **Materials:** `concrete_wet`, `concrete`, `ship_hull`, `container_red`, `container_blue`, `container_green`, `container_yellow`, `steel_grating`, `rusted_metal`, `wood`, `wood_crate`. Environment `harbor_sunset`, sun 26 degrees above the horizon and shining mostly along the lanes, so the hull's shadow covers only the hull-side strip of the quay.

## Polish pass (track I2)
Render-only. Brush boxes, ladders, spawns, lanes and bounds are unchanged; `mapPolish.test.ts` pins their checksum (`58f75e53`, `d43b69f2` since the s12 windows). `drydock.test.ts` (sightlines) passes unchanged.

- **Brush dressing** (the full tag list is in the header of `apps/client/src/render/mapDetail.ts`):
  - **Ship:** the hull brush is too thick to be a wall, so it has its own style. The face toward the quay gets a red boot-top (1.3 m), a white waterline, three rows of plates with slightly different tones, a rub rail and a gunwale, all at most 7 cm proud.
  - **Forklift:** the tall `forklift` brush is the truck (wheels, counterweight, seat, four-post overhead guard, mast) and the low one touching it is the forks, lifted and carrying a pallet whose deck is the top of the collision box. The mast faces the fork brush.
  - **Truck:** the three brushes are drawn as one vehicle: a chassis with wheels, the container, and a cab (`cab`) that faces away from the trailer.
  - **Crane:** the legs are tagged `scaffold`, so they get girts and X-bracing. Bracing now starts 2.3 m above any deck between the two posts, so it clears players on the cross-beam walkway and at both ladder heads (5.8 m to 8.2 m here).
  - `bollard` (mushroom-head mooring bollard), `reel` (cable reel on its end), `rope` (coil), `lockers`, `rack` (pallet racks full of crates in front of a dark core), `barrier` and `bund` (jersey units), `booth` (guard cabins with a window band).
- **Props (68):** a yellow safety line and two crane rails along the quay, hazard bands at the truck gate and all five warehouse doors, a yellow walkway line and a wooden office floor in the warehouse, 6 pallets, 2 pallet stacks, 6 drums (fuel depot and warehouse walls), 8 cones, 2 cable reels, 4 yard lights against the walls, and mooring lines from five quay bollards up to hawse holes in the hull.
- **Backdrop (outside the bounds, no shadows, not in the shadow-fit AABB):** the ship's bow and stern beyond both end walls, its superstructure and three rows of deck containers behind the hull, two ship-to-shore gantry cranes, six container rows and three transit sheds beyond the walls, and four tall floodlight masts. The models are generic (`ship_bow`, `ship_stern`, `ship_superstructure`, `container_row`, `gantry_crane`, `harbour_shed`, `floodlight_mast`).
- **Height:** nothing in play is taller than the hull (10 m); the yard lights are 9.8 m. The sun is low here, and anything taller would stretch the shadow camera.
- **Cost:** 38.6k triangles and 27 draw calls at `full` (19 playable meshes, 8 backdrop), 18.1k and 27 at `low` (doc 12 allows 500k and 250).
- **Picture vs collision:** mooring lines, cones and the yard lights' poles have no collision. Drums, reels and pallet stacks stand against walls or the bund, never in a lane and never within 1.5 m of a spawn.

## Rocket Launcher pickup (was the Super Shotgun until D185)
At `[-4.5, 0, 4.5]`: the yard alley beside the Yellow Stack, on the line between the crane gap and the loading door, overlooked by the stack-top platforms. The alley is 4.5 m wide, which makes this the least open of the three pickup spots; the crane gap (about `[-14, 0, 3.5]`) is more open but 14 m from the centre.

## Flamethrower pickup (s15)
At `[8.5, 0, 20.5]`: the warehouse yard by the office's back window, on the border of the medium and short lanes. It is 11 m from the nearest spawn, 21 m from the Rocket Launcher pad and 16 m from the nearest health pack, with two ways in.
