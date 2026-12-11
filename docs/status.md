# Status board

**Read this first after any session restart.** The manager (`game-manager`) keeps this page current. Last updated 2026-12-04.

## Where we are
**The game is playable end to end in the browser** (as of 2026-12-02, main after the N merge): join, lobby, match, combat, scoreboard, results. 374 tests green. Remaining for the MVP: browser playtest run 2 (client visuals + lag), the art pass (I, in progress), balance (Q12, recoil), a Docker build on the homelab, and deploy.

## Merged on `main`

| Track | What | Notes |
|---|---|---|
| S | Scaffold + contracts (M0) | D34–D42 |
| H | Docker, compose, proxy configs | Docker not yet test-built (no Docker on the dev machine) |
| G | Map validator + Desert Outpost | Platform share 19.5%. `pnpm map:render` previews a map |
| A | Server core: join, invite code, 60 Hz loop, 30 Hz snapshots | D43–D51 |
| C | Shared sim: Rapier movement, weapons, damage, hitboxes | D52–D61, D67 |
| B | Client render, input, `/?offline` sandbox, `/?debug=map` | D62–D66 |
| D | Combat: lag-comp hitscan, melee, kills, drops/pickups, spawn selection, stats, wired into the server | D75–D80 |
| F | UI/HUD: join, lobby, HUD, scoreboard, death, results, settings, scope (built, **not yet wired** into main.ts) | D83–D86 |
| E2 | Protocol v4 scoreboard message, server-measured ping, UI uses it | D87 |
| N | Client netcode: prediction/reconcile, interpolation, clock sync, lag sim, `?maxfps`. **Game wired end to end** (main.ts → UI) | D89–D92 |
| N2 | Bundle: shared `sideEffects:false`, entry chunk 6.5 kB gzip | D93 |
| I | Art pass: CC0 PBR textures (KTX2), desert HDRI, soldier avatars, GLB guns (23 MB assets) | D96–D98 |
| v5 | Remote shot tracers (protocol v5) | D99 |
| TTK + tuning | Measured TTK test; sniper quickscope nerf, click buffer, SMG spread, AR/SMG recoil recovery | D100–D101 |
| Polish | F-2 death panel fix; server reads the repo-root `.env`; CLIENT_DIST resolves from the repo root | D103–D104 |
| N-1 | Adaptive interpolation delay (100–200 ms) | D105 |
| C fix | Spawn above the KCC skin, grounded no-push | D82 |
| E | Match flow: phases, host, settings, spawning, scoring, results, protocol v2 Kick, DEV_AUTOSTART | D68–D74 |

## Session 4 (2026-12-03): merged on `main`, not pushed

The session-3 worktrees and `track/*` branches listed here before no longer existed and nothing from them was committed, so all of this was rebuilt from `main` by five subagents.

| Branch | What | Notes |
|---|---|---|
| `track/i2-viewmodel` | Per-weapon ADS on the sight line, procedural FP arms, iron sights for AR/SMG, kick/reload/swap/sway | D106–D109. Poses checked in browser screenshots; motion only unit-tested |
| `track/g-downtown` | Map 2 Downtown Crossroads, registered | D110, D112 |
| `track/g-drydock` | Map 3 Drydock, registered | D111, D112 |
| `track/i2-materials` | 16 material ids, `overcast_city` and `harbor_sunset`, desert sun elevation match | D113–D115 |
| `track/i2-map-polish` | Desert Outpost polish (generic, tag-driven, applies to all maps) | D116–D117 |

**Follow-up round (same day):** Drydock sky replaced and sun lowered to 20° (D119); short lanes on both new maps brought inside target with sightline tests (D120); Desert Outpost midfield connector opened and well fixed (D121); wall-facing spawns re-aimed (D122).

**Third round (same day):** props, backdrops and brush styles for Downtown and Drydock (D127–D128); texture reload on preset change (D124); avatar crouch pose and gun in hand (D125–D126).

**State:** 613 tests pass; typecheck, ESLint, Prettier and build green on Windows. All three maps were checked in the offline sandbox in headless Chrome (low preset) with no console errors. A real-socket match ran on Downtown and on Drydock with three Node clients and one headless browser client: HUD, timer, 0 prediction corrections, ~30 Hz snapshots.

