import { describe, expect, it } from 'vitest';
import { HEALTH, PLAYER_COLORS } from '@game/shared';
import type { LobbyStateData, ServerJsonMessage } from '@game/shared';
import {
  KILL_FEED_KEEP,
  KILL_FEED_MAX,
  KILL_FEED_MS,
  applyDisconnect,
  applyMessage,
  barPercent,
  buildView,
  crosshairGapPx,
  colorSwatches,
  damageArcCssDeg,
  initialState,
  preferredColorRequest,
  preferredSecondaryRequest,
  prune,
  specialAmmoText,
} from './model';
import type { UiState } from './model';
import type { LocalFrame } from './types';

const opts = { viewportWidth: 1920, showFps: true, showPing: true };
const lobby = (over: Partial<LobbyStateData> = {}): LobbyStateData => ({
  phase: 'lobby',
  hostId: 1,
  players: [
    { id: 1, nickname: 'Ace', cls: 'ar', color: 0 },
    { id: 2, nickname: 'Bo', cls: 'sniper', color: 1 },
  ],
  settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
  ...over,
});
const frame = (over: Partial<LocalFrame> = {}): LocalFrame => ({
  serverTick: 1000,
  pingMs: 42.4,
  fps: 143.6,
  alive: true,
  health: 73.2,
  shield: 0,
  weapon: 'ar',
  cls: 'ar',
  mag: 24,
  reserve: 90,
  pistolMag: 12,
  pistolReserve: 36,
  adsT: 0,
  spreadDeg: 1,
  hfovDeg: 90,
  yaw: 0,
  spawnProtected: false,
  reloading: false,
  interactPrompt: null,
  ...over,
});

function joined(me = 1, over: Partial<LobbyStateData> = {}): UiState {
  const s = initialState();
  s.connection = 'connecting';
  applyMessage(
    s,
    {
      t: 'welcome',
      playerId: me,
      tickRate: 60,
      snapshotRate: 30,
      serverTick: 0,
      lobby: lobby(over),
    },
    0,
  );
  return s;
}

function playing(me = 1): UiState {
  const s = joined(me);
  const msgs: ServerJsonMessage[] = [
    {
      t: 'matchStart',
      map: 'desert-outpost',
      settings: lobby().settings,
      startTick: 600,
      endsAtTick: 600 + 36000,
    },
    { t: 'lobbyState', ...lobby({ phase: 'playing' }) },
  ];
  for (const m of msgs) applyMessage(s, m, 0);
  s.frame = frame();
  return s;
}

const kill = (killerId: number, victimId: number, headshot = false): ServerJsonMessage => ({
  t: 'event',
  kind: 'kill',
  killerId,
  victimId,
  weapon: 'ar',
  headshot,
});

