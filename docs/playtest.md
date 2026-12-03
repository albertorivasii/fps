# Playtest checklist (v1 MVP)

Run this at each milestone merge and before deploying. The checklist was drafted by `worker-node-3` and is kept by the manager.

**Automated coverage:** `apps/server/src/match/playtest.test.ts` (in `pnpm test`) plays a full match in Node with real Combat on test-box: host-only start, hit/damaged/kill events, scoreboard, respawn, join in progress, score limit, MatchEnd stats, results → lobby, and rematch. Those server-side sections don't need a browser. **Browser runs only need the client visuals:** hit marker and damage-arc rendering, death screen, Tab scoreboard, results screen, settings, and the `?lag` feel.

**Setup:** run `pnpm dev`, then open two tabs (A and B) at http://localhost:5173. Repeat the whole run with `?lag=100&jitter=20` on both tabs. To fill the room, use `corepack pnpm --filter @game/server exec tsx scripts/loadtest.ts --url ws://localhost:8080/ws --code <INVITE_CODE>`. For solo checks, set `MIN_PLAYERS_TO_START=1` and `DEV_AUTOSTART=1` (D74).

## Join (doc 06)
- [ ] A wrong invite code shows an inline error, and the form stays usable.
- [ ] An empty or invalid nickname is rejected with a clear message.
- [ ] A duplicate nickname gets a `#2` suffix (D46). It is not rejected.
- [ ] A 7th player (MAX_PLAYERS=6) sees "full".
- [ ] After a reload, the nickname is remembered and the invite code is not.

## Lobby
- [ ] The first player gets the crown. Only the host sees enabled map/score/time selects, Start Match, and Kick.
- [ ] Settings changes and class picks reach the other tab within about 1 s.
- [ ] Kick: the kicked tab lands on Join with "You were kicked by the host."
- [ ] When the host leaves, the crown moves to the longest-connected player.

## Countdown → playing
- [ ] Both tabs show 3-2-1, and nobody can move during it.
- [ ] Everyone spawns with the "Protected" badge. It goes away after its duration or on the first shot.
- [ ] Clicking the canvas locks the pointer. Esc opens the menu while the match keeps running. Resume locks the pointer again.

## Combat and HUD
- [ ] The crosshair widens when you move or fire. The sniper scope overlay appears at full ADS.
- [ ] Hit markers show only for confirmed hits: white for body, red for head, a large X for a kill.
- [ ] The victim sees a damage arc pointing at the shooter. Turn around and check the arc rotates correctly.
- [ ] Shields drain before health. Low health shows red.
- [ ] Ammo counts down, "Reloading…" appears during a reload, and the pistol ammo shows under the primary.
- [ ] The kill feed shows killer, weapon, victim and a headshot mark. Your own kills are highlighted. Entries fade after about 5 s.
- [ ] Next to a dropped weapon of a different class, "Hold E — swap for …" appears and the swap works.

## Death and respawn
- [ ] The death screen shows "Killed by X (weapon)" and a countdown of about 2 s.
- [ ] Keys 1/2/3 or a click change the class for the next life, and you respawn with that class.

## Scoreboard (D87)
- [ ] Holding Tab shows the scoreboard and hides the crosshair.
- [ ] Kills and deaths update right after each kill. Damage updates about once a second.
- [ ] Ping shows "—" briefly, then a value. With ?lag=100 the ping is NOT inflated, because the browser answers control pings itself.
- [ ] A 3rd tab joining mid-match sees the current scores right away and spawns within about 2 s of picking a class.
- [ ] The match bar shows time left, your kills, the leader's kills, and the limit.

## Match end and results
- [ ] With a low score limit, the match ends for everyone at the same moment.
- [ ] The time limit ends the match. So does dropping below 2 players.
- [ ] Results show the title ("You win!" / the winner / a shared win), the ranked table, and "(left)" for players who left.
- [ ] After about 20 s both tabs return to the lobby, and a new match can start.

## Settings (Esc → Settings, or the lobby Settings button)
- [ ] Sensitivity, ADS multiplier, invert Y, FOV, ADS/crouch hold or toggle, graphics preset, and show FPS/ping all apply immediately and survive a reload.
- [ ] Rebinding works, and the old action loses the key. Esc cancels a capture.

## Network robustness
- [ ] With ?lag=100&jitter=20, movement feels responsive (prediction), remote players move smoothly, and nothing rubber-bands while standing still.
- [ ] Closing a tab mid-match: the others see the leave, and the match continues or ends correctly.
- [ ] Restarting the server: the client shows the disconnect reason on Join.

## Out of scope for v1
- Audio (D33).

## Run log
| Date | Build (main) | Who | Result | Issues |
|---|---|---|---|---|
| 2026-12-02 | N branch a761475 (pre-merge) | worker-node-3, run 1 (no lag, 2 headless tabs) | Partial: **PASS** join (dup nick → `#2`), lobby (crown, host-only controls, sync, kick), countdown and spawn (HUD, ammo, remote visible, 0 corrections), scoreboard ping. **NOT TESTED:** combat, death, results, lag run (the automated bots couldn't get line of sight). Run was stopped early because of the CPU spike (D88) | **BUG F-1:** a wrong invite code showed the raw `bad_code`, because the disconnect reason overwrote the friendly message. **Fixed** (merged 2026-12-02, with a regression test) |
| 2026-12-02 | main 3261056 | worker-node-3, Node playtest | **PASS** (automated, 3 runs in a row): server-side countdown→playing, combat events, death/respawn, scoreboard, join in progress, match end, results, rematch | Note for test writers: recoil only recovers while the server processes inputs, so scripted tests must send inputs every tick |
| 2026-12-02 | main ece3fab (built) | worker-node-3, browser run 2 (2 tabs 640x360 low/20 fps; tab B lag 100±20) | **PASS:** settings, hit markers, damage arcs, kill feed, death screen + class pick (respawned with the picked SMG), art (tinted avatars, death pose, viewmodels, textures), lag feel (ping ~110 ms, 1 correction of 4.5 mm). **Probable pass:** remote tracers. **Inconclusive** (harness, not the game): Tab scoreboard. **Not reached:** results (the bots' aim was too poor; covered by the Node test). No page errors | **F-2:** the death-screen class buttons were clipped at 360 px height. **Fixed** (anchored to the bottom; verified at 640x360 and 1920x1080). **N-1:** one `EXTRAP` frame under jitter (interpolation briefly ran past the newest snapshot), assigned to worker-node-1 |