**Open:**
- No human has played the new maps or judged feel. Viewmodel kick, reload dip and swap lower/raise were seen in slow motion (`?slow=0.08`) and look right; amounts are untuned by feel. Avatar crouch-walk and the sniper/SMG/pistol holds are checked numerically only.
- Texture reload on preset change was tried in the sandbox (Low → Medium → High → Low, no untextured frame, no errors); GPU memory after the swap was not measured.
- Prop tints were checked in the browser (planter, dumpster, hull waterline, skyline windows all read correctly on Low); the planter greenery is muted.
- **Push blocked:** `git push origin main` returns 403 (the local GitHub account has no write access to the remote).
- Docker build still never run (no Docker on the dev machine).
- Agent worktrees remain under `.claude/worktrees/` and can be removed.

## Session 5 (2026-12-03): map look pass, uncommitted on `main`

Goal from the user: maps that look "not quite AAA, but not CS 1.6", on an average laptop (integrated GPU).

| What | Notes |
|---|---|
| Post-processing on Medium/High: half-res SSAO from scene depth, grade, vignette, SMAA, bloom on High | D129. Low unchanged |
| Surface shader layer: variation, anti-tiling, streaks, plaster patches, puddles | D130 |
| Ground scatter: pebbles, weeds, litter | D131. Full detail only |
| Desert fog/mesas, warm bounce, faded containers | D132 |
| Perf: avatar and gun models merged (9 → 1 and 3–5 → 1 meshes), avatars culled again | D133. 350–405 → 70–99 draws in the sandbox, about −0.7 ms |

**State:** 635 tests pass; typecheck, lint and build green (macOS). All three maps checked in the offline sandbox (headless Chrome, Metal, 1280×720 and 1920×1080, Medium and High). Cost on an Apple M5 at 1080p: Medium 2.4 → 2.6–2.9 ms a frame; Low untouched.

**Open:**
- Not measured on an integrated-GPU laptop yet; if Medium is too heavy there, drop SSAO to High only (one line in `presets.ts`).
- Next perf candidate: the sun's shadow map redraws the whole static map every frame; caching the static part and redrawing only players would cut the shadow pass on integrated GPUs.
- Puddles reflect the blurred sky only (no screen-space reflections, by design for the laptop target).

## Session 6 (2026-12-04): playtest feedback round, merged on `main`, not pushed

Five items from the user's playtest, done by four subagents in worktrees.

| Branch | What | Notes |
|---|---|---|
| `track/s5-skybox` | Sky no longer moves when the camera moves | D135. Root cause: dome re-centred one frame late |
| `track/s5-accuracy` | Camera shows recoil; AR/SMG tight when aimed, no movement penalty or bloom | D136–D137. Hit-share bands pinned by `combat/accuracy.test.ts` |
| `track/s5-movement` | Turns brake the old direction, strafe ×0.85, back ×0.80, air control 0.1, reversal and landing costs; shields 50 | D138–D139 |
| `track/s5-super-shotgun` | Super Shotgun map pickup (90 s), third weapon slot, protocol v6 | D140–D143 |

**State:** 766 tests pass; typecheck, lint and both builds green on Windows. Browser (headless, Low): the sky and the shotgun hip pose render. The shotgun's aimed pose was fixed after the first check (`track/s5-shotgun-fix`: eye moved back over the stock wrist, 10.4% of the screen) and the pickup pad was seen in both states; sandbox flag `?at=x,y,z,yawDeg[,pitchDeg]` gained the optional pitch. **Open:** not seen in a browser: the sky while moving, the shotgun reload animation, pellet tracers, the remote hold and the dropped gun. None of the feel changes (movement, recoil view, shotgun) have been played by a human.

**Knobs if the playtest disagrees:** `MOVEMENT.reversalSlow` (0.25–0.4), `airControl`, `strafeSpeedMult`; AR/SMG `recoilKickDeg` (next step 0.24 / 0.20: with 150 HP an uncontrolled AR still gets a first body kill to about 30 m); sniper `recoilKickDeg` (4° is now visible in the scope).

## Session 7 (2026-12-04): sound, voice, colors, merged on `main`, not pushed

User goal: footsteps, gun and reload sounds; push-to-talk voice chat; choose your color (unique). Three subagents in worktrees, merged together through `track/s7-integration`.