describe('screens', () => {
  it('join -> lobby on welcome; rejected shows the doc 06 error', () => {
    const s = initialState();
    expect(buildView(s, 0, opts).screen).toBe('join');
    applyMessage(s, { t: 'joinRejected', reason: 'full' }, 0);
    expect(buildView(s, 0, opts).joinError).toMatch(/full \(6\/6\)/);
    applyMessage(
      s,
      { t: 'welcome', playerId: 2, tickRate: 60, snapshotRate: 30, serverTick: 0, lobby: lobby() },
      0,
    );
    const v = buildView(s, 0, opts);
    expect(v.screen).toBe('lobby');
    expect(v.joinError).toBeNull();
    expect(v.lobby.isHost).toBe(false);
    expect(v.lobby.players.find((p) => p.host)?.nickname).toBe('Ace');
    expect(v.lobby.myClass).toBe('sniper');
    expect(v.wantsPointerLock).toBe(false);
  });

  it('host sees host controls; hostChanged moves them', () => {
    const s = joined(2);
    applyMessage(s, { t: 'event', kind: 'hostChanged', hostId: 2 }, 0);
    expect(buildView(s, 0, opts).lobby.isHost).toBe(true);
  });

  it('countdown shows 3..1 from the server tick', () => {
    const s = joined();
    applyMessage(
      s,
      { t: 'matchStart', map: 'x', settings: lobby().settings, startTick: 180, endsAtTick: 36180 },
      0,
    );
    applyMessage(s, { t: 'lobbyState', ...lobby({ phase: 'countdown' }) }, 0);
    s.frame = frame({ serverTick: 0, alive: false });
    expect(buildView(s, 0, opts).countdown).toBe('3');
    s.frame = frame({ serverTick: 121, alive: false });
    expect(buildView(s, 0, opts).countdown).toBe('1');
    expect(buildView(s, 0, opts).screen).toBe('game');
    expect(buildView(s, 0, opts).wantsPointerLock).toBe(true);
  });

  it('results replace the game, then back to lobby', () => {
    const s = playing();
    applyMessage(
      s,
      {
        t: 'matchEnd',
        winnerIds: [2],
        stats: [
          {
            id: 2,
            nickname: 'Bo',
            kills: 20,
            deaths: 1,
            kd: 20,
            damageDealt: 4100.4,
            headshots: 9,
            shotsFired: 300,
            shotsHit: 150,
            accuracy: 0.5,
            left: false,
          },
          {
            id: 1,
            nickname: 'Ace',
            kills: 1,
            deaths: 20,
            kd: 0.05,
            damageDealt: 300,
            headshots: 0,
            shotsFired: 10,
            shotsHit: 1,
            accuracy: 0.1,
            left: true,
          },
        ],
      },
      0,
    );
    applyMessage(s, { t: 'lobbyState', ...lobby({ phase: 'results' }) }, 0);
    const v = buildView(s, 0, opts);
    expect(v.screen).toBe('results');
    expect(v.results?.title).toBe('Bo wins');
    expect(v.results?.rows[0]).toMatchObject({
      rank: 1,
      nickname: 'Bo',
      winner: true,
      kd: '20.00',
      damage: 4100,
      accuracy: '50%',
    });
    expect(v.results?.rows[1]).toMatchObject({ me: true, left: true });
    applyMessage(s, { t: 'lobbyState', ...lobby({ phase: 'lobby' }) }, 0);
    expect(buildView(s, 0, opts).screen).toBe('lobby');
  });

  it('shared win and own win titles', () => {
    const s = playing();
    const st = (id: number, nickname: string) => ({
      id,
      nickname,
      kills: 5,
      deaths: 0,
      kd: 5,
      damageDealt: 0,
      headshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      accuracy: 0,
      left: false,
    });
    applyMessage(s, { t: 'matchEnd', winnerIds: [1, 2], stats: [st(1, 'Ace'), st(2, 'Bo')] }, 0);
    applyMessage(s, { t: 'lobbyState', ...lobby({ phase: 'results' }) }, 0);
    expect(buildView(s, 0, opts).results?.title).toBe('Shared win!');
    applyMessage(s, { t: 'matchEnd', winnerIds: [1], stats: [st(1, 'Ace')] }, 0);
    expect(buildView(s, 0, opts).results?.title).toBe('You win!');
  });

  it('kicked and disconnects return to join with a reason', () => {
    const s = playing();
    applyMessage(s, { t: 'kicked' }, 0);
    applyDisconnect(s, 'closed (4006)');
    expect(buildView(s, 0, opts)).toMatchObject({
      screen: 'join',
      joinError: 'You were kicked by the host.',
    });
    const t = playing();
    applyDisconnect(t, 'Connection lost (1006).');
    expect(buildView(t, 0, opts)).toMatchObject({
      screen: 'join',
      joinError: 'Connection lost (1006).',
    });
  });

  it('a JoinRejected reason survives the socket close that follows it (playtest)', () => {
    const s = initialState();
    s.connection = 'connecting';
    applyMessage(s, { t: 'joinRejected', reason: 'bad_code' }, 0);
    const friendly = s.joinError;
    expect(friendly).not.toBe('bad_code');
    applyDisconnect(s, 'Join rejected: bad_code (4003)');
    expect(buildView(s, 0, opts)).toMatchObject({ screen: 'join', joinError: friendly });
    // A plain failure to connect still shows the close reason.
    const t = initialState();
    t.connection = 'connecting';
    applyDisconnect(t, 'Could not connect (1006).');
    expect(t.joinError).toBe('Could not connect (1006).');
  });
});

