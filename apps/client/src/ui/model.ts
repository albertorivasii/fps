// Pure UI state: server JSON messages + the latest LocalFrame in, a display-ready view model out.
// No DOM here, so all of the screen logic is unit-tested in Node. view.ts only renders `UiView`.
import {
  CLASS_IDS,
  DEFAULT_SECONDARY,
  HEALTH,
  PLAYER_COLORS,
  PLAYER_COLOR_NAMES,
  TDM,
  TEAM_IDS,
  TICK_RATE,
  WEAPONS,
  isPlayerColor,
  isSecondaryId,
  weaponStats,
} from '@game/shared';
import type {
  ClassId,
  KillWeapon,
  LobbyPlayer,
  MatchPhase,
  MatchSettings,
  PlayerId,
  PlayerMatchStats,
  SecondaryId,
  SpecialWeaponId,
  ScoreEntry,
  ServerJsonMessage,
  TeamId,
  TeamScores,
} from '@game/shared';
import {
  CLASS_LABEL,
  JOIN_ERROR,
  WEAPON_LABEL,
  formatClock,
  formatKd,
  formatPercent,
} from './format';
import { addDamageHit, damageNumberViews, pruneDamageNumbers } from './damageNumbers';
import type { DamageNumber, DamageNumberView } from './damageNumbers';
import type { RadarFrame } from './radar';
import type { LocalFrame } from './types';

/**
 * Kill feed (doc 11): at most 6 rows. The newest `KILL_FEED_KEEP` (5) always stay on screen (s14);
 * an older row (the 6th) fades out after `KILL_FEED_MS`.
 */
export const KILL_FEED_MAX = 6;
export const KILL_FEED_KEEP = 5;
export const KILL_FEED_MS = 6000;

/** True if kill-feed row `i` (of `n`, oldest first) is one of the newest `KILL_FEED_KEEP`. */
const keptRow = (i: number, n: number): boolean => i >= n - KILL_FEED_KEEP;
export const HIT_MARKER_MS = 250;
export const DAMAGE_ARC_MS = 1000;
/** Doc 06: respawn after 2 s. Only drives the countdown text; the server decides. */
export const RESPAWN_MS = 2000;
/** Sniper scope overlay once ADS is this far in. */
export const SCOPE_AT = 0.9;

export type Connection = 'idle' | 'connecting' | 'joined';

interface KillFeedEntry {
  key: number;
  killerId: PlayerId;
  victimId: PlayerId;
  weapon: KillWeapon;
  headshot: boolean;
  at: number;
}

interface Death {
  killerId: PlayerId;
  weapon: KillWeapon;
  at: number;
}

export interface UiState {
  connection: Connection;
  joinError: string | null;
  me: PlayerId | null;
  phase: MatchPhase;
  hostId: PlayerId | null;
  players: LobbyPlayer[];
  settings: MatchSettings;
  /** Every nickname seen, including players who left (kill feed after a leave). */
  names: Map<PlayerId, string>;
  startTick: number;
  endsAtTick: number;
  /** Live scores from the server's latest Scoreboard message (D87). */
  scores: Map<PlayerId, ScoreEntry>;
  killFeed: KillFeedEntry[];
  hitMarker: { kind: 'body' | 'head' | 'kill'; at: number } | null;
  /** Damage numbers next to the hit marker (merged per target, see damageNumbers.ts). */
  damageNumbers: DamageNumber[];
  damageArcs: { fromDir: number; at: number }[];
  death: Death | null;
  results: {
    winnerIds: PlayerId[];
    stats: PlayerMatchStats[];
    /** v14 Team Deathmatch: final team scores and the winning team (null = draw). */
    teams?: TeamScores;
    winnerTeam?: TeamId | null;
  } | null;
  /** v14 Team Deathmatch: live team scores from the latest Scoreboard, or null. */
  teamScores: TeamScores | null;
  menuOpen: boolean;
  settingsOpen: boolean;
  scoreboardHeld: boolean;
  frame: LocalFrame | null;
}

let feedKey = 0;

