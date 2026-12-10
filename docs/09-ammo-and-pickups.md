# 09 — Ammo and pickups

**Status: decided (D23, D24). Details are proposed.** You spawn with a full magazine plus 3 spare mags for your primary and your secondary (the Pistol, or since s17 the Revolver). When a player dies they drop their primary. Walking over a drop of your own class gives you its ammo. Holding E on a drop of a different class swaps your primary for it for the rest of that life.

## Ammo
- Spawn loadout: primary with a full mag + 3 spare mags, secondary with a full mag + 3 spare mags (Pistol 12 + 36; Revolver 6 + 18, s17). The **Super Shotgun class** (s13) spawns with 5 spare mags instead: 2 shells loaded + 10 reserve = 12 single-shell blasts (D188). See the stat table in [08](08-weapons.md).
- **Reserve cap = 3 mags**, or the gun's spare mags at spawn when that is more (Super Shotgun: 4 mags = 8 shells; `reserveCapRounds`). Pickups never put you over the cap. A Super Shotgun drop refills a shotgun player like any same-class drop, and drops (and is swapped for with hold E) like any primary; an empty one still drops with 1 mag (2 shells).
- Reload: press R, or it starts by itself once the mag is empty and you aren't sprinting (D146). Reloading takes the whole reload time (no partial-reload tricks in v1). Swapping or mantling cancels it; sprinting does too, except with the SMG.
- Out of all ammo: the HUD shows "No ammo" and auto-swaps to the other weapon.

## Weapon drops
- When a player dies, their **primary** drops at the death position (snapped to the ground). It holds the mag + reserve it had at death. A primary with 0 total ammo still drops with 1 mag, so drops are always worth something.
- Each drop also carries **1 secondary mag**, which any player can take: 12 rounds for a Pistol carrier, or one revolver mag (6 rounds) for a Revolver carrier (s17; the drop stores it as 12 pistol rounds and converts by magazine size, so a partly taken mag converts proportionally). The secondary itself is never dropped.
- Drops despawn after **30 s**. At most **12** drops exist at once, and the oldest is removed first.
- Drops are shown as the weapon model lying on the ground with a soft outline when you're within 3 m. The HUD prompt names the weapon.

## Picking up

| Situation | What happens |
|---|---|
| Drop is the **same class** as your current primary | Walk over it (1 m radius) → automatically take ammo up to the reserve cap, plus its pistol mag. The drop is removed once you've taken its ammo. If you're already full, it stays |
| Drop is a **different class** | Prompt: "Hold E — swap for SMG". Holding E for 0.3 s takes it with its ammo and drops your current primary in its place with your ammo. The swap lasts **this life only**. You respawn with your selected class |
| Any drop, secondary low | You always take the drop's secondary mag automatically when walking over it (up to the cap: Pistol 36, Revolver 18) |

No other ammo or health pickups exist on the maps in v1 (see the open question on health packs in [15](15-open-questions.md)).

**Throwables** (one sticky grenade and one throwing knife per life, see [08](08-weapons.md)) are never resupplied by drops or pickups. The only way to get one back is to walk up to your own knife stuck in the map.

## Server authority
Pickups are processed on the server tick: overlap check plus the interact button held for 18 ticks. The client may show the prompt immediately but only changes ammo or weapon when a snapshot confirms it.

## Rocket Launcher pickup

Arena style: one Rocket Launcher lies at a fixed, central spot on each map (`weaponPickups` in the map file, see [10](10-maps.md); the same spots the Super Shotgun used before it became a class in s13). Stats are in [08](08-weapons.md).

- **On the map.** It is on its pad when the match starts. When someone takes it, it comes back **60 s** later (`PICKUPS.rocket.respawnSec`), counted from the tick it was taken. A new match puts it back.
- **Taking it.** Walk over it (1 m radius, no key). It goes into the **special slot**: you keep your primary and pistol. You switch to it automatically (the normal 0.35 s swap). Key `3` selects it later, and it is part of the Q / scroll cycle (primary → pistol → launcher).
- **Ammo.** It comes with 1 rocket loaded plus 2 spare: three rockets, a 1.6 s reload between them (s19, was 2.5 s). Nothing else gives it ammo: not class drops, not the pistol mag in a drop, not respawning.
- **Used up.** 1 s (its fire interval) after the last rocket the launcher is removed and you switch back to your primary.
- **Already carrying one.** If you have fewer than 3 rockets, walking over the pickup tops you up to 3 (into the spare rockets) and takes it off the pad. If you are full, it stays where it is.
- **Death.** If you die with rockets left, the launcher drops next to your primary as its own drop, holding exactly those rockets (no pistol mag). It follows the normal drop rules: 30 s despawn, counts toward the 12-drop cap. Anyone can walk over it to take it, or to top up if they already carry one (a partly emptied drop stays with what is left). An empty launcher is not dropped. A drop has nothing to do with the map pad's timer.
- **Two players at once.** The server checks players in join order on the tick, so the one who joined first gets it.

## Flamethrower pickup (s15)

Each map also has one Flamethrower pad (the second `weaponPickups` entry), placed toward the short lane where its 8 m flame is useful. Stats are in [08](08-weapons.md).

- **On the map.** Same as the launcher: on its pad at match start, back **60 s** after it was taken (`PICKUPS.flamethrower.respawnSec`), walk over to take (1 m radius). A pad is at least **8 m** from every spawn and **10 m** from the other weapon pad (the validator checks both).
- **One special at a time.** The flamethrower and the launcher share the special slot. Walking over the other special (pad or drop) **replaces** what you carry: the old one is gone, not dropped, and you switch to the new one. Walking over the same special tops it up (fuel back to 100, rockets back to 3) and takes it; if you are full it stays.
- **Fuel.** 100 per pickup, nothing else refills it. When it reaches 0 the flamethrower is removed and you switch back to your primary.
- **Death.** With fuel left it drops like the launcher (its own drop, holding exactly that fuel, 30 s despawn, part of the 12-drop cap); an empty one is not dropped.

The client shows the pad all the time (dim ring while the launcher is away, bright ring and the launcher turning above it while it is there). Which pads are full comes from the snapshot's pickup bitmask ([04](04-protocol.md)), so joining mid-match shows the right state. `/?offline` runs the same rules locally.

## Health packs (D169)
Health never regenerates (only the shield does), so health packs are the way to get it back before a respawn.

- **Where:** `healthPacks` in the map file, at most 8 per map (`HEALTH_PACKS.maxPerMap`). Each map has three, one per lane, at least 5 m from every spawn and 10 m from each weapon pad; the validator checks surface, standing room and reachability like a weapon pickup.

| Map | Long | Medium | Short |
|---|---|---|---|
| Desert Outpost | (-23.5, -1.5, 2.5) | (-6.5, 0, -7) | (23.5, 0, 0) |
| Downtown Crossroads | (-19.5, 0, 17.5) | (-6.5, 0, -2.5) | (11, 0, 0) |
| Drydock | (-24, 0, 0) | (5, 0, -1.5) | (23.5, 0, 16) |

- **Taking one:** walk over it (same radius as weapon pickups). +50 health (`HEALTH_PACKS.heal`), capped at 100; the shield is left to regenerate. A player at full health leaves it there.
- **Respawn:** back 30 s after it's taken (`respawnSec`), and all are back at match start.
- **Wire:** bits 8..15 of the snapshot pickup mask (protocol v10, [04](04-protocol.md)).
- **Look and sound:** a white med kit with a red cross floating and turning over a pad with a red ring (dim while it's gone); a short rising two-note chime when you pick one up (your own pickups only).