describe('HUD', () => {
  it('bars fill relative to the configured maximums, not a literal 100', () => {
    const s = playing();
    const hud = (shield: number, health: number) => {
      s.frame = frame({ shield, health });
      return buildView(s, 0, opts).hud;
    };
    expect(hud(HEALTH.maxShield, HEALTH.maxHealth)).toMatchObject({
      shield: 100,
      health: 100,
      shieldText: String(HEALTH.maxShield),
    });
    expect(hud(HEALTH.maxShield / 2, HEALTH.maxHealth / 4)).toMatchObject({
      shield: 50,
      health: 25,
    });
    expect(hud(HEALTH.maxShield * 3, -5)).toMatchObject({ shield: 100, health: 0 });
    expect(barPercent(25, 50)).toBe(50);
  });

  it('shows bars, ammo, weapon, the other gun, match bar, and net text', () => {
    const s = playing();
    applyMessage(
      s,
      { t: 'scoreboard', scores: [{ id: 1, kills: 1, deaths: 0, damage: 100, pingMs: 30 }] },
      0,
    );
    s.frame = frame({ serverTick: 600 + 60 * 125 });
    const v = buildView(s, 0, opts);
    expect(v.hud).toMatchObject({
      visible: true,
      healthText: '74',
      shieldText: '0',
      ammoText: '24 / 90',
      weaponText: 'Assault Rifle',
      pistolText: 'Pistol 12 / 36',
      netText: '144 fps  42 ms',
    });
    expect(v.hud.matchBar).toBe('7:55   You 1 · Leader 1 / 20');
    s.frame = frame({ weapon: 'pistol' });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      ammoText: '12 / 36',
      pistolText: 'Assault Rifle 24 / 90',
    });
    // s17: a revolver in the secondary slot.
    s.frame = frame({ secondary: 'revolver', pistolMag: 6, pistolReserve: 18 });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      ammoText: '24 / 90',
      pistolText: 'Revolver 6 / 18',
    });
    s.frame = frame({ weapon: 'revolver', secondary: 'revolver', pistolMag: 5, pistolReserve: 18 });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      ammoText: '5 / 18',
      weaponText: 'Revolver',
      pistolText: 'Assault Rifle 24 / 90',
    });
  });

  it('shows the Rocket Launcher ammo as loaded / spare rockets, and lists it while carried', () => {
    const s = playing();
    s.frame = frame({ weapon: 'rocket', special: { mag: 1, reserve: 2 } });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      ammoText: '1 / 2',
      weaponText: 'Rocket Launcher',
      pistolText: 'Assault Rifle 24 / 90  ·  Pistol 12 / 36',
    });
    s.frame = frame({ special: { mag: 0, reserve: 1 } });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      ammoText: '24 / 90',
      pistolText: 'Pistol 12 / 36  ·  Rocket Launcher 0 / 1',
    });
    // A rocket kill reads "Rocket" in the kill feed.
    applyMessage(
      s,
      { t: 'event', kind: 'kill', killerId: 1, victimId: 2, weapon: 'rocket', headshot: false },
      0,
    );
    expect(buildView(s, 0, opts).killFeed.at(-1)).toMatchObject({ weapon: 'Rocket' });
  });

  it('shows the Flamethrower fuel as a percentage, a burning tint, and "Flamethrower" kills', () => {
    expect(specialAmmoText('flamethrower', { mag: 100, reserve: 0 })).toBe('100%');
    expect(specialAmmoText('flamethrower', { mag: 57, reserve: 0 })).toBe('57%');
    expect(specialAmmoText('flamethrower', { mag: 0.4, reserve: 0 })).toBe('1%');
    expect(specialAmmoText('rocket', { mag: 1, reserve: 2 })).toBe('1 / 2');
    const s = playing();
    s.frame = frame({
      weapon: 'flamethrower',
      special: { weapon: 'flamethrower', mag: 43, reserve: 0 },
      burning: true,
    });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      ammoText: '43%',
      weaponText: 'Flamethrower',
      burning: true,
    });
    s.frame = frame({ special: { weapon: 'flamethrower', mag: 43, reserve: 0 } });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      pistolText: 'Pistol 12 / 36  ·  Flamethrower 43%',
      burning: false,
    });
    applyMessage(
      s,
      {
        t: 'event',
        kind: 'kill',
        killerId: 1,
        victimId: 2,
        weapon: 'flamethrower',
        headshot: false,
      },
      0,
    );
    expect(buildView(s, 0, opts).killFeed.at(-1)).toMatchObject({ weapon: 'Flamethrower' });
  });

  it('the Super Shotgun class: a shotgun primary shows its shells like any primary', () => {
    const s = playing();
    s.frame = frame({ cls: 'shotgun', weapon: 'shotgun', mag: 2, reserve: 8 });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      ammoText: '2 / 8',
      weaponText: 'Super Shotgun',
      pistolText: 'Pistol 12 / 36',
    });
    applyMessage(
      s,
      { t: 'event', kind: 'kill', killerId: 1, victimId: 2, weapon: 'shotgun', headshot: false },
      0,
    );
    expect(buildView(s, 0, opts).killFeed.at(-1)).toMatchObject({ weapon: 'Shotgun' });
  });

  it('shows the jetpack fuel meter only while the tank is not full or thrust is on (s17)', () => {
    const s = playing();
    s.frame = frame({ jetFuel: 1, jetting: false });
    expect(buildView(s, 0, opts).hud.jet).toBeNull();
    s.frame = frame({ jetFuel: 0.5, jetting: true });
    expect(buildView(s, 0, opts).hud.jet).toEqual({ fill: 50, jetting: true });
    s.frame = frame({ jetFuel: 0.25, jetting: false });
    expect(buildView(s, 0, opts).hud.jet).toEqual({ fill: 25, jetting: false });
    s.frame = frame({ jetFuel: 1, jetting: true });
    expect(buildView(s, 0, opts).hud.jet).toEqual({ fill: 100, jetting: true });
    s.frame = frame();
    expect(buildView(s, 0, opts).hud.jet).toBeNull();
  });

  it('shows grenade and knife counts under the ammo, and grenade / knife kills in the feed', () => {
    const s = playing();
    s.frame = frame({ grenades: 1, knives: 0 });
    expect(buildView(s, 0, opts).hud.throwablesText).toBe('Grenade 1  ·  Knife 0');
    s.frame = frame();
    expect(buildView(s, 0, opts).hud.throwablesText).toBe('');
    applyMessage(
      s,
      { t: 'event', kind: 'kill', killerId: 1, victimId: 2, weapon: 'grenade', headshot: false },
      0,
    );
    expect(buildView(s, 0, opts).killFeed.at(-1)).toMatchObject({ weapon: 'Grenade' });
    applyMessage(
      s,
      { t: 'event', kind: 'kill', killerId: 2, victimId: 1, weapon: 'knife', headshot: false },
      0,
    );
    expect(buildView(s, 0, opts).killFeed.at(-1)).toMatchObject({ weapon: 'Knife' });
  });

  it('hides the crosshair and shows the scope for a scoped sniper', () => {
    const s = playing();
    s.frame = frame({ weapon: 'sniper', cls: 'sniper', adsT: 1 });
    expect(buildView(s, 0, opts)).toMatchObject({ scope: true, crosshair: { visible: false } });
    s.frame = frame({ weapon: 'ar', adsT: 1 });
    expect(buildView(s, 0, opts)).toMatchObject({ scope: false, crosshair: { visible: true } });
  });

  it('crosshair gap grows with spread and shrinks with zoom', () => {
    expect(crosshairGapPx(0, 90, 1920)).toBe(4);
    const hip = crosshairGapPx(3, 90, 1920);
    expect(hip).toBeGreaterThan(40);
    expect(crosshairGapPx(3, 45, 1920)).toBeGreaterThan(hip);
  });

  it('hit markers only from hitConfirm; kill beats head beats body; fades out', () => {
    const s = playing();
    expect(buildView(s, 0, opts).hitMarker).toBeNull();
    applyMessage(
      s,
      { t: 'event', kind: 'hitConfirm', targetId: 2, damage: 30, headshot: true, killed: false },
      1000,
    );
    expect(buildView(s, 1000, opts).hitMarker).toEqual({ kind: 'head', opacity: 1 });
    applyMessage(
      s,
      { t: 'event', kind: 'hitConfirm', targetId: 2, damage: 30, headshot: false, killed: true },
      1100,
    );
    expect(buildView(s, 1100, opts).hitMarker?.kind).toBe('kill');
    prune(s, 1400);
    expect(buildView(s, 1400, opts).hitMarker).toBeNull();
  });

  it('damage numbers from hitConfirm: merged per target, hidden by the setting and while dead', () => {
    const s = playing();
    const hc = (damage: number, at: number, killed = false) =>
      applyMessage(
        s,
        { t: 'event', kind: 'hitConfirm', targetId: 2, damage, headshot: false, killed },
        at,
      );
    expect(buildView(s, 0, opts).damageNumbers).toEqual([]);
    hc(34, 1000);
    hc(34, 1100);
    expect(buildView(s, 1100, opts).damageNumbers).toMatchObject([{ text: '68', kind: 'body' }]);
    expect(buildView(s, 1100, { ...opts, showDamageNumbers: false }).damageNumbers).toEqual([]);
    hc(32, 1200, true);
    expect(buildView(s, 1200, opts).damageNumbers).toMatchObject([{ text: '100', kind: 'kill' }]);
    s.frame = frame({ alive: false });
    expect(buildView(s, 1200, opts).damageNumbers).toEqual([]);
    prune(s, 1900);
    expect(s.damageNumbers).toEqual([]);
  });

  it('damage arcs point toward the attacker relative to my view', () => {
    expect(damageArcCssDeg(0, 0)).toBe(0); // ahead -> top
    expect(damageArcCssDeg(Math.PI / 2, 0)).toBe(-90); // +yaw = left -> left of screen
    expect(damageArcCssDeg(-Math.PI / 2, 0)).toBe(90);
    expect(Math.abs(damageArcCssDeg(Math.PI, 0))).toBe(180);
    expect(damageArcCssDeg(Math.PI / 2, Math.PI / 2)).toBe(0);
    const s = playing();
    applyMessage(s, { t: 'event', kind: 'damaged', fromDir: -Math.PI / 2 }, 0);
    expect(buildView(s, 500, opts).damageArcs).toEqual([{ cssDeg: 90, opacity: 0.5 }]);
    prune(s, 1000);
    expect(buildView(s, 1000, opts).damageArcs).toEqual([]);
  });

  it('protected badge and interact prompt only while alive', () => {
    const s = playing();
    s.frame = frame({ spawnProtected: true, interactPrompt: 'Hold E — swap for SMG' });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      protected: true,
      interactPrompt: 'Hold E — swap for SMG',
    });
    s.frame = frame({ alive: false, spawnProtected: true, interactPrompt: 'x' });
    expect(buildView(s, 0, opts).hud).toMatchObject({
      visible: false,
      protected: false,
      interactPrompt: null,
    });
  });
});