export function initialState(): UiState {
  return {
    connection: 'idle',
    joinError: null,
    me: null,
    phase: 'lobby',
    hostId: null,
    players: [],
    settings: { map: '', scoreLimit: 0, timeLimitSec: 0 },
    names: new Map(),
    startTick: 0,
    endsAtTick: 0,
    scores: new Map(),
    killFeed: [],
    hitMarker: null,
    damageNumbers: [],
    damageArcs: [],
    death: null,
    results: null,
    teamScores: null,
    menuOpen: false,
    settingsOpen: false,
    scoreboardHeld: false,
    frame: null,
  };
}

/** Applies one server JSON message. Mutates and returns `s`. `now` = client ms (fades, timers). */
export function applyMessage(s: UiState, msg: ServerJsonMessage, now: number): UiState {
  switch (msg.t) {
    case 'welcome':
      s.connection = 'joined';
      s.joinError = null;
      s.me = msg.playerId;
      s.menuOpen = false;
      s.results = null;
      s.death = null;
      s.scores.clear();
      s.killFeed = [];
      s.damageNumbers = [];
      applyLobby(s, msg.lobby);
      break;
    case 'joinRejected':
      s.connection = 'idle';
      s.joinError = JOIN_ERROR[msg.reason] ?? `Join rejected (${msg.reason}).`;
      break;
    case 'lobbyState': {
      const wasResults = s.phase === 'results';
      applyLobby(s, msg);
      if (wasResults && msg.phase === 'lobby') s.results = null;
      break;
    }
    case 'matchStart':
      s.startTick = msg.startTick;
      s.endsAtTick = msg.endsAtTick;
      s.settings = { ...msg.settings };
      s.scores.clear();
      s.teamScores = null;
      s.killFeed = [];
      s.damageNumbers = [];
      s.death = null;
      s.results = null;
      break;
    case 'matchEnd':
      s.results = {
        winnerIds: [...msg.winnerIds],
        stats: msg.stats,
        ...(msg.teams ? { teams: { ...msg.teams }, winnerTeam: msg.winnerTeam ?? null } : {}),
      };
      if (msg.teams) s.teamScores = { ...msg.teams };
      for (const st of msg.stats) s.names.set(st.id, st.nickname);
      s.death = null;
      s.menuOpen = false;
      break;
    case 'scoreboard':
      s.scores = new Map(msg.scores.map((e) => [e.id, { ...e }]));
      s.teamScores = msg.teams ? { ...msg.teams } : null;
      break;
    case 'kicked':
      s.connection = 'idle';
      s.joinError = 'You were kicked by the host.';
      s.me = null;
      break;
    case 'event':
      switch (msg.kind) {
        case 'kill':
          s.killFeed.push({
            key: ++feedKey,
            killerId: msg.killerId,
            victimId: msg.victimId,
            weapon: msg.weapon,
            headshot: msg.headshot,
            at: now,
          });
          if (s.killFeed.length > KILL_FEED_MAX)
            s.killFeed.splice(0, s.killFeed.length - KILL_FEED_MAX);
          if (msg.victimId === s.me)
            s.death = { killerId: msg.killerId, weapon: msg.weapon, at: now };
          break;
        case 'hitConfirm':
          s.hitMarker = { kind: msg.killed ? 'kill' : msg.headshot ? 'head' : 'body', at: now };
          addDamageHit(s.damageNumbers, msg, now);
          break;
        case 'damaged':
          s.damageArcs.push({ fromDir: msg.fromDir, at: now });
          if (s.damageArcs.length > 8) s.damageArcs.shift();
          break;
        case 'spawn':
          if (msg.playerId === s.me) s.death = null;
          break;
        case 'playerJoined':
        case 'playerLeft':
          s.names.set(msg.playerId, msg.nickname);
          break;
        case 'hostChanged':
          s.hostId = msg.hostId;
          break;
      }
      break;
  }
  return s;
}

function applyLobby(
  s: UiState,
  l: {
    phase: MatchPhase;
    hostId: PlayerId | null;
    players: LobbyPlayer[];
    settings: MatchSettings;
  },
) {
  s.phase = l.phase;
  s.hostId = l.hostId;
  s.players = l.players.map((p) => ({ ...p }));
  s.settings = { ...l.settings };
  for (const p of l.players) s.names.set(p.id, p.nickname);
  if (l.phase === 'lobby') s.death = null;
}

