// DOM for every screen. Built once; render(view) only updates what changed. All decisions are
// made in model.ts (tested); this file just mirrors UiView into elements.
import {
  CLASS_IDS,
  SECONDARY_IDS,
  GAME_MODE_IDS,
  MATCH_MAP_IDS,
  SETTINGS,
  TDM,
  isMapId,
  maps,
  scoreLimitRange,
} from '@game/shared';
import type { ClassId, GameModeId, MatchSettings, SecondaryId, TeamId } from '@game/shared';
import { VOLUME_RANGE } from '../audio/logic';
import type { Action } from '../input/bindings';
import { MAX_FOV, MIN_FOV } from '../render/fpCamera';
import { PRESETS } from '../render/presets';
import type { PresetId } from '../render/presets';
import { h, replaceIfChanged, setStyle, setText, show, toggleClass } from './dom';
import { controllerSection } from './controllerSettings';
import { DAMAGE_NUMBERS_MAX, DAMAGE_NUMBER_STACK_PX } from './damageNumbers';
import { CLASS_LABEL, SECONDARY_LABEL } from './format';
import { RadarView } from './radarView';
import type { ColorSwatch, ScoreRow, TeamGroup, TeamSwitch, UiView } from './model';
import { ADS_MULT_RANGE, SENSITIVITY_RANGE, keyLabel, rebind } from './settings';
import type { ClientSettings } from './types';

export interface ViewCallbacks {
  join(nickname: string, code: string): void;
  selectClass(cls: ClassId): void;
  /** v15 (s17): pistol or revolver for the next spawn. */
  selectSecondary(secondary: SecondaryId): void;
  selectColor(color: number): void;
  /** v14 Team Deathmatch. */
  selectTeam(team: TeamId): void;
  updateSettings(s: MatchSettings): void;
  startMatch(): void;
  kick(id: number): void;
  resume(): void;
  leave(): void;
  openSettings(): void;
  closeSettings(): void;
  changeSettings(s: ClientSettings): void;
  rememberedNickname: string;
}

const ACTION_LABEL: Record<Action, string> = {
  forward: 'Move forward',
  back: 'Move back',
  left: 'Strafe left',
  right: 'Strafe right',
  fire: 'Fire',
  ads: 'Aim down sights',
  jump: 'Jump',
  crouch: 'Crouch',
  sprint: 'Sprint',
  reload: 'Reload',
  melee: 'Melee',
  interact: 'Interact / swap',
  switchWeapon: 'Switch weapon',
  selectPrimary: 'Primary',
  selectPistol: 'Secondary (pistol / revolver)',
  selectSpecial: 'Special weapon (map pickup)',
  throwGrenade: 'Throw sticky grenade',
  throwKnife: 'Throw knife',
  scoreboard: 'Scoreboard',
};

const mapName = (id: string) => (isMapId(id) ? maps[id].name : id);

const MODE_LABEL: Record<GameModeId, string> = {
  ffa: 'Free-for-all',
  tdm: 'Team Deathmatch',
};

export class UiDom {
  readonly root: HTMLDivElement;
  private readonly cb: ViewCallbacks;

  // Join
  private readonly joinEl: HTMLDivElement;
  private readonly nickInput: HTMLInputElement;
  private readonly codeInput: HTMLInputElement;
  private readonly joinBtn: HTMLButtonElement;
  private readonly joinErr: HTMLDivElement;

  // Lobby
  private readonly lobbyEl: HTMLDivElement;
  private readonly lobbyList: HTMLUListElement;
  /** v14 TDM: Red / Blue columns and the Switch team button (replace the flat list). */
  private readonly lobbyTeams: HTMLDivElement;
  private readonly lobbySwitch: HTMLButtonElement;
  private readonly modeSel: HTMLSelectElement;
  /** Mode the score-limit options were built for. */
  private scoreMode: GameModeId | null = null;
  private readonly lobbyClasses: HTMLDivElement;
  private readonly lobbySecondaries: HTMLDivElement;
  private readonly lobbyColors: HTMLDivElement;
  private readonly mapSel: HTMLSelectElement;
  private readonly scoreSel: HTMLSelectElement;
  private readonly timeSel: HTMLSelectElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly hostHint: HTMLDivElement;