describe('kill feed, death screen, scoreboard', () => {
  it('keeps the last KILL_FEED_MAX kills for KILL_FEED_MS, highlights mine, keeps names of leavers', () => {
    const s = playing();
    for (let i = 0; i < KILL_FEED_MAX + 2; i++)
      applyMessage(s, kill(2, 1, i === KILL_FEED_MAX + 1), i * 100);
    let v = buildView(s, (KILL_FEED_MAX + 2) * 100, opts);
    expect(v.killFeed).toHaveLength(KILL_FEED_MAX);
    expect(v.killFeed.at(-1)).toMatchObject({
      killer: 'Bo',
      victim: 'Ace',
      weapon: 'AR',
      headshot: true,
      mine: true,
    });
    applyMessage(s, { t: 'event', kind: 'playerLeft', playerId: 2, nickname: 'Bo' }, 800);
    applyMessage(
      s,
      {
        t: 'lobbyState',
        ...lobby({ phase: 'playing', players: [{ id: 1, nickname: 'Ace', cls: 'ar', color: 0 }] }),
      },
      800,
    );
    v = buildView(s, 800, opts);
    expect(v.killFeed[0]?.killer).toBe('Bo');
    // s14: the newest KILL_FEED_KEEP rows never time out; only the older 6th row fades away.
    const gone = (KILL_FEED_MAX + 1) * 100 + KILL_FEED_MS;
    prune(s, gone);
    const kept = buildView(s, gone, opts).killFeed;
    expect(kept).toHaveLength(KILL_FEED_KEEP);
    expect(kept.every((k) => k.opacity === 1)).toBe(true);
    expect(kept.at(-1)?.headshot).toBe(true);
  });

  it('kill feed shows the last 5 kills long after they happened, and fewer only if fewer happened', () => {
    const s = playing();
    for (let i = 0; i < 3; i++) applyMessage(s, kill(2, 1), i * 100);
    prune(s, 60_000);
    expect(buildView(s, 60_000, opts).killFeed).toHaveLength(3);
  });

  it('death screen: killer, weapon, respawn countdown, cleared on my spawn', () => {
    const s = playing();
    applyMessage(s, kill(2, 1), 1000);
    s.frame = frame({ alive: false });
    let v = buildView(s, 1500, opts);
    expect(v.death).toMatchObject({
      killer: 'Bo',
      weapon: 'AR',
      respawnText: 'Respawning in 1.5 s',
    });
    expect(v.hud.visible).toBe(false);
    applyMessage(s, { t: 'event', kind: 'spawn', playerId: 2, pos: [0, 0, 0], yaw: 0 }, 2900);
    expect(buildView(s, 2900, opts).death).not.toBeNull();
    applyMessage(s, { t: 'event', kind: 'spawn', playerId: 1, pos: [0, 0, 0], yaw: 0 }, 3000);
    s.frame = frame();
    v = buildView(s, 3000, opts);
    expect(v.death).toBeNull();
  });

  it('joining in progress shows the class picker until the first spawn', () => {
    const s = playing(3);
    s.frame = frame({ alive: false });
    expect(buildView(s, 0, opts).death).toMatchObject({ respawnText: 'Spawning…', killer: '' });
  });

  it('scoreboard shows the server Scoreboard (D87), sorted, only while held', () => {
    const s = playing();
    applyMessage(s, kill(2, 1), 0); // kill events alone no longer change scores
    expect(s.scores.size).toBe(0);
    applyMessage(
      s,
      {
        t: 'scoreboard',
        scores: [
          { id: 1, kills: 1, deaths: 2, damage: 310, pingMs: null },
          { id: 2, kills: 2, deaths: 1, damage: 540, pingMs: 37 },
        ],
      },
      0,
    );
    expect(buildView(s, 0, opts).scoreboard).toBeNull();
    expect(buildView(s, 0, opts).hud.matchBar).toContain('You 1 · Leader 2 /');
    s.scoreboardHeld = true;
    expect(buildView(s, 0, opts).crosshair.visible).toBe(false);
    expect(buildView(s, 0, opts).scoreboard).toEqual([
      {
        id: 2,
        nickname: 'Bo',
        color: PLAYER_COLORS[1],
        kills: 2,
        deaths: 1,
        kd: '2.00',
        damage: 540,
        ping: '37 ms',
        me: false,
        host: false,
        team: null,
      },
      {
        id: 1,
        nickname: 'Ace',
        color: PLAYER_COLORS[0],
        kills: 1,
        deaths: 2,
        kd: '0.50',
        damage: 310,
        ping: '—',
        me: true,
        host: true,
        team: null,
      },
    ]);
    applyMessage(
      s,
      { t: 'matchStart', map: 'x', settings: lobby().settings, startTick: 0, endsAtTick: 1 },
      0,
    );
    expect(buildView(s, 0, opts).scoreboard?.every((r) => r.kills === 0)).toBe(true);
  });
});