export function applyDisconnect(s: UiState, reason: string): UiState {
  // A JoinRejected or Kicked message already set the specific reason; the socket close that
  // follows must not replace it with the generic close-code text.
  const keep = s.connection !== 'joined' && s.joinError !== null;
  s.connection = 'idle';
  s.me = null;
  s.menuOpen = false;
  s.settingsOpen = false;
  s.results = null;
  s.death = null;
  if (!keep) s.joinError = reason || 'Disconnected.';
  return s;
}

// -----------------------------------------------------------------------------------------------
// View model
// -----------------------------------------------------------------------------------------------

export type Screen = 'join' | 'lobby' | 'game' | 'results';

export interface ScoreRow {
  id: PlayerId;
  nickname: string;
  /** CSS color of the player's palette color (v7), or null if unknown. */
  color: string | null;
  kills: number;
  deaths: number;
  kd: string;
  damage: number;
  /** e.g. "42 ms", or "—" before the server has measured it. */
  ping: string;
  me: boolean;
  host: boolean;
  /** v14 TDM: the player's team, or null (FFA). */
  team: TeamId | null;
}

/** v14 TDM: one team's block (scoreboard, results, lobby column). */
export interface TeamGroup<Row> {
  team: TeamId;
  /** "Red" / "Blue". */
  name: string;
  /** CSS color of the team (TDM.colors). */
  color: string;
  score: number;
  /** My team. */
  mine: boolean;
  rows: Row[];
}

/** v14 TDM: the "Switch team" control (lobby, and the Esc menu while dead). */
export interface TeamSwitch {
  myTeam: TeamId;
  /** The team a switch would move me to. */
  other: TeamId;
  otherName: string;
  /** False when the move would leave the teams more than TDM.maxImbalance apart. */
  allowed: boolean;
}

/** One swatch of the color picker (lobby and death screen). */
export interface ColorSwatch {
  index: number;
  hex: string;
  name: string;
  /** This is my current color. */
  mine: boolean;
  /** Nickname of the other player holding it (the swatch is disabled), or null if free. */
  takenBy: string | null;
}

export interface LobbyRow {
  id: PlayerId;
  nickname: string;
  cls: string;
  color: string | null;
  host: boolean;
  me: boolean;
  /** v14 TDM team, or null. */
  team: TeamId | null;
}

export interface ResultRow {
  rank: number;
  nickname: string;
  winner: boolean;
  me: boolean;
  kills: number;
  deaths: number;
  kd: string;
  damage: number;
  headshots: number;
  accuracy: string;
  left: boolean;
  team: TeamId | null;
}