  // HUD
  private readonly hudEl: HTMLDivElement;
  private readonly radar = new RadarView();
  private readonly shieldFill: HTMLElement;
  private readonly shieldNum: HTMLElement;
  private readonly healthBar: HTMLElement;
  private readonly healthFill: HTMLElement;
  private readonly healthNum: HTMLElement;
  private readonly ammoCount: HTMLElement;
  private readonly ammoWeapon: HTMLElement;
  private readonly ammoOther: HTMLElement;
  private readonly ammoThrowables: HTMLElement;
  private readonly ammoReload: HTMLElement;
  private readonly matchBar: HTMLElement;
  private readonly killFeed: HTMLElement;
  private readonly prompt: HTMLElement;
  private readonly badge: HTMLElement;
  /** s15: orange screen-edge tint while on fire. */
  private readonly burnEl: HTMLElement;
  /** s17: jetpack fuel meter under the crosshair. */
  private readonly jetEl: HTMLElement;
  private readonly jetFill: HTMLElement;
  private readonly net: HTMLElement;
  private readonly crosshair: HTMLElement;
  private readonly hitEl: HTMLElement;
  /** Fixed pool of damage-number spans (DAMAGE_NUMBERS_MAX), updated in place. */
  private readonly dmgEls: HTMLElement[];
  private readonly arcs: HTMLElement;
  private readonly scope: HTMLElement;
  private readonly countdownWrap: HTMLElement;
  private readonly countdown: HTMLElement;

  // Overlays
  private readonly deathEl: HTMLDivElement;
  private readonly deathKilled: HTMLElement;
  private readonly deathTimer: HTMLElement;
  private readonly deathClasses: HTMLDivElement;
  private readonly deathSecondaries: HTMLDivElement;
  private readonly scoreWrap: HTMLElement;
  private readonly scoreBody: HTMLTableSectionElement;
  private readonly resultsWrap: HTMLElement;
  private readonly resultsTitle: HTMLElement;
  private readonly resultsBody: HTMLTableSectionElement;
  private readonly menuWrap: HTMLElement;
  private readonly menuColors: HTMLDivElement;
  private readonly menuColorsWrap: HTMLDivElement;
  private readonly menuSecondaries: HTMLDivElement;
  private readonly menuSecondaryWrap: HTMLDivElement;
  private readonly menuTeamBtn: HTMLButtonElement;
  private readonly resultsSub: HTMLElement;
  private readonly resultsTable: HTMLElement;
  private readonly resultsTeams: HTMLElement;
  private readonly scoreTable: HTMLElement;
  private readonly scoreTeams: HTMLElement;
  private readonly settingsWrap: HTMLElement;
  private readonly settingsBody: HTMLElement;

  private settings: ClientSettings | null = null;
  private capturing: Action | null = null;

