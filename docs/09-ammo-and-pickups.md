# 09 — Ammo and pickups

**Status: decided (D23, D24). Details are proposed.** You spawn with a full magazine plus 3 spare mags for your primary and your pistol. When a player dies they drop their primary. Walking over a drop of your own class gives you its ammo. Holding E on a drop of a different class swaps your primary for it for the rest of that life.

## Ammo
- Spawn loadout: primary with a full mag + 3 spare mags, pistol with a full mag + 3 spare mags. See the stat table in [08](08-weapons.md).
- **Reserve cap = 3 mags.** Pickups never put you over the cap.
- Reload: press R, or it starts by itself once the mag is empty and you aren't sprinting (D146). Reloading takes the whole reload time (no partial-reload tricks in v1). Swapping or mantling cancels it; sprinting does too, except with the SMG.
- Out of all ammo: the HUD shows "No ammo" and auto-swaps to the other weapon.

## Weapon drops
- When a player dies, their **primary** drops at the death position (snapped to the ground). It holds the mag + reserve it had at death. A primary with 0 total ammo still drops with 1 mag, so drops are always worth something.
- Each drop also carries **1 pistol mag**, which any player can take.
- Drops despawn after **30 s**. At most **12** drops exist at once, and the oldest is removed first.
- Drops are shown as the weapon model lying on the ground with a soft outline when you're within 3 m. The HUD prompt names the weapon.

## Picking up

| Situation | What happens |
|---|---|
| Drop is the **same class** as your current primary | Walk over it (1 m radius) → automatically take ammo up to the reserve cap, plus its pistol mag. The drop is removed once you've taken its ammo. If you're already full, it stays |
| Drop is a **different class** | Prompt: "Hold E — swap for SMG". Holding E for 0.3 s takes it with its ammo and drops your current primary in its place with your ammo. The swap lasts **this life only**. You respawn with your selected class |
| Any drop, pistol low | You always take the drop's pistol mag automatically when walking over it (up to the cap) |

No other ammo or health pickups exist on the maps in v1 (see the open question on health packs in [15](15-open-questions.md)).

## Server authority
Pickups are processed on the server tick: overlap check plus the interact button held for 18 ticks. The client may show the prompt immediately but only changes ammo or weapon when a snapshot confirms it.

## Super Shotgun pickup

Arena style: one Super Shotgun lies at a fixed, central spot on each map (`weaponPickups` in the map file, see [10](10-maps.md)). Stats are in [08](08-weapons.md).

- **On the map.** It is on its pad when the match starts. When someone takes it, it comes back **60 s** later (`PICKUPS.shotgun.respawnSec`), counted from the tick it was taken. A new match puts it back.
- **Taking it.** Walk over it (1 m radius, no key). It goes into the **special slot**: you keep your primary and pistol. You switch to it automatically (the normal 0.35 s swap). Key `3` selects it later, and it is part of the Q / scroll cycle (primary → pistol → shotgun).
- **Ammo.** It comes loaded with 2 shells plus 2 spare: two blasts. Nothing else gives it ammo: not class drops, not the pistol mag in a drop, not respawning.
- **Used up.** 0.6 s after the second blast the gun is removed and you switch back to your primary.
- **Already carrying one.** If you have fewer than 4 shells, walking over the pickup tops you up to 4 (into the spare shells) and takes it off the pad. If you are full, it stays where it is.
- **Death.** If you die with shells left, the shotgun drops next to your primary as its own drop, holding exactly those shells (no pistol mag). It follows the normal drop rules: 30 s despawn, counts toward the 12-drop cap. Anyone can walk over it to take it, or to top up if they already carry one (a partly emptied drop stays with what is left). An empty shotgun is not dropped. A drop has nothing to do with the map pad's timer.
- **Two players at once.** The server checks players in join order on the tick, so the one who joined first gets it.

The client shows the pad all the time (dim ring while the gun is away, bright ring and the gun turning above it while it is there). Which pads are full comes from the snapshot's pickup bitmask ([04](04-protocol.md)), so joining mid-match shows the right state. `/?offline` runs the same rules locally.