export interface UiView {
  screen: Screen;
  connecting: boolean;
  joinError: string | null;
  lobby: {
    isHost: boolean;
    me: PlayerId | null;
    players: LobbyRow[];
    /** v14: two team columns in TDM (players grouped by team), null in FFA. */
    teams: TeamGroup<LobbyRow>[] | null;
    /** v14: the Switch team button in TDM, null in FFA. */
    teamSwitch: TeamSwitch | null;
    myClass: ClassId;
    /** v15 (s17): the selected secondary (pistol or revolver). */
    mySecondary: SecondaryId;
    colors: ColorSwatch[];
    settings: MatchSettings;
  };
  /** Large center text: countdown "3", "2", "1". */
  countdown: string | null;
  hud: {
    visible: boolean;
    /** Bar fill, 0..100 percent of HEALTH.maxShield / maxHealth (config/player.ts). */
    shield: number;
    health: number;
    shieldText: string;
    healthText: string;
    lowHealth: boolean;
    ammoText: string;
    weaponText: string;
    pistolText: string;
    /** v11: "Grenade 1 · Knife 1" under the ammo, or '' when the game doesn't send counts. */
    throwablesText: string;
    reloading: boolean;
    matchBar: string;
    /** v14 TDM: the match bar's team scores for coloured rendering (matchBar holds the same text). */
    matchTeams: {
      clock: string;
      red: number;
      blue: number;
      limit: number;
      myTeam: TeamId | null;
    } | null;
    interactPrompt: string | null;
    protected: boolean;
    /** s15: on fire (afterburn): an orange tint at the screen edges. */
    burning: boolean;
    /** s17: jetpack fuel meter under the crosshair, only while not full or thrusting; else null. */
    jet: JetMeter | null;
    netText: string;
  };
  crosshair: { visible: boolean; gapPx: number };
  scope: boolean;
  hitMarker: { kind: 'body' | 'head' | 'kill'; opacity: number } | null;
  /** Damage numbers by the crosshair; empty while dead or with the setting off. */
  damageNumbers: DamageNumberView[];
  damageArcs: { cssDeg: number; opacity: number }[];
  /** HUD radar (doc 11): shown while alive in a match, when the game sends radar data. */
  radar: RadarFrame | null;
  killFeed: {
    key: number;
    killer: string;
    victim: string;
    killerColor: string | null;
    victimColor: string | null;
    /** v14 TDM: the killer's / victim's team color for tinting the names, null in FFA. */
    killerTeamColor: string | null;
    victimTeamColor: string | null;
    weapon: string;
    headshot: boolean;
    mine: boolean;
    opacity: number;
  }[];
  death: {
    killer: string;
    weapon: string;
    respawnText: string;
    myClass: ClassId;
    mySecondary: SecondaryId;
  } | null;
  scoreboard: ScoreRow[] | null;
  /** v14 TDM: the scoreboard grouped by team with team totals (my team first); null in FFA. */
  scoreboardTeams: TeamGroup<ScoreRow>[] | null;
  results: {
    title: string;
    /** v14 TDM: "RED 40 — 31 BLUE", else ''. */
    subtitle: string;
    rows: ResultRow[];
    /** v14 TDM: rows grouped by team (winning team first), null in FFA. */
    teams: TeamGroup<ResultRow>[] | null;
  } | null;
  menuOpen: boolean;
  /**
   * Color picker in the Esc menu during a match, only while the server would accept a change (dead
   * or not yet spawned, countdown, results). The death screen keeps the pointer locked, so the picker
   * lives in the menu, where the mouse is free. Null otherwise.
   */
  menuColors: ColorSwatch[] | null;
  /**
   * v15 (s17): the secondary picker in the Esc menu (applies at the next spawn, so it is offered
   * alive or dead). Null when the menu is closed.
   */
  menuSecondary: SecondaryId | null;
  /** v14 TDM: Switch team in the Esc menu, when a switch is possible right now (as menuColors). */
  menuTeam: TeamSwitch | null;
  settingsOpen: boolean;
  wantsPointerLock: boolean;
}

/** Crosshair gap in px for a spread cone, given the horizontal FOV and the viewport width. */
export function crosshairGapPx(spreadDeg: number, hfovDeg: number, widthPx: number): number {
  const half = (Math.min(hfovDeg, 179) * Math.PI) / 360;
  const sp = (Math.max(0, spreadDeg) * Math.PI) / 180;
  return Math.round(4 + (Math.tan(sp) / Math.tan(half)) * (widthPx / 2));
}

/**
 * CSS rotation (degrees, clockwise from the top) for a damage arc. `fromDir` is the world yaw
 * from me toward the attacker; yaw is counter-clockwise-positive (D35), so a source to my left
 * (fromDir = yaw + 90 deg) points at -90 deg (left of screen).
 */
export function damageArcCssDeg(fromDir: number, myYaw: number): number {
  let rel = ((fromDir - myYaw) * 180) / Math.PI;
  rel = ((((rel + 180) % 360) + 360) % 360) - 180;
  return Math.round(-rel) || 0;
}

const fade = (at: number, now: number, ms: number) => Math.max(0, 1 - (now - at) / ms);

/** HUD bar fill in percent: `value` out of `max`, clamped to 0..100. */
export function barPercent(value: number, max: number): number {
  return Math.max(0, Math.min(100, (value / max) * 100));
}

/** CSS color for a palette index, or null if it's missing/out of range. */
export const colorHex = (c: number | undefined): string | null =>
  isPlayerColor(c) ? PLAYER_COLORS[c] : null;

/** The color picker: every palette color, mine highlighted, ones other players hold disabled. */
export function colorSwatches(s: UiState): ColorSwatch[] {
  return PLAYER_COLORS.map((hex, index) => {
    const holder = s.players.find((p) => p.color === index);
    return {
      index,
      hex,
      name: PLAYER_COLOR_NAMES[index]!,
      mine: !!holder && holder.id === s.me,
      takenBy: holder && holder.id !== s.me ? holder.nickname : null,
    };
  });
}

/**
 * The remembered color to ask for right after joining, or null: only when it's a palette color,
 * not already mine, and nobody else holds it. The server has the final say.
 */