  constructor(cb: ViewCallbacks) {
    this.cb = cb;
    this.root = h('div', { class: 'ui' });

    // ---- Join ----
    this.nickInput = h('input', {
      type: 'text',
      maxlength: 16,
      autocomplete: 'nickname',
      value: cb.rememberedNickname,
    });
    this.codeInput = h('input', { type: 'password', autocomplete: 'off', maxlength: 128 });
    this.joinBtn = h('button', { class: 'primary', type: 'submit', text: 'Join' });
    this.joinErr = h('div', { class: 'error', role: 'alert' });
    const form = h(
      'form',
      {
        class: 'panel join',
        onsubmit: (e) => {
          e.preventDefault();
          cb.join(this.nickInput.value, this.codeInput.value);
        },
      },
      h('h1', { text: 'Browser FPS' }),
      h('label', { text: 'Nickname' }),
      this.nickInput,
      h('label', { text: 'Invite code' }),
      this.codeInput,
      this.joinBtn,
      this.joinErr,
    );
    this.joinEl = h('div', { class: 'center' }, form);

    // ---- Lobby ----
    this.lobbyList = h('ul');
    this.lobbyTeams = h('div', { class: 'teamcols' });
    this.lobbySwitch = h('button', { class: 'small', text: 'Switch team' });
    this.lobbyClasses = this.classButtons();
    this.lobbySecondaries = this.secondaryButtons();
    this.lobbyColors = h('div', { class: 'colors' });
    const sel = (onchange: () => void) => h('select', { onchange });
    const changed = () =>
      cb.updateSettings({
        mode: this.modeSel.value as GameModeId,
        map: this.mapSel.value,
        scoreLimit: Number(this.scoreSel.value),
        timeLimitSec: Number(this.timeSel.value),
      });
    // A new mode starts from that mode's default score limit (FFA 20 kills, TDM 40 team kills).
    this.modeSel = sel(() => {
      const mode = this.modeSel.value as GameModeId;
      this.fillScoreOptions(mode);
      this.scoreSel.value = String(scoreLimitRange(mode).default);
      changed();
    });
    for (const id of GAME_MODE_IDS)
      this.modeSel.append(h('option', { value: id, text: MODE_LABEL[id] }));
    this.mapSel = sel(changed);
    for (const id of MATCH_MAP_IDS) {
      this.mapSel.append(
        h('option', {
          value: id,
          disabled: !isMapId(id),
          text: isMapId(id) ? mapName(id) : `${id} (coming soon)`,
        }),
      );
    }
    this.scoreSel = sel(changed);
    this.fillScoreOptions('ffa');
    this.timeSel = sel(changed);
    const tl = SETTINGS.timeLimitSec;
    for (let v = tl.min; v <= tl.max; v += tl.step)
      this.timeSel.append(h('option', { value: v, text: `${v / 60} min` }));
    this.startBtn = h('button', {
      class: 'primary start',
      text: 'Start Match',
      onclick: () => cb.startMatch(),
    });
    this.hostHint = h('div', { class: 'muted' });
    this.lobbyEl = h(
      'div',
      { class: 'center' },
      h(
        'div',
        { class: 'panel lobby' },
        h(
          'div',
          {},
          h('h2', { text: 'Players' }),
          this.lobbyList,
          this.lobbyTeams,
          h('label', { text: 'Your class' }),
          this.lobbyClasses,
          h('label', { text: 'Your secondary' }),
          this.lobbySecondaries,
          h('label', { text: 'Your color' }),
          this.lobbyColors,
        ),
        h(
          'div',
          {},
          h('h2', { text: 'Match' }),
          h('label', { text: 'Mode' }),
          this.modeSel,
          h('label', { text: 'Map' }),
          this.mapSel,
          h('label', { text: 'Score limit' }),
          this.scoreSel,
          h('label', { text: 'Time limit' }),
          this.timeSel,
          this.startBtn,
          this.hostHint,
          h(
            'div',
            { class: 'row', style: 'margin-top:12px' },
            h('button', { class: 'small', text: 'Settings', onclick: () => cb.openSettings() }),
          ),
        ),
      ),
    );

    // ---- HUD ----
    this.shieldFill = h('i');
    this.shieldNum = h('span');
    this.healthFill = h('i');
    this.healthNum = h('span');
    this.healthBar = h('div', { class: 'bar health' }, this.healthFill, this.healthNum);
    this.ammoCount = h('div', { class: 'count' });
    this.ammoWeapon = h('div');
    this.ammoOther = h('div', { class: 'muted' });
    this.ammoThrowables = h('div', { class: 'throwables' });
    this.ammoReload = h('div', { class: 'reloading', text: 'Reloading…' });
    this.matchBar = h('div', { class: 'matchbar' });
    this.killFeed = h('div', { class: 'killfeed' });
    this.prompt = h('div', { class: 'prompt' });
    this.badge = h('div', { class: 'badge', text: 'Protected' });
    this.burnEl = h('div', { class: 'burning' });
    this.jetFill = h('i');
    this.jetEl = h('div', { class: 'jet' }, this.jetFill);
    this.net = h('div', { class: 'net' });
    this.crosshair = h(
      'div',
      { class: 'xh' },
      h('i', { class: 't' }),
      h('i', { class: 'b' }),
      h('i', { class: 'l' }),
      h('i', { class: 'r' }),
      h('i', { class: 'd' }),
    );
    this.hitEl = h('div', { class: 'hit' }, h('i'), h('i'), h('i'), h('i'));
    this.dmgEls = Array.from({ length: DAMAGE_NUMBERS_MAX }, () =>
      h('span', { class: 'dmgnum', style: 'display:none' }),
    );
    this.arcs = h('div', { class: 'arcs' });
    this.scope = h('div', { class: 'scope' });
    this.countdown = h('div', { class: 'countdown' });
    this.countdownWrap = h('div', { class: 'center' }, this.countdown);
    this.hudEl = h(
      'div',
      { class: 'hud' },
      this.burnEl,
      this.scope,
      h(
        'div',
        { class: 'bars' },
        h('div', { class: 'bar shield' }, this.shieldFill, this.shieldNum),
        this.healthBar,
      ),
      h(
        'div',
        { class: 'ammo' },
        this.ammoReload,
        this.ammoCount,
        this.ammoWeapon,
        this.ammoOther,
        this.ammoThrowables,
      ),
      this.crosshair,
      this.jetEl,
      this.hitEl,
      h('div', { class: 'dmgnums' }, ...this.dmgEls),
      this.arcs,
      this.prompt,
      this.badge,
      this.radar.el,
    );

    // ---- Death ----
    this.deathKilled = h('div', { class: 'killed' });
    this.deathTimer = h('div', { class: 'muted' });
    this.deathClasses = this.classButtons();
    this.deathSecondaries = this.secondaryButtons();
    this.deathEl = h(
      'div',
      { class: 'panel death' },
      this.deathKilled,
      this.deathTimer,
      h('label', { text: 'Next life (1 / 2 / 3 / 4)' }),
      this.deathClasses,
      h('label', { text: 'Secondary (5 / 6)' }),
      this.deathSecondaries,
    );

    // ---- Scoreboard ----
    this.scoreBody = h('tbody');
    this.scoreTable = h(
      'table',
      {},
      h('thead', {}, headRow(['#', 'Player', 'Kills', 'Deaths', 'K/D', 'Damage', 'Ping'])),
      this.scoreBody,
    );
    this.scoreTeams = h('div');
    this.scoreWrap = h(
      'div',
      { class: 'center' },
      h('div', { class: 'panel scoreboard' }, this.scoreTable, this.scoreTeams),
    );

    // ---- Results ----
    this.resultsTitle = h('h1');
    this.resultsSub = h('div', { class: 'teamscore' });
    this.resultsBody = h('tbody');
    this.resultsTeams = h('div');
    this.resultsWrap = h(
      'div',
      { class: 'center' },
      h(
        'div',
        { class: 'panel results' },
        this.resultsTitle,
        this.resultsSub,
        (this.resultsTable = h(
          'table',
          {},
          h(
            'thead',
            {},
            headRow(['#', 'Player', 'Kills', 'Deaths', 'K/D', 'Damage', 'Headshots', 'Accuracy']),
          ),
          this.resultsBody,
        )),
        this.resultsTeams,
        h('div', {
          class: 'muted',
          style: 'margin-top:10px',
          text: 'Back to the lobby in a moment…',
        }),
      ),
    );

    // ---- Esc menu ----
    this.menuColors = h('div', { class: 'colors' });
    this.menuColorsWrap = h('div', {}, h('label', { text: 'Your color' }), this.menuColors);
    this.menuTeamBtn = h('button', { text: 'Switch team' });
    this.menuSecondaries = this.secondaryButtons();
    this.menuSecondaryWrap = h(
      'div',
      {},
      h('label', { text: 'Secondary (next spawn)' }),
      this.menuSecondaries,
    );
    this.menuWrap = h(
      'div',
      { class: 'center' },
      h(
        'div',
        { class: 'panel menu' },
        h('h2', { text: 'Paused' }),
        h('div', { class: 'muted', text: 'The match keeps going.' }),
        this.menuColorsWrap,
        this.menuSecondaryWrap,
        this.menuTeamBtn,
        h('button', { class: 'primary', text: 'Resume', onclick: () => cb.resume() }),
        h('button', { text: 'Settings', onclick: () => cb.openSettings() }),
        h('button', { text: 'Leave', onclick: () => cb.leave() }),
      ),
    );

    // ---- Settings ----
    this.settingsBody = h('div');
    this.settingsWrap = h(
      'div',
      { class: 'center' },
      h(
        'div',
        { class: 'panel settings' },
        h('h2', { text: 'Settings' }),
        this.settingsBody,
        h(
          'div',
          { class: 'row', style: 'margin-top:16px' },
          h('div', { class: 'grow' }),
          h('button', { class: 'primary', text: 'Done', onclick: () => cb.closeSettings() }),
        ),
      ),
    );

    this.root.append(
      this.hudEl,
      this.countdownWrap,
      this.killFeed,
      this.matchBar,
      this.net,
      this.deathEl,
      this.scoreWrap,
      this.joinEl,
      this.lobbyEl,
      this.resultsWrap,
      this.menuWrap,
      this.settingsWrap,
    );
  }

