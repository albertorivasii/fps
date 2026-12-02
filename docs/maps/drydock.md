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
