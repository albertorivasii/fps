# 10 — Maps

**Status: decided (D25, D26, D28). Format and sizes are proposed (D27).** v1 ships 3 maps, each with 3 lanes: one built for sniper range, one for AR range, and one for SMG range. Maps are mostly ground level, with about 25% second-floor platforms reached by ladders. Each map is a JSON file of boxes, ladders, and spawns, so agents can build, validate, and play-test maps without a 3D editor.

## Layout rules (every map)

| Rule | Value |
|---|---|
| Playable area | about 55 × 70 m |
| Lanes | 3 lanes running the long axis: **Long** (sightlines 50–70 m), **Medium** (20–40 m), **Short** (≤ 15 m, corners and doors) |
| Cross-connectors | 3–4 paths linking adjacent lanes: one near each end, plus 1–2 in the middle |
| Vertical | About 75% of the walkable area is ground. About 25% is platforms at **3.5 m**, each with **≥ 2 ways up** (ladder + ladder, or ladder + mantle-able crates) |
| Dead ends | none. Every room has ≥ 2 exits |
| Cover spacing | Something to duck behind every 8–12 m in the Medium and Long lanes |
| Ladders | Long enough to reach the 3.5 m platforms. Each platform has a ladder on at least one end |
| Mantle ledges | Crates, walls, and windows at 0.9–1.4 m to give alternate routes |
| Windows | Sill 0.6–1.2 m, opening 0.8–1.4 m tall and ≥ 0.8 m wide, wall ≤ 0.6 m deep, floor on both sides: players vault through them ([07](07-player.md), window vault). A window is just boxes: sill + lintel + wall pieces either side. `maps/windows.test.ts` lists every window and checks it is vaultable both ways |
| Pacing check | Walk time between the two farthest spawns is ≤ 12 s at run speed. With 3 players, contact should happen every ~5 s |

## Spawns
- 12–16 spawn points per map, spread across all 3 lanes and both ends.
- **Selection:** score each spawn by its distance to the nearest living enemy, reject spawns in an enemy's line of sight (eye-to-eye raycast), and pick randomly among the best 3. Never spawn within 10 m of an enemy if any other spawn is possible.
- Spawn protection: see [06](06-lobby-and-match.md).

## Map data format (`packages/shared/src/maps/<id>.json`)

```jsonc
{
  "id": "desert-outpost",
  "name": "Desert Outpost",
  "bounds": { "min": [-28, 0, -35], "max": [28, 20, 35] },   // x = width, z = length, y = up
  "environment": { "hdri": "desert_noon", "sun": { "dir": [-0.4, -1, -0.3], "intensity": 3.0 }, "fog": { "color": "#d8c3a0", "near": 60, "far": 140 } },
  "brushes": [                                   // solid boxes: collision + rendering
    { "min": [-2, 0, -2], "max": [2, 3.5, 2], "material": "adobe_wall", "tags": ["platform"] }
  ],
  "ramps":   [ { "from": [0,0,0], "to": [0,3.5,6], "width": 2, "material": "concrete" } ],
  "ladders": [ { "base": [4, 0, 1.9], "height": 3.5, "facing": "-z" } ],
  "props":   [ { "model": "barrel", "pos": [3,0,5], "yaw": 30, "collide": "box" } ],   // optional art
  "spawns":  [ { "pos": [-20, 0, -30], "yaw": 0, "lane": "long" } ],
  "lanes":   { "long": "x<-10", "medium": "-10<=x<=10", "short": "x>10" },              // documentation and tooling
  "weaponPickups": [ { "weapon": "rocket", "pos": [0, 0, 10] },
                     { "weapon": "flamethrower", "pos": [23.5, 0, -26.5] } ]           // optional: map weapon pickups (doc 09)
}
```

- `brushes` are the source of truth for collision. Art meshes (glTF) may be added later on top, but collision stays brush-based.
- A **map validator** in `packages/shared/src/maps/validate.ts` checks: every spawn is on the ground and not inside a brush, every platform is reachable (ladder or ≤ 1.6 m mantle step), the bounds are closed, there are ≥ 12 spawns, and the lane tags are present.
- A **top-down debug view** (`/?debug=map`) renders brushes in 2D with lanes colored, so you can check layouts without playing.
- `weaponPickups` (optional) lists the map's weapon pickups; `pos` is the point on the ground under the item. The validator checks each one: a known weapon, inside the bounds, standing on a walkable surface, room for a standing player (not inside a brush), at least **8 m** from every player spawn, at least **10 m** from every other weapon pickup (s15), reachable on foot from the spawns, and at most 8 per map. The weapon must be a special (`rocket` or `flamethrower`). The pickup bitmask in the snapshot uses one bit per pad in list order. Every shipped map has a Rocket Launcher pad first and a Flamethrower pad second. They are not part of collision, so the collision checksums don't change.

## The three maps
- [Desert Outpost](maps/desert-outpost.md): sun-baked oil outpost. MVP map.
- [Downtown Crossroads](maps/downtown-crossroads.md): a ruined city intersection.
- [Drydock](maps/drydock.md): a container port at dusk.