  private classButtons(): HTMLDivElement {
    const wrap = h('div', { class: 'classes' });
    for (const cls of CLASS_IDS) {
      wrap.append(
        h('button', {
          'data-cls': cls,
          text: CLASS_LABEL[cls],
          onclick: () => this.cb.selectClass(cls),
        }),
      );
    }
    return wrap;
  }

  /** s17: Pistol / Revolver buttons (applies at the next spawn). */
  private secondaryButtons(): HTMLDivElement {
    const wrap = h('div', { class: 'classes' });
    for (const sec of SECONDARY_IDS) {
      wrap.append(
        h('button', {
          'data-sec': sec,
          text: SECONDARY_LABEL[sec],
          onclick: () => this.cb.selectSecondary(sec),
        }),
      );
    }
    return wrap;
  }

  private markSecondary(wrap: HTMLElement, sec: SecondaryId): void {
    for (const b of Array.from(wrap.children) as HTMLElement[])
      toggleClass(b, 'selected', b.dataset.sec === sec);
  }

  /** Rebuilds a color picker when the swatches change (taken / mine). */
  private renderColors(wrap: HTMLElement, colors: ColorSwatch[]): void {
    replaceIfChanged(wrap, JSON.stringify(colors), () =>
      colors.map((c) =>
        h('button', {
          class: 'swatch' + (c.mine ? ' selected' : '') + (c.takenBy ? ' taken' : ''),
          style: `--c:${c.hex}`,
          title: c.takenBy ? `${c.name} (${c.takenBy})` : c.name,
          'aria-label': c.name,
          disabled: c.takenBy !== null,
          onclick: () => {
            if (!c.mine && !c.takenBy) this.cb.selectColor(c.index);
          },
        }),
      ),
    );
  }