export function preferredColorRequest(s: UiState, preferred: number | null): number | null {
  if (s.connection !== 'joined' || s.me === null || !isPlayerColor(preferred)) return null;
  const holder = s.players.find((p) => p.color === preferred);
  return holder ? null : preferred;
}

/**
 * v15 (s17): after joining, the saved secondary (localStorage) to ask the server for, or null when
 * nothing is saved, the value is not a secondary, or the server already has it for me.
 */
export function preferredSecondaryRequest(s: UiState, saved: string | null): SecondaryId | null {
  if (s.connection !== 'joined' || s.me === null || !isSecondaryId(saved)) return null;
  const current = s.players.find((p) => p.id === s.me)?.secondary ?? DEFAULT_SECONDARY;
  return current === saved ? null : saved;
}

/** v14: Team Deathmatch is the mode in play (or set in the lobby). */
export const isTeamMode = (s: UiState): boolean => s.settings.mode === 'tdm';

/** CSS color of a team. */
export const teamColor = (t: TeamId): string => TDM.colors[t];

/** A player's team from the lobby (TDM only), else null. */
export function teamOf(s: UiState, id: PlayerId): TeamId | null {
  if (!isTeamMode(s)) return null;
  return s.players.find((p) => p.id === id)?.team ?? null;
}

/**
 * v14: the Switch team control for me, or null outside TDM / before I'm in the lobby list. Mirrors
 * the server rule: the teams may differ by at most TDM.maxImbalance after the move.
 */
export function teamSwitch(s: UiState): TeamSwitch | null {
  const me = s.players.find((p) => p.id === s.me);
  if (!isTeamMode(s) || !me?.team) return null;
  const other: TeamId = me.team === 'red' ? 'blue' : 'red';
  const n = { red: 0, blue: 0 };
  for (const p of s.players) if (p.team) n[p.team]++;
  n[me.team]--;
  n[other]++;
  return {
    myTeam: me.team,
    other,
    otherName: TDM.names[other],
    allowed: Math.abs(n.red - n.blue) <= TDM.maxImbalance,
  };
}

/** Groups rows by team in TEAM_IDS order, but my team first; empty teams are kept (lobby columns). */
function groupByTeam<Row>(
  rows: Row[],
  teamOfRow: (r: Row) => TeamId | null,
  scores: TeamScores | null,
  myTeam: TeamId | null,
  first?: TeamId | null,
): TeamGroup<Row>[] {
  const lead = first ?? myTeam;
  const order = lead ? [lead, ...TEAM_IDS.filter((t) => t !== lead)] : [...TEAM_IDS];
  return order.map((team) => ({
    team,
    name: TDM.names[team],
    color: teamColor(team),
    score: scores?.[team] ?? 0,
    mine: team === myTeam,
    rows: rows.filter((r) => teamOfRow(r) === team),
  }));
}

export function scoreRows(s: UiState): ScoreRow[] {
  return s.players
    .map((p) => {
      const t = s.scores.get(p.id);
      const kills = t?.kills ?? 0;
      const deaths = t?.deaths ?? 0;
      return {
        id: p.id,
        nickname: p.nickname,
        color: colorHex(p.color),
        kills,
        deaths,
        kd: formatKd(kills, deaths),
        damage: t?.damage ?? 0,
        ping: t?.pingMs != null ? `${t.pingMs} ms` : '—',
        me: p.id === s.me,
        host: p.id === s.hostId,
        team: isTeamMode(s) ? (p.team ?? null) : null,
      };
    })
    .sort(
      (a, b) => b.kills - a.kills || a.deaths - b.deaths || a.nickname.localeCompare(b.nickname),
    );
}

/** Drops expired transient effects so the state doesn't grow. Call before buildView. */
export function prune(s: UiState, now: number): void {
  s.killFeed = s.killFeed.filter(
    (k, i, all) => keptRow(i, all.length) || now - k.at < KILL_FEED_MS,
  );
  s.damageArcs = s.damageArcs.filter((d) => now - d.at < DAMAGE_ARC_MS);
  if (s.hitMarker && now - s.hitMarker.at >= HIT_MARKER_MS) s.hitMarker = null;
  pruneDamageNumbers(s.damageNumbers, now);
}

export interface ViewOptions {
  viewportWidth: number;
  showFps: boolean;
  showPing: boolean;
  /** "Damage numbers" setting; default on. */
  showDamageNumbers?: boolean;
}

