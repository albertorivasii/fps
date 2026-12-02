# 09 — Ammo and pickups

**Status: decided (D23, D24). Details are proposed.** You spawn with a full magazine plus 3 spare mags for your primary and your pistol. When a player dies they drop their primary. Walking over a drop of your own class gives you its ammo. Holding E on a drop of a different class swaps your primary for it for the rest of that life.

## Ammo
- Spawn loadout: primary with a full mag + 3 spare mags, pistol with a full mag + 3 spare mags. See the stat table in [08](08-weapons.md).
- **Reserve cap = 3 mags.** Pickups never put you over the cap.
- Reload: press R or fire an empty mag. Reloading takes the whole reload time (no partial-reload tricks in v1). Sprinting, swapping, or mantling cancels it.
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
