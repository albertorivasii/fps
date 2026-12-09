// UI stylesheet, injected once. Plain CSS over the canvas (doc 11).
export const UI_CSS = `
.ui { position: fixed; inset: 0; pointer-events: none; color: #e8eef4; font: 14px system-ui, sans-serif;
  user-select: none; z-index: 10; }
.ui * { box-sizing: border-box; }
.ui .panel { pointer-events: auto; background: rgba(12, 16, 20, 0.92); border: 1px solid #2a3440; border-radius: 8px;
  padding: 20px 24px; }
.ui .center { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
.ui h1 { margin: 0 0 16px; font-size: 28px; letter-spacing: 0.04em; }
.ui h2 { margin: 0 0 12px; font-size: 18px; }
.ui label { display: block; margin: 10px 0 4px; color: #9fb0c0; font-size: 12px; text-transform: uppercase; }
.ui input[type=text], .ui input[type=password], .ui select { width: 100%; padding: 8px 10px; font: inherit;
  color: inherit; background: #0b0f13; border: 1px solid #34414f; border-radius: 4px; }
.ui button { font: inherit; color: #e8eef4; background: #24313d; border: 1px solid #3c4b5a; border-radius: 4px;
  padding: 8px 14px; cursor: pointer; }
.ui button:hover:not(:disabled) { background: #2f4050; }
.ui button:disabled { opacity: 0.45; cursor: default; }
.ui button.primary { background: #2d6fd6; border-color: #3d80e6; }
.ui button.primary:hover:not(:disabled) { background: #3a7ce3; }
.ui button.selected { background: #2d6fd6; border-color: #6aa0f0; }
.ui button.small { padding: 3px 8px; font-size: 12px; }
.ui .error { color: #ff7a6b; min-height: 1.3em; margin-top: 10px; }
.ui .muted { color: #8796a5; font-size: 12px; }
.ui .row { display: flex; gap: 8px; align-items: center; }
.ui .grow { flex: 1; }

/* Join */
.ui .join { width: 340px; }
.ui .join button { width: 100%; margin-top: 16px; }

/* Lobby */
.ui .lobby { width: 640px; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
.ui .lobby ul { list-style: none; margin: 0; padding: 0; }
.ui .lobby li { display: flex; align-items: center; gap: 8px; padding: 6px 4px; border-bottom: 1px solid #1d2630; }
.ui .lobby li.me { color: #8fc0ff; }
.ui .crown { color: #f1c84b; width: 1.2em; }
.ui .classes { display: flex; gap: 6px; margin-top: 6px; }
.ui .classes button { flex: 1; padding: 8px 4px; }
.ui .colors { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.ui .swatch { width: 28px; height: 28px; padding: 0; border-radius: 50%; background: var(--c);
  border: 2px solid rgba(0,0,0,0.5); }
.ui .swatch:hover:not(:disabled) { background: var(--c); filter: brightness(1.15); }
.ui .swatch.selected { background: var(--c); border-color: #fff; box-shadow: 0 0 0 2px #2d6fd6; }
.ui .swatch.taken { opacity: 0.3; }
.ui .dot { display: inline-block; width: 0.7em; height: 0.7em; border-radius: 50%; background: var(--c);
  margin-right: 6px; vertical-align: baseline; flex: none; }
.ui .start { width: 100%; margin-top: 16px; padding: 12px; font-size: 16px; }

/* HUD */
.ui .hud { position: absolute; inset: 0; }
.ui .bars { position: absolute; left: 24px; bottom: 24px; width: 260px; }
.ui .bar { position: relative; height: 14px; background: rgba(0,0,0,0.5); border-radius: 3px; overflow: hidden; margin-top: 6px; }
.ui .bar > i { position: absolute; inset: 0 auto 0 0; display: block; }
.ui .bar.shield > i { background: #3fa3ff; }
.ui .bar.health > i { background: #f2f2f2; }
.ui .bar.health.low > i { background: #ff4b3a; }
.ui .bar > span { position: absolute; right: 6px; top: -1px; font-size: 11px; font-weight: 700; color: #0b0f13;
  text-shadow: 0 0 2px rgba(255,255,255,0.6); }
.ui .ammo { position: absolute; right: 24px; bottom: 24px; text-align: right; text-shadow: 0 1px 3px #000; }
.ui .ammo .count { font-size: 34px; font-weight: 700; font-variant-numeric: tabular-nums; }
.ui .ammo .reloading { color: #f1c84b; font-size: 13px; }
.ui .ammo .throwables { font-size: 13px; margin-top: 2px; color: #e8e2d0; font-variant-numeric: tabular-nums; }
.ui .matchbar { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); padding: 6px 14px;
  background: rgba(0,0,0,0.45); border-radius: 4px; white-space: pre; font-variant-numeric: tabular-nums; }
.ui .killfeed { position: absolute; top: 14px; right: 18px; display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
.ui .killfeed div { background: rgba(0,0,0,0.55); padding: 6px 14px; border-radius: 4px; font-size: 18px; font-weight: 600;
  white-space: nowrap; text-shadow: 0 1px 2px #000;
  /* Never reaches the centred match bar: very long name pairs are cut with an ellipsis. */
  max-width: calc(50vw - 160px); overflow: hidden; text-overflow: ellipsis; }
.ui .killfeed div.mine { background: rgba(45,111,214,0.6); }
.ui .killfeed .w { color: #c7d3de; margin: 0 9px; font-weight: 700; }
.ui .killfeed .hs { color: #ff5a4a; font-size: 1.1em; font-weight: 800; letter-spacing: 0.04em; margin: 0 9px 0 2px; }
.ui .killfeed .dot { width: 0.65em; height: 0.65em; }
.ui .prompt { position: absolute; left: 50%; top: 64%; transform: translateX(-50%); padding: 6px 12px;
  background: rgba(0,0,0,0.55); border-radius: 4px; }
.ui .burning { position: absolute; inset: 0; pointer-events: none;
  box-shadow: inset 0 0 120px 30px rgba(255,110,20,0.55); animation: burnflicker 0.22s ease-in-out infinite alternate; }
.ui .jet { position: absolute; left: 50%; top: calc(50% + 38px); width: 64px; height: 4px; transform: translateX(-50%);
  background: rgba(0,0,0,0.45); border-radius: 2px; overflow: hidden; pointer-events: none; }
.ui .jet > i { display: block; height: 100%; background: rgba(140,210,255,0.85); }
.ui .jet.on > i { background: #ffd27a; }
@keyframes burnflicker { from { opacity: 0.65; } to { opacity: 1; } }
.ui .badge { position: absolute; left: 50%; top: 70%; transform: translateX(-50%); color: #8fe3a0; font-weight: 700;
  letter-spacing: 0.08em; text-transform: uppercase; font-size: 12px; }
.ui .net { position: absolute; left: 16px; top: calc(var(--radar) + 24px); font-size: 12px; color: #b9c6d3; text-shadow: 0 1px 2px #000; }
.ui .countdown { font-size: 96px; font-weight: 800; text-shadow: 0 2px 12px #000; }
/* Radar (top-left, CoD-style): firing enemies only. --radar is also used to put .net under it. */
.ui { --radar: clamp(140px, 19vh, 210px); }
.ui .radar { position: absolute; left: 16px; top: 16px; width: var(--radar); height: var(--radar);
  border-radius: 50%; box-shadow: 0 0 8px rgba(0,0,0,0.5); }

/* Crosshair, hit marker, damage arcs, scope */
.ui .xh { position: absolute; left: 50%; top: 50%; width: 0; height: 0; --gap: 4px; }
.ui .xh i { position: absolute; background: #fff; box-shadow: 0 0 1px 1px rgba(0,0,0,0.6); display: block; }
.ui .xh .t { width: 2px; height: 9px; left: -1px; top: calc(-9px - var(--gap)); }
.ui .xh .b { width: 2px; height: 9px; left: -1px; top: var(--gap); }
.ui .xh .l { width: 9px; height: 2px; top: -1px; left: calc(-9px - var(--gap)); }
.ui .xh .r { width: 9px; height: 2px; top: -1px; left: var(--gap); }
.ui .xh .d { width: 2px; height: 2px; left: -1px; top: -1px; }
.ui .hit { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
.ui .hit i { position: absolute; width: 10px; height: 2px; background: #fff; display: block; left: -5px; top: -1px; }
.ui .hit i:nth-child(1) { transform: rotate(45deg) translateX(-10px); }
.ui .hit i:nth-child(2) { transform: rotate(45deg) translateX(10px); }
.ui .hit i:nth-child(3) { transform: rotate(-45deg) translateX(-10px); }
.ui .hit i:nth-child(4) { transform: rotate(-45deg) translateX(10px); }
.ui .hit.head i { background: #ff4b3a; }
.ui .hit.kill i { width: 16px; left: -8px; background: #ff4b3a; }
.ui .dmgnums { position: absolute; left: calc(50% + 20px); top: calc(50% - 26px); width: 0; height: 0; pointer-events: none; }
.ui .dmgnum { position: absolute; left: 0; bottom: 0; font: 700 15px/1 system-ui, sans-serif; color: #fff; white-space: nowrap; transform-origin: left bottom; will-change: transform, opacity; -webkit-text-stroke: 3px rgba(0, 0, 0, 0.85); paint-order: stroke fill; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6); }
.ui .dmgnum.head { color: #ffd23a; }
.ui .dmgnum.kill { color: #ff4b3a; }
.ui .arcs { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
.ui .arc { position: absolute; left: -60px; top: -150px; width: 120px; height: 34px; border-radius: 50% 50% 0 0 / 100% 100% 0 0;
  border-top: 6px solid rgba(255, 50, 40, 0.85); transform-origin: 60px 150px; }
.ui .scope { position: absolute; inset: 0;
  background: radial-gradient(circle at center, transparent 0 34vh, #000 34.3vh); }
.ui .scope::before, .ui .scope::after { content: ''; position: absolute; background: rgba(0,0,0,0.85); }
.ui .scope::before { left: 50%; top: 16vh; bottom: 16vh; width: 1px; }
.ui .scope::after { top: 50%; left: calc(50% - 34vh); right: calc(50% - 34vh); height: 1px; }

/* Death, scoreboard, results, menu */
/* Anchored to the bottom so the class buttons never fall off short windows (playtest F-2). */
.ui .death { position: absolute; left: 50%; bottom: max(12px, 8vh); transform: translateX(-50%); text-align: center;
  min-width: min(360px, 94vw); max-height: calc(100vh - 24px); overflow: auto; }
.ui .death .killed { font-size: 20px; margin-bottom: 6px; }
.ui table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
.ui th, .ui td { padding: 6px 10px; text-align: right; }
.ui th:nth-child(-n+2), .ui td:nth-child(-n+2) { text-align: left; }
.ui th { color: #8796a5; font-weight: 500; font-size: 12px; text-transform: uppercase; border-bottom: 1px solid #2a3440; }
.ui tr.me td { color: #8fc0ff; }
.ui tr.winner td { color: #f1c84b; }
.ui .scoreboard { width: 640px; }
.ui .results { width: 760px; }
.ui .menu { width: 280px; display: flex; flex-direction: column; gap: 10px; }
.ui .settings { width: 560px; max-height: 86vh; overflow: auto; }
.ui .settings .grid { display: grid; grid-template-columns: 180px 1fr 60px; gap: 8px 12px; align-items: center; }
.ui .settings .keys { display: grid; grid-template-columns: 180px 1fr; gap: 6px 12px; margin-top: 8px; }
.ui .settings input[type=range] { width: 100%; }
/* v14 Team Deathmatch: --team is the team color */
.ui .teamcols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.ui .teamcols > button { grid-column: 1 / -1; justify-self: start; }
.ui .teamcol h3, .ui .teamblock h3 { margin: 4px 0; font-size: 14px; color: var(--team);
  border-bottom: 2px solid var(--team); padding-bottom: 3px; display: flex; justify-content: space-between; }
.ui .teamblock { margin-top: 8px; }
.ui .teamblock.mine h3 { text-shadow: 0 0 6px var(--team); }
.ui .teamtotal { font-size: 18px; font-weight: 800; }
.ui .teamscore { font-size: 18px; font-weight: 700; margin: -6px 0 8px; color: #c7d3de; }
.ui .tn { color: var(--team); }
.ui .matchbar .team { color: var(--team); font-weight: 800; }
.ui .matchbar .team.mine { text-decoration: underline; text-underline-offset: 3px; }
`;

let injected = false;
export function injectStyles(doc: Document): void {
  if (injected) return;
  injected = true;
  const style = doc.createElement('style');
  style.dataset.ui = '';
  style.textContent = UI_CSS;
  doc.head.append(style);
}