export function buildView(s: UiState, now: number, opts: ViewOptions): UiView {
  const f = s.frame;
  const meRow = s.players.find((p) => p.id === s.me);
  const myClass: ClassId = meRow?.cls ?? f?.cls ?? CLASS_IDS[1];
  const mySecondary: SecondaryId = meRow?.secondary ?? DEFAULT_SECONDARY;
  const inMatch = s.phase === 'countdown' || s.phase === 'playing';
  const screen: Screen =
    s.connection !== 'joined'
      ? 'join'
      : s.phase === 'results' && s.results
        ? 'results'
        : inMatch
          ? 'game'
          : s.phase === 'results'
            ? 'game'
            : 'lobby';
  const name = (id: PlayerId) => s.names.get(id) ?? `#${id}`;
  const colorOf = (id: PlayerId) => colorHex(s.players.find((p) => p.id === id)?.color);
  const colors = colorSwatches(s);

  const tick = f?.serverTick ?? 0;
  const countdown =
    screen === 'game' && s.phase === 'countdown'
      ? String(Math.max(1, Math.ceil((s.startTick - tick) / TICK_RATE)))
      : null;

  const rows = scoreRows(s);
  const myKills = s.scores.get(s.me ?? -1)?.kills ?? 0;
  const leader = rows[0]?.kills ?? 0;
  const timeLeft = (s.endsAtTick - Math.max(tick, s.startTick)) / TICK_RATE;
  const teams = isTeamMode(s);
  const myTeam = s.me !== null ? teamOf(s, s.me) : null;
  const ts = s.teamScores ?? { red: 0, blue: 0 };
  const clock = formatClock(timeLeft);
  // v14 TDM: "RED 12 — 9 BLUE" instead of the leader's score.
  const matchTeams =
    s.phase === 'playing' && teams
      ? { clock, red: ts.red, blue: ts.blue, limit: s.settings.scoreLimit, myTeam }
      : null;
  const matchBar =
    s.phase !== 'playing'
      ? ''
      : matchTeams
        ? `${clock}   RED ${ts.red} — ${ts.blue} BLUE  (to ${s.settings.scoreLimit})`
        : `${clock}   You ${myKills} · Leader ${leader} / ${s.settings.scoreLimit}`;
  const teamColorOf = (id: PlayerId) => {
    const t = teamOf(s, id);
    return t ? teamColor(t) : null;
  };
  const mySwitch = teamSwitch(s);
  const lobbyRows: LobbyRow[] = s.players.map((p) => ({
    id: p.id,
    nickname: p.nickname,
    cls: CLASS_LABEL[p.cls],
    color: colorHex(p.color),
    host: p.id === s.hostId,
    me: p.id === s.me,
    team: teams ? (p.team ?? null) : null,
  }));
  const showScoreboard = screen === 'game' && s.scoreboardHeld && !(s.menuOpen || s.settingsOpen);

  const alive = !!f?.alive && s.phase === 'playing';
  // The secondary slot holds the pistol or (s17) the revolver.
  const secondaryName = WEAPONS[f?.secondary ?? DEFAULT_SECONDARY].name;
  const holdingPistol = !!f && f.weapon === (f.secondary ?? DEFAULT_SECONDARY);
  // The map pickup guns live in a third slot. The Rocket Launcher's ammo reads "1 / 2" (rocket loaded
  // / spare); the Flamethrower's reads its fuel, "57%".
  const special = f?.special ?? null;
  const specialWeapon = special ? (special.weapon ?? 'rocket') : null;
  const holdingSpecial = !!f && f.weapon === specialWeapon;
  const specialAmmo = special && specialWeapon ? specialAmmoText(specialWeapon, special) : '';
  const specialText = specialWeapon ? `${WEAPONS[specialWeapon].name} ${specialAmmo}` : '';
  const sniperAds = !!f && f.weapon === 'sniper' && f.adsT >= SCOPE_AT && alive;
  const overlay = s.menuOpen || s.settingsOpen;

  const death =
    screen === 'game' && s.phase === 'playing' && !alive && s.me !== null
      ? s.death
        ? {
            killer: name(s.death.killerId),
            weapon: WEAPON_LABEL[s.death.weapon],
            respawnText: `Respawning in ${Math.max(0, (RESPAWN_MS - (now - s.death.at)) / 1000).toFixed(1)} s`,
            myClass,
            mySecondary,
          }
        : { killer: '', weapon: '', respawnText: 'Spawning…', myClass, mySecondary }
      : null;

  const net: string[] = [];
  if (opts.showFps && f?.fps != null) net.push(`${Math.round(f.fps)} fps`);
  if (opts.showPing && f?.pingMs != null) net.push(`${Math.round(f.pingMs)} ms`);
  return {
    screen,
    connecting: s.connection === 'connecting',
    joinError: s.joinError,
    lobby: {
      isHost: s.me !== null && s.me === s.hostId,
      me: s.me,
      players: lobbyRows,
      teams: teams ? groupByTeam(lobbyRows, (r) => r.team, null, null) : null,
      teamSwitch: mySwitch,
      myClass,
      mySecondary,
      colors,
      settings: { ...s.settings },
    },
    countdown,
    hud: {
      visible: screen === 'game' && alive,
      shield: f ? barPercent(f.shield, HEALTH.maxShield) : 0,
      health: f ? barPercent(f.health, HEALTH.maxHealth) : 0,
      shieldText: f ? String(Math.ceil(f.shield)) : '0',
      healthText: f ? String(Math.ceil(f.health)) : '0',
      lowHealth: !!f && f.health <= 30,
      ammoText: f
        ? holdingSpecial
          ? specialAmmo
          : holdingPistol
            ? `${f.pistolMag} / ${f.pistolReserve}`
            : `${f.mag} / ${f.reserve}`
        : '',
      weaponText: f ? WEAPONS[f.weapon].name : '',
      // The other gun's ammo, in small text.
      pistolText: !f
        ? ''
        : holdingSpecial
          ? `${WEAPONS[f.cls].name} ${f.mag} / ${f.reserve}  ·  ${secondaryName} ${f.pistolMag} / ${f.pistolReserve}`
          : (holdingPistol
              ? `${WEAPONS[f.cls].name} ${f.mag} / ${f.reserve}`
              : `${secondaryName} ${f.pistolMag} / ${f.pistolReserve}`) +
            (specialText ? `  ·  ${specialText}` : ''),
      throwablesText: throwablesText(f),
      reloading: !!f?.reloading,
      matchBar,
      matchTeams,
      interactPrompt: alive ? (f?.interactPrompt ?? null) : null,
      protected: alive && !!f?.spawnProtected,
      burning: alive && !!f?.burning,
      jet: alive ? jetMeter(f) : null,
      netText: net.join('  '),
    },
    crosshair: {
      visible: alive && !sniperAds && !overlay && !s.scoreboardHeld,
      gapPx: f ? crosshairGapPx(f.spreadDeg, f.hfovDeg, opts.viewportWidth) : 4,
    },
    scope: sniperAds && !overlay,
    hitMarker: s.hitMarker
      ? { kind: s.hitMarker.kind, opacity: fade(s.hitMarker.at, now, HIT_MARKER_MS) }
      : null,
    damageNumbers: damageNumberViews(
      s.damageNumbers,
      now,
      alive && opts.showDamageNumbers !== false,
    ),
    damageArcs: alive
      ? s.damageArcs.map((d) => ({
          cssDeg: damageArcCssDeg(d.fromDir, f!.yaw),
          opacity: fade(d.at, now, DAMAGE_ARC_MS),
        }))
      : [],
    radar:
      screen === 'game' && alive && f?.radar
        ? {
            x: f.radar.x,
            z: f.radar.z,
            yaw: f.yaw,
            hfovDeg: f.hfovDeg,
            pings: f.radar.pings,
            ...(f.radar.mates && f.radar.mates.length > 0 ? { mates: f.radar.mates } : {}),
            now,
          }
        : null,
    killFeed:
      screen === 'game'
        ? s.killFeed.map((k, i, arr) => ({
            key: k.key,
            killer: name(k.killerId),
            victim: name(k.victimId),
            killerColor: colorOf(k.killerId),
            victimColor: colorOf(k.victimId),
            killerTeamColor: teamColorOf(k.killerId),
            victimTeamColor: teamColorOf(k.victimId),
            weapon: WEAPON_LABEL[k.weapon],
            headshot: k.headshot,
            mine: k.killerId === s.me || k.victimId === s.me,
            opacity: keptRow(i, arr.length) ? 1 : Math.min(1, fade(k.at, now, KILL_FEED_MS) * 4),
          }))
        : [],
    death: overlay ? null : death,
    scoreboard: showScoreboard ? rows : null,
    scoreboardTeams:
      showScoreboard && teams ? groupByTeam(rows, (r) => r.team, s.teamScores, myTeam) : null,
    results: screen === 'results' && s.results ? buildResults(s) : null,
    menuOpen: s.menuOpen && s.connection === 'joined',
    menuColors: s.menuOpen && s.connection === 'joined' && s.me !== null && !alive ? colors : null,
    menuSecondary: s.menuOpen && s.connection === 'joined' && s.me !== null ? mySecondary : null,
    menuTeam: s.menuOpen && s.connection === 'joined' && s.me !== null && !alive ? mySwitch : null,
    settingsOpen: s.settingsOpen,
    wantsPointerLock: screen === 'game' && !overlay,
  };
}