| Branch | What | Notes |
|---|---|---|
| `track/s7-colors` | Color picker (lobby, Esc menu while dead), server-enforced unique colors, 8-color palette | D148 |
| `track/s7-sfx` | Synthesized gunshots, reloads, footsteps, melee whoosh; master/effects volume | D149–D150 |
| `track/s7-voice` | WebRTC P2P voice, push-to-talk on T, open mic option, per-player mute, `ICE_SERVERS` env | D151–D152 |

Protocol v7 covers colors and voice together (D153). **State:** 858 tests pass; typecheck, lint and build green (macOS). **Open:** nothing heard or seen in a browser yet: sound quality and loudness, real two-browser voice (STUN-only may fail behind strict NAT; add TURN via `ICE_SERVERS`), the swatch picker and how the two new colors read on the maps. Remote melee has no sound (needs a protocol bit).

## Session 8 (2026-12-07): text chat, radar, bigger kill feed, merged and pushed

User goal: replace voice chat with a basic text chat (no history), bigger kill feed, radar showing firing enemies. Two subagents in worktrees.

| Branch | What | Notes |
|---|---|---|
| `track/s8-chat` | Voice chat removed (client, relay, `ICE_SERVERS`, 16 KB frames); text chat, Enter to type, protocol v8 | D154 |
| `track/s8-hud` | Radar (top-left, enemies ping for 2 s when they fire, 40 m); kill feed 18 px, 6 kills × 6 s | D155–D156 |

**Open:** neither the chat box (pointer-lock handoff) nor the radar/killfeed has been seen in a browser yet; preview scenes `?scene=killfeed` and `?scene=radar` exist.

## Session 9 (2026-12-07): controller, slide, gun tuning, merged and pushed

User goal: gamepad support, sliding, AR/SMG 2 fewer bullets to kill, Super Shotgun buff with visible spread, and the missing radar.

| Branch | What | Notes |
|---|---|---|
| `track/s9-gamepad` | Gamepad API, CoD-like layout, controller settings | D164–D165 |
| `track/s9-slide` | Slide in the shared sim, protocol v9, camera kick, scrape sound | D158–D160 |
| `track/s9-weapons` | AR 50 / SMG 40 damage; shotgun 20×18, 10 m full damage; per-pellet streaks | D161–D163 |
| manager | `server.yml` up forces a new ECS deployment (radar was missing because of the old pinned image) | D157 |

**Open:** nothing seen in a browser or on a real controller yet; feel numbers (stick speed, slide) untuned by play.

## Session 10 (2026-12-07): throwables, window vault, pad binds, tuning, merged and pushed

User goal: sticky grenade, throwing knife, faster slide, mantle through windows, custom gamepad binds, sniper one-shot only from the bottom of the chest up. Four subagents in worktrees, merged through `track/s12-integration`.

| Branch | What | Notes |
|---|---|---|
| `track/s12-throwables` | Sticky grenade + throwing knife, server-simulated projectiles, protocol v11 | D176–D179 |
| `track/s12-window-mantle` | Vault through thin windows; Drydock gets two windows | D173–D174 |
| `track/s12-pad-binds` | Rebindable controller buttons in settings | D175 |
| `track/s12-tuning` | Slide peak 11 m/s (~11 m); sniper chest line | D171–D172 |

**State:** 1040 tests pass; typecheck, lint, build green (macOS). **Open:** nothing seen in a browser yet (grenade/knife meshes, explosion, vault camera, rebind UI); the `?offline` sandbox doesn't simulate projectiles; no remote throw or vault animation.

## Session 11 (2026-12-07): aim assist, shotgun class + rocket launcher, damage numbers — MR open, not merged

User goal: controller aim assist (modest), Super Shotgun as a spawn class with 4 spare mags, Rocket Launcher as the map pickup, damage numbers on hit markers. Three subagents in worktrees, combined on `track/s13-integration`, opened as a Gitea PR; **don't merge until the user says**.

| Branch | What | Notes |
|---|---|---|
| `track/s13-aim-assist` | Pad slowdown + tracking, toggle and strength | D180–D181 |
| `track/s13-weapons` | Shotgun class, rocket launcher pickup, protocol v12 | D184–D186 |
| `track/s13-damage-numbers` | Damage numbers beside the hit marker | D182–D183 |