  /** Score-limit options for a mode (FFA: a player's kills; TDM: a team's kills). */
  private fillScoreOptions(mode: GameModeId): void {
    if (this.scoreMode === mode) return;
    this.scoreMode = mode;
    const r = scoreLimitRange(mode);
    const unit = mode === 'tdm' ? 'team kills' : 'kills';
    this.scoreSel.replaceChildren();
    for (let v = r.min; v <= r.max; v += r.step)
      this.scoreSel.append(h('option', { value: v, text: `${v} ${unit}` }));
  }

  /** v14: a Switch team button: label, enabled state and click target. */
  private renderSwitch(btn: HTMLButtonElement, sw: TeamSwitch | null): void {
    show(btn, sw !== null);
    if (!sw) return;
    setText(btn, `Switch to ${sw.otherName}`);
    btn.disabled = !sw.allowed;
    btn.title = sw.allowed ? '' : 'Teams would be uneven';
    btn.onclick = () => this.cb.selectTeam(sw.other);
  }

  private markClass(wrap: HTMLElement, cls: ClassId): void {
    for (const b of Array.from(wrap.children) as HTMLElement[])
      toggleClass(b, 'selected', b.dataset.cls === cls);
  }

  /** True while waiting for a key to bind (the game should ignore input then). */
  get capturingKey(): boolean {
    return this.capturing !== null;
  }

  render(v: UiView): void {
    // Join
    show(this.joinEl, v.screen === 'join');
    if (v.screen === 'join') {
      this.joinBtn.disabled = v.connecting;
      setText(this.joinBtn, v.connecting ? 'Joining…' : 'Join');
      setText(this.joinErr, v.joinError ?? '');
    }

    // Lobby
    show(this.lobbyEl, v.screen === 'lobby' && !v.settingsOpen);
    if (v.screen === 'lobby') {
      const L = v.lobby;
      const row = (p: (typeof L.players)[number]) =>
        h(
          'li',
          { class: p.me ? 'me' : '' },
          h('span', { class: 'crown', text: p.host ? '♛' : '' }),
          dot(p.color),
          h('span', { class: 'grow', text: p.nickname + (p.me ? ' (you)' : '') }),
          h('span', { class: 'muted', text: p.cls }),
          L.isHost && !p.me
            ? h('button', { class: 'small', text: 'Kick', onclick: () => this.cb.kick(p.id) })
            : null,
        );
      show(this.lobbyList, L.teams === null);
      show(this.lobbyTeams, L.teams !== null);
      if (L.teams === null) {
        replaceIfChanged(this.lobbyList, JSON.stringify([L.players, L.isHost]), () =>
          L.players.map(row),
        );
      } else {
        const teams = L.teams;
        replaceIfChanged(this.lobbyTeams, JSON.stringify([teams, L.isHost]), () => [
          ...teams.map((t) =>
            h(
              'div',
              { class: 'teamcol', style: `--team:${t.color}` },
              h('h3', { text: `${t.name} (${t.rows.length})` }),
              h('ul', {}, ...t.rows.map(row)),
            ),
          ),
          this.lobbySwitch,
        ]);
        this.renderSwitch(this.lobbySwitch, L.teamSwitch);
      }
      this.markClass(this.lobbyClasses, L.myClass);
      this.markSecondary(this.lobbySecondaries, L.mySecondary);
      this.renderColors(this.lobbyColors, L.colors);
      const mode = L.settings.mode ?? 'ffa';
      if (document.activeElement !== this.scoreSel) this.fillScoreOptions(mode);
      for (const [el, val] of [
        [this.modeSel, mode],
        [this.mapSel, L.settings.map],
        [this.scoreSel, String(L.settings.scoreLimit)],
        [this.timeSel, String(L.settings.timeLimitSec)],
      ] as const) {
        if (el.value !== val && document.activeElement !== el) el.value = val;
        el.disabled = !L.isHost;
      }
      show(this.startBtn, L.isHost);
      setText(
        this.hostHint,
        L.isHost
          ? L.players.length < 2
            ? 'Waiting for more players (the server may require 2).'
            : 'You are the host.'
          : 'Waiting for the host to start the match.',
      );
    }

    // HUD
    const game = v.screen === 'game';
    show(this.hudEl, game);
    show(this.killFeed, game);
    show(this.matchBar, game && v.hud.matchBar !== '');
    show(this.net, v.screen !== 'join' && v.hud.netText !== '');
    setText(this.net, v.hud.netText);
    show(this.countdownWrap, v.countdown !== null);
    if (v.countdown !== null) setText(this.countdown, v.countdown);
    if (game) this.renderHud(v);

    // Death
    show(this.deathEl, v.death !== null);
    if (v.death) {
      setText(
        this.deathKilled,
        v.death.killer ? `Killed by ${v.death.killer} (${v.death.weapon})` : 'Pick your class',
      );
      setText(this.deathTimer, v.death.respawnText);
      this.markClass(this.deathClasses, v.death.myClass);
      this.markSecondary(this.deathSecondaries, v.death.mySecondary);
    }

    // Scoreboard
    show(this.scoreWrap, v.scoreboard !== null);
    show(this.scoreTable, v.scoreboardTeams === null);
    show(this.scoreTeams, v.scoreboardTeams !== null);
    const scoreRow = (r: ScoreRow, i: number) =>
      h(
        'tr',
        { class: r.me ? 'me' : '' },
        h('td', { text: String(i + 1) }),
        h('td', {}, dot(r.color), (r.host ? '♛ ' : '') + r.nickname),
        h('td', { text: String(r.kills) }),
        h('td', { text: String(r.deaths) }),
        h('td', { text: r.kd }),
        h('td', { text: String(r.damage) }),
        h('td', { text: r.ping }),
      );
    if (v.scoreboardTeams) {
      const groups = v.scoreboardTeams;
      replaceIfChanged(this.scoreTeams, JSON.stringify(groups), () =>
        groups.map((g) =>
          teamTable(
            g,
            ['#', 'Player', 'Kills', 'Deaths', 'K/D', 'Damage', 'Ping'],
            g.rows.map(scoreRow),
          ),
        ),
      );
    } else if (v.scoreboard) {
      replaceIfChanged(this.scoreBody, JSON.stringify(v.scoreboard), () =>
        v.scoreboard!.map(scoreRow),
      );
    }

    // Results
    show(this.resultsWrap, v.results !== null && !v.settingsOpen);
    if (v.results) {
      const res = v.results;
      setText(this.resultsTitle, res.title);
      setText(this.resultsSub, res.subtitle);
      show(this.resultsSub, res.subtitle !== '');
      show(this.resultsTable, res.teams === null);
      show(this.resultsTeams, res.teams !== null);
      const resultRow = (r: (typeof res.rows)[number], i?: number) =>
        h(
          'tr',
          { class: [r.me ? 'me' : '', r.winner ? 'winner' : ''].join(' ') },
          h('td', { text: String(i !== undefined ? i + 1 : r.rank) }),
          h('td', { text: r.nickname + (r.left ? ' (left)' : '') }),
          h('td', { text: String(r.kills) }),
          h('td', { text: String(r.deaths) }),
          h('td', { text: r.kd }),
          h('td', { text: String(r.damage) }),
          h('td', { text: String(r.headshots) }),
          h('td', { text: r.accuracy }),
        );
      if (res.teams) {
        const groups = res.teams;
        replaceIfChanged(this.resultsTeams, JSON.stringify(groups), () =>
          groups.map((g) =>
            teamTable(
              g,
              ['#', 'Player', 'Kills', 'Deaths', 'K/D', 'Damage', 'Headshots', 'Accuracy'],
              g.rows.map((r, i) => resultRow(r, i)),
            ),
          ),
        );
      } else {
        replaceIfChanged(this.resultsBody, JSON.stringify(res.rows), () =>
          res.rows.map((r) => resultRow(r)),
        );
      }
    }

    show(this.menuWrap, v.menuOpen && !v.settingsOpen);
    show(this.menuColorsWrap, v.menuColors !== null);
    show(this.menuSecondaryWrap, v.menuSecondary !== null);
    if (v.menuSecondary) this.markSecondary(this.menuSecondaries, v.menuSecondary);
    if (v.menuColors) this.renderColors(this.menuColors, v.menuColors);
    this.renderSwitch(this.menuTeamBtn, v.menuTeam);
    show(this.settingsWrap, v.settingsOpen);
  }