function buildResults(s: UiState): NonNullable<UiView['results']> {
  const r = s.results!;
  const winners = new Set(r.winnerIds);
  const iWon = s.me !== null && winners.has(s.me);
  const winnerNames = r.stats.filter((st) => winners.has(st.id)).map((st) => st.nickname);
  let title =
    winnerNames.length === 0
      ? 'Match over'
      : iWon
        ? winnerNames.length > 1
          ? 'Shared win!'
          : 'You win!'
        : `${winnerNames.join(' & ')} ${winnerNames.length > 1 ? 'win' : 'wins'}`;
  let subtitle = '';
  const tdm = r.teams !== undefined;
  const myTeam = r.stats.find((st) => st.id === s.me)?.team ?? null;
  if (r.teams) {
    const w = r.winnerTeam ?? null;
    title =
      w === null
        ? 'Draw'
        : `${TDM.names[w]} team wins${myTeam === w ? ' — you win!' : myTeam ? ' — you lose' : ''}`;
    subtitle = `RED ${r.teams.red} — ${r.teams.blue} BLUE`;
  }
  const rows: ResultRow[] = r.stats.map((st, i) => ({
    rank: i + 1,
    nickname: st.nickname,
    // TDM: everyone on the winning team, leavers included.
    winner: tdm ? st.team !== undefined && st.team === r.winnerTeam : winners.has(st.id),
    me: st.id === s.me,
    kills: st.kills,
    deaths: st.deaths,
    kd: st.kd.toFixed(2),
    damage: Math.round(st.damageDealt),
    headshots: st.headshots,
    accuracy: formatPercent(st.accuracy),
    left: st.left,
    team: tdm ? (st.team ?? null) : null,
  }));
  return {
    title,
    subtitle,
    rows,
    teams:
      r.teams !== undefined
        ? groupByTeam(rows, (x) => x.team, r.teams, myTeam, r.winnerTeam ?? myTeam)
        : null,
  };
}