**State:** 1108 tests pass; typecheck, lint, build green (macOS). **Open:** nothing seen in a browser or on a real pad; aim assist strength untuned by play; the offline sandbox doesn't simulate rockets.

## Session 12 (2026-12-09): revolver, jetpack, slide-jump, aim while moving, rocket fix, desert gate — merged and pushed

User goal: Revolver as a choosable secondary (no ADS, one shot anywhere on the body, hard to hit); stronger rocket (toe hits didn't kill); keep momentum jumping out of a slide; short-burst jetpack, accurate while flying; sprint-jump and aim while jumping and sprinting. Added mid-goal: leave Desert Outpost's back gate ajar. Two subagents in worktrees plus two manager branches.

| Branch | What | Notes |
|---|---|---|
| `track/s17-revolver` | Revolver, secondary picker, protocol v15 | D204–D206, D211 |
| `track/s17-movement` | Slide-jump momentum, jetpack, air accuracy, aimed sprint, protocol v15 | D206–D212 |
| `track/s17-rocket` | Splash to the body surface, 175 within 2 m, step/floor LOS | D202 |
| `track/s17-desert-gate` | Back gate ajar, 1.85 m gap | D203 |

**State:** 1309 tests pass; typecheck, lint, build green (macOS). **Open:** nothing seen in a browser yet (revolver model, jet plume, fuel bar, gate leaf); jetpack and revolver feel untuned by play; the 35% landing cost still applies after a slide-jump.

## Session 13 (2026-12-10): BO3 jetpack hold, flamethrower fix, s19 tuning + shotgun fling — merged and pushed

PR #2 (jetpack jump-then-hold, D213; flamethrower own stream + 360/s flame, 12 afterburn, D214–D215) merged on the user's word. Then the s19 goal: rocket reload 1.6 s (D217), sniper ADS 0.32 s (D218), aim and fire while jetpacking (D219), and a client-only ragdoll-like fling for Super Shotgun kills (`track/s19-shotgun-ragdoll`, D216).

**State:** 1345 tests pass; typecheck, lint, build green (macOS). **Open:** the fling, own flame stream and jet loop not yet seen in a browser.

## Next up
1. Merge E → D → N → F as each reports, with typecheck, test, lint and build green before every push.
2. **Integration playtest:** 2–6 browser tabs on Desert Outpost, a full match from lobby to results.
3. Tuning: recoil first (D57), then the sniper one-shot (Q12).
4. (I) Art pass on Desert Outpost, a real Docker build on the homelab, then deploy at game.domain.com → **MVP**.

## Session history
- **Session 1 (2026-12-01):** design docs; phase 1 run by subagents (S, H, G); phase 2 run by peer sessions `work-game-6b` (C), `work-game-0e` (A, E) and `work-game-66` (B, N).
- **Session 3 (2026-12-02):** all three workers hit their usage limits and came back with their context intact (same roster). The roll call was done before assigning, per the restart rule.
- **Session 2 (2026-12-02):** the peer sessions came back renamed `worker-node-1/2/3` (ex-66, ex-6b, ex-0e) with their context intact. The first assignments were wrong and were corrected with a single final roster.

## How to resume after a restart
- **Manager:** ask each worker session what it was previously before assigning. Then read this page and run `git worktree list` and `git log main..track/<x>` for each in-progress branch. Look for uncommitted work in each worktree, then re-brief the workers using `workstreams.md`.
- **Workers:** read `CLAUDE.md`, this page, then your track in `workstreams.md`. Your worktree may contain uncommitted work from a previous session: review it before starting over.

## Session 14 (2026-12-11): jetpack wall climb, bigger shotgun fling, AR/SMG recoil archetypes — merged and pushed

s20: the jetpack keeps climbing when you fly into a wall (D220). s21: the Super Shotgun kill fling roughly doubles (8.8 m point blank, apex 1.2 m, harder limb flail, bigger own death-camera shove; D221). AR and SMG recoil re-tuned to their archetypes (D222): the AR climbs hardest with a learnable right-then-left sway; the SMG kicks less per shot but shakes at random, so it falls off at range. Accuracy and TTK tables in doc 08 re-measured.

s22 (user: no random movement, a skill gap): AR and SMG recoil is now a fixed, learnable pattern; the SMG's random shake became a fast zig-zag (D223).

**Open:** the new fling and recoil not yet felt in a browser.