  private renderHud(v: UiView): void {
    const hud = v.hud;
    show(this.scope, v.scope);
    for (const el of [this.healthBar.parentElement!, this.ammoCount.parentElement!])
      show(el, hud.visible);
    if (hud.visible) {
      setStyle(this.shieldFill, 'width', `${hud.shield}%`);
      setText(this.shieldNum, hud.shieldText);
      setStyle(this.healthFill, 'width', `${hud.health}%`);
      setText(this.healthNum, hud.healthText);
      toggleClass(this.healthBar, 'low', hud.lowHealth);
      setText(this.ammoCount, hud.ammoText);
      setText(this.ammoWeapon, hud.weaponText);
      setText(this.ammoOther, hud.pistolText);
      setText(this.ammoThrowables, hud.throwablesText);
      show(this.ammoReload, hud.reloading);
    }
    if (hud.matchTeams) {
      const m = hud.matchTeams;
      replaceIfChanged(this.matchBar, hud.matchBar + (m.myTeam ?? ''), () => [
        h('span', { text: `${m.clock}   ` }),
        h('b', {
          class: 'team' + (m.myTeam === 'red' ? ' mine' : ''),
          style: `--team:${TDM.colors.red}`,
          text: `RED ${m.red}`,
        }),
        h('span', { text: ' — ' }),
        h('b', {
          class: 'team' + (m.myTeam === 'blue' ? ' mine' : ''),
          style: `--team:${TDM.colors.blue}`,
          text: `${m.blue} BLUE`,
        }),
        h('span', { class: 'muted', text: `  (to ${m.limit})` }),
      ]);
    } else setText(this.matchBar, hud.matchBar);
    show(this.prompt, hud.interactPrompt !== null);
    if (hud.interactPrompt) setText(this.prompt, hud.interactPrompt);
    show(this.badge, hud.protected);
    show(this.burnEl, hud.burning);
    show(this.jetEl, hud.jet !== null);
    if (hud.jet) {
      setStyle(this.jetFill, 'width', `${hud.jet.fill}%`);
      toggleClass(this.jetEl, 'on', hud.jet.jetting);
    }

    show(this.radar.el, v.radar !== null);
    if (v.radar) this.radar.draw(v.radar);

    show(this.crosshair, v.crosshair.visible);
    setStyle(this.crosshair, '--gap', `${v.crosshair.gapPx}px`);

    show(this.hitEl, v.hitMarker !== null);
    if (v.hitMarker) {
      this.hitEl.className = `hit ${v.hitMarker.kind}`;
      setStyle(this.hitEl, 'opacity', v.hitMarker.opacity.toFixed(2));
    }
    this.renderDamageNumbers(v);

    while (this.arcs.children.length < v.damageArcs.length)
      this.arcs.append(h('div', { class: 'arc' }));
    while (this.arcs.children.length > v.damageArcs.length) this.arcs.lastElementChild!.remove();
    v.damageArcs.forEach((a, i) => {
      const el = this.arcs.children[i] as HTMLElement;
      setStyle(el, 'transform', `rotate(${a.cssDeg}deg)`);
      setStyle(el, 'opacity', a.opacity.toFixed(2));
    });

    replaceIfChanged(this.killFeed, v.killFeed.map((k) => k.key).join(','), () =>
      v.killFeed.map((k) =>
        h(
          'div',
          { class: k.mine ? 'mine' : '', 'data-key': k.key },
          dot(k.killerColor),
          teamName(k.killer, k.killerTeamColor),
          h('span', { class: 'w', text: `[${k.weapon}]` }),
          // D147: a kill by a head hit is called out plainly, not just a small mark.
          k.headshot ? h('span', { class: 'hs', text: '◎ HEADSHOT' }) : null,
          dot(k.victimColor),
          teamName(k.victim, k.victimTeamColor),
        ),
      ),
    );
    v.killFeed.forEach((k, i) =>
      setStyle(this.killFeed.children[i] as HTMLElement, 'opacity', k.opacity.toFixed(2)),
    );
  }