describe('menus and pointer lock', () => {
  it('the Esc menu or settings release the pointer and hide the crosshair', () => {
    const s = playing();
    expect(buildView(s, 0, opts).wantsPointerLock).toBe(true);
    s.menuOpen = true;
    expect(buildView(s, 0, opts)).toMatchObject({
      wantsPointerLock: false,
      menuOpen: true,
      crosshair: { visible: false },
    });
    s.menuOpen = false;
    s.settingsOpen = true;
    expect(buildView(s, 0, opts).wantsPointerLock).toBe(false);
  });
});

describe('player colors (v7)', () => {
  it('picker: every palette color, mine selected, others disabled with the owner', () => {
    const s = joined(1);
    const sw = colorSwatches(s);
    expect(sw).toHaveLength(PLAYER_COLORS.length);
    expect(sw[0]).toMatchObject({ index: 0, hex: PLAYER_COLORS[0], mine: true, takenBy: null });
    expect(sw[1]).toMatchObject({ mine: false, takenBy: 'Bo' });
    expect(sw[2]).toMatchObject({ mine: false, takenBy: null, name: 'Green' });
    const v = buildView(s, 0, opts);
    expect(v.lobby.colors).toEqual(sw);
    expect(v.lobby.players.map((p) => p.color)).toEqual([PLAYER_COLORS[0], PLAYER_COLORS[1]]);
  });

  it('lobby updates move the selection', () => {
    const s = joined(1);
    applyMessage(
      s,
      {
        t: 'lobbyState',
        ...lobby({
          players: [
            { id: 1, nickname: 'Ace', cls: 'ar', color: 5 },
            { id: 2, nickname: 'Bo', cls: 'sniper', color: 0 },
          ],
        }),
      },
      0,
    );
    const sw = colorSwatches(s);
    expect(sw.filter((c) => c.mine).map((c) => c.index)).toEqual([5]);
    expect(sw[0]!.takenBy).toBe('Bo');
    expect(sw[1]!.takenBy).toBeNull();
  });

  it('scoreboard rows, kill feed and death screen carry colors', () => {
    const s = playing();
    applyMessage(s, kill(2, 1), 1000);
    s.frame = frame({ alive: false });
    s.scoreboardHeld = true;
    const v = buildView(s, 1100, opts);
    expect(v.killFeed[0]).toMatchObject({
      killerColor: PLAYER_COLORS[1],
      victimColor: PLAYER_COLORS[0],
    });
    expect(v.menuColors).toBeNull();
    expect(Object.fromEntries(v.scoreboard!.map((r) => [r.id, r.color]))).toEqual({
      1: PLAYER_COLORS[0],
      2: PLAYER_COLORS[1],
    });
  });

  it('mid-match the Esc menu offers the picker only while dead', () => {
    const s = playing();
    s.frame = frame({ alive: true });
    s.menuOpen = true;
    expect(buildView(s, 0, opts).menuColors).toBeNull();
    s.frame = frame({ alive: false });
    expect(buildView(s, 0, opts).menuColors).toHaveLength(PLAYER_COLORS.length);
    s.menuOpen = false;
    expect(buildView(s, 0, opts).menuColors).toBeNull();
  });

  it('asks for the remembered color after joining only when it is free and not mine', () => {
    const s = joined(1);
    expect(preferredColorRequest(s, 4)).toBe(4);
    expect(preferredColorRequest(s, 0)).toBeNull(); // already mine
    expect(preferredColorRequest(s, 1)).toBeNull(); // Bo has it
    expect(preferredColorRequest(s, null)).toBeNull();
    expect(preferredColorRequest(s, NaN)).toBeNull();
    expect(preferredColorRequest(s, PLAYER_COLORS.length)).toBeNull();
    expect(preferredColorRequest(initialState(), 4)).toBeNull(); // not joined
  });

  it('s17: asks for the remembered secondary after joining only when it differs', () => {
    const s = joined(1);
    expect(preferredSecondaryRequest(s, 'revolver')).toBe('revolver');
    expect(preferredSecondaryRequest(s, 'pistol')).toBeNull(); // the default, already mine
    expect(preferredSecondaryRequest(s, 'sniper')).toBeNull();
    expect(preferredSecondaryRequest(s, null)).toBeNull();
    expect(preferredSecondaryRequest(initialState(), 'revolver')).toBeNull(); // not joined
    const r = joined(1, {
      players: [{ id: 1, nickname: 'Ace', cls: 'ar', color: 0, secondary: 'revolver' }],
    });
    expect(preferredSecondaryRequest(r, 'revolver')).toBeNull();
    expect(preferredSecondaryRequest(r, 'pistol')).toBe('pistol');
  });

  it('s17: the secondary picker shows the lobby choice (lobby, death screen, Esc menu)', () => {
    const s = joined(1, {
      players: [{ id: 1, nickname: 'Ace', cls: 'ar', color: 0, secondary: 'revolver' }],
    });
    expect(buildView(s, 0, opts).lobby.mySecondary).toBe('revolver');
    expect(buildView(s, 0, opts).menuSecondary).toBeNull();
    s.menuOpen = true;
    expect(buildView(s, 0, opts).menuSecondary).toBe('revolver');
    expect(buildView(joined(2), 0, opts).lobby.mySecondary).toBe('pistol');
  });
});

describe('radar', () => {
  const pings = [{ id: 2, x: 3, z: -4, at: 900 }];

  it('is shown while alive in a match, with your position, yaw, FOV and the pings', () => {
    const s = playing();
    s.frame = frame({ yaw: 1.2, hfovDeg: 80, radar: { x: 5, z: 6, pings } });
    expect(buildView(s, 1000, opts).radar).toEqual({
      x: 5,
      z: 6,
      yaw: 1.2,
      hfovDeg: 80,
      pings,
      now: 1000,
    });
  });

  it('is hidden when dead, outside a match, or when the game sends no radar data', () => {
    const s = playing();
    s.frame = frame({ alive: false, radar: { x: 0, z: 0, pings } });
    expect(buildView(s, 1000, opts).radar).toBeNull();
    s.frame = frame();
    expect(buildView(s, 1000, opts).radar).toBeNull();
    const l = joined();
    l.frame = frame({ radar: { x: 0, z: 0, pings } });
    expect(buildView(l, 1000, opts).radar).toBeNull();
  });
});
