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