  /** Damage numbers: newest at the base slot next to the hit marker, older ones stacked above. */
  private renderDamageNumbers(v: UiView): void {
    const list = v.damageNumbers;
    this.dmgEls.forEach((el, i) => {
      const d = list[list.length - 1 - i];
      show(el, !!d);
      if (!d) return;
      setText(el, d.text);
      if (el.className !== `dmgnum ${d.kind}`) el.className = `dmgnum ${d.kind}`;
      const y = -(d.risePx + i * DAMAGE_NUMBER_STACK_PX);
      setStyle(el, 'transform', `translate(0, ${y.toFixed(1)}px) scale(${d.scale.toFixed(2)})`);
      setStyle(el, 'opacity', d.opacity.toFixed(2));
    });
  }

  /** Rebuilds the settings form from `s` (on open and after each change). */
  renderSettings(s: ClientSettings): void {
    this.settings = s;
    const change = (next: ClientSettings) => this.cb.changeSettings(next);
    const range = (
      label: string,
      value: number,
      r: { min: number; max: number; step: number },
      set: (v: number) => ClientSettings,
    ) => {
      const out = h('span', { class: 'muted', text: String(value) });
      const input = h('input', {
        type: 'range',
        min: r.min,
        max: r.max,
        step: r.step,
        value,
        oninput: (e) => setText(out, (e.target as HTMLInputElement).value),
        onchange: (e) => change(set(Number((e.target as HTMLInputElement).value))),
      });
      return [h('div', { text: label }), input, out];
    };
    const select = <T extends string>(
      label: string,
      value: T,
      options: [T, string][],
      set: (v: T) => ClientSettings,
    ) => {
      const el = h('select', {
        onchange: (e) => change(set((e.target as HTMLSelectElement).value as T)),
      });
      for (const [v, text] of options) el.append(h('option', { value: v, text }));
      el.value = value;
      return [h('div', { text: label }), el, h('span')];
    };
    const check = (label: string, value: boolean, set: (v: boolean) => ClientSettings) => [
      h('div', { text: label }),
      h('input', {
        type: 'checkbox',
        checked: value,
        onchange: (e) => change(set((e.target as HTMLInputElement).checked)),
      }),
      h('span'),
    ];
    const withInput = (patch: Partial<ClientSettings['input']>): ClientSettings => ({
      ...s,
      input: { ...s.input, ...patch },
    });

    const grid = h(
      'div',
      { class: 'grid' },
      ...range('Mouse sensitivity', s.input.sensitivity, SENSITIVITY_RANGE, (v) =>
        withInput({ sensitivity: v }),
      ),
      ...range('ADS sensitivity ×', s.input.adsSensitivityMult, ADS_MULT_RANGE, (v) =>
        withInput({ adsSensitivityMult: v }),
      ),
      ...check('Invert Y', s.input.invertY, (v) => withInput({ invertY: v })),
      ...range('Field of view', s.fovDeg, { min: MIN_FOV, max: MAX_FOV, step: 1 }, (v) => ({
        ...s,
        fovDeg: v,
      })),
      ...select(
        'Aim (ADS)',
        s.input.adsMode,
        [
          ['hold', 'Hold'],
          ['toggle', 'Toggle'],
        ],
        (v) => withInput({ adsMode: v }),
      ),
      ...select(
        'Crouch',
        s.input.crouchMode,
        [
          ['hold', 'Hold'],
          ['toggle', 'Toggle'],
        ],
        (v) => withInput({ crouchMode: v }),
      ),
      ...select<PresetId>(
        'Graphics',
        s.preset,
        (Object.keys(PRESETS) as PresetId[]).map((p) => [p, p[0]!.toUpperCase() + p.slice(1)]),
        (v) => ({ ...s, preset: v }),
      ),
      ...check('Show FPS', s.showFps, (v) => ({ ...s, showFps: v })),
      ...check('Show ping', s.showPing, (v) => ({ ...s, showPing: v })),
      ...check('Damage numbers', s.showDamageNumbers, (v) => ({ ...s, showDamageNumbers: v })),
      ...range('Master volume', s.masterVolume, VOLUME_RANGE, (v) => ({ ...s, masterVolume: v })),
      ...range('Effects volume', s.sfxVolume, VOLUME_RANGE, (v) => ({ ...s, sfxVolume: v })),
    );

    const keys = h('div', { class: 'keys' });
    for (const action of Object.keys(ACTION_LABEL) as Action[]) {
      const codes = s.input.bindings[action];
      const btn = h('button', {
        class: 'small',
        text:
          this.capturing === action
            ? 'Press a key… (Esc cancels)'
            : codes.map(keyLabel).join(', ') || '—',
        onclick: () => this.captureKey(action),
      });
      keys.append(h('div', { text: ACTION_LABEL[action] }), btn);
    }
    this.settingsBody.replaceChildren(
      grid,
      h('h2', { text: 'Controls', style: 'margin-top:18px' }),
      keys,
      ...controllerSection(s, change, ACTION_LABEL),
    );
  }