export interface JetMeter {
  /** Fuel left, 0..100 percent. */
  fill: number;
  /** Thrust on (brighter bar). */
  jetting: boolean;
}

/** s17 jetpack fuel meter (doc 11): shown while the tank isn't full or thrust is on. */
export function jetMeter(f: LocalFrame | null | undefined): JetMeter | null {
  if (!f || f.jetFuel === undefined) return null;
  const fill = Math.round(Math.max(0, Math.min(1, f.jetFuel)) * 100);
  const jetting = f.jetting === true;
  return fill < 100 || jetting ? { fill, jetting } : null;
}

/** v11 throwables readout (doc 11): grenade and knife counts, '' without a frame or counts. */
export function throwablesText(f: LocalFrame | null | undefined): string {
  if (!f || f.grenades === undefined || f.knives === undefined) return '';
  return `Grenade ${f.grenades}  ·  Knife ${f.knives}`;
}

/** HUD ammo of a special gun: rockets "1 / 2", or the Flamethrower's fuel as a percentage, "57%". */
export function specialAmmoText(
  weapon: SpecialWeaponId,
  ammo: { mag: number; reserve: number },
): string {
  const stats = weaponStats(weapon);
  if (stats.flame) {
    const full = stats.magSize;
    return `${Math.max(0, Math.min(100, Math.ceil((ammo.mag / full) * 100)))}%`;
  }
  return `${ammo.mag} / ${ammo.reserve}`;
}