  private captureKey(action: Action): void {
    if (!this.settings) return;
    this.capturing = action;
    this.renderSettings(this.settings);
    const done = (code: string | null) => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouse, true);
      const s = this.settings!;
      this.capturing = null;
      if (code)
        this.cb.changeSettings({
          ...s,
          input: { ...s.input, bindings: rebind(s.input.bindings, action, code) },
        });
      else this.renderSettings(s);
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      done(e.code === 'Escape' ? null : e.code);
    };
    const onMouse = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('button')) return; // the click that started capture
      e.preventDefault();
      e.stopPropagation();
      done(`Mouse${e.button}`);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
  }

  focusJoin(): void {
    (this.nickInput.value ? this.codeInput : this.nickInput).focus();
  }

  get nickname(): string {
    return this.nickInput.value;
  }
}

/** A player's color dot (v7), or nothing when the color is unknown. */
function dot(color: string | null): HTMLElement | null {
  return color ? h('i', { class: 'dot', style: `--c:${color}` }) : null;
}

/** A name, tinted with its team color in TDM (v14), plain text otherwise. */
function teamName(name: string, color: string | null): HTMLElement | string {
  return color ? h('span', { class: 'tn', style: `--team:${color}`, text: name }) : name;
}

/** v14 TDM: one team's table with a header showing the team name and total. */
function teamTable<Row>(g: TeamGroup<Row>, cols: string[], rows: HTMLElement[]): HTMLElement {
  return h(
    'div',
    { class: 'teamblock' + (g.mine ? ' mine' : ''), style: `--team:${g.color}` },
    h(
      'h3',
      {},
      h('span', { text: g.name }),
      h('span', { class: 'teamtotal', text: String(g.score) }),
    ),
    h('table', {}, h('thead', {}, headRow(cols)), h('tbody', {}, ...rows)),
  );
}

function headRow(cols: string[]): HTMLTableRowElement {
  return h('tr', {}, ...cols.map((c) => h('th', { text: c })));
}
