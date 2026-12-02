// M0 client: renders test-box.json as greybox with a free-fly camera and pings the server over /ws.
// TODO(track B): real renderer, input sampler, first-person camera. TODO(track N): netcode.
import * as THREE from 'three';
import {
  BODY,
  DEG2RAD,
  PING_INTERVAL_MS,
  WS_PATH,
  decodeServerMessage,
  encodePing,
  maps,
} from '@game/shared';
import { buildGreybox } from './render/greybox';

const map = maps['test-box'];
const app = document.getElementById('app')!;
const hud = document.getElementById('hud')!;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(map.environment.fog.color);
scene.fog = new THREE.Fog(
  map.environment.fog.color,
  map.environment.fog.near,
  map.environment.fog.far,
);
scene.add(new THREE.HemisphereLight(0xdde8ff, 0x554433, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, map.environment.sun.intensity);
const sunDir = new THREE.Vector3(...map.environment.sun.dir).normalize();
sun.position.copy(sunDir).multiplyScalar(-40);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, far: 120 });
scene.add(sun);
scene.add(buildGreybox(map));

const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 500);
camera.rotation.order = 'YXZ';
const spawn = map.spawns[0];
let yaw = spawn ? spawn.yaw * DEG2RAD : 0;
let pitch = 0;
if (spawn) camera.position.set(spawn.pos[0], spawn.pos[1] + BODY.standEyeHeight, spawn.pos[2]);

function resize() {
  const w = app.clientWidth;
  const h = app.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// Free-fly controls: click to lock the pointer, WASD to move, Space/Shift up/down.
const keys = new Set<string>();
window.addEventListener('keydown', (e) => keys.add(e.code));
window.addEventListener('keyup', (e) => keys.delete(e.code));
renderer.domElement.addEventListener('click', () => renderer.domElement.requestPointerLock());
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== renderer.domElement) return;
  yaw -= e.movementX * 0.0022;
  pitch = Math.max(-1.55, Math.min(1.55, pitch - e.movementY * 0.0022));
});

// Server connection: proves the /ws proxy and the shared codec work end to end.
let pingMs: number | null = null;
let wsState = 'connecting';
function connect() {
  const ws = new WebSocket(
    `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`,
  );
  ws.binaryType = 'arraybuffer';
  let timer: number | undefined;
  ws.onopen = () => {
    wsState = 'connected';
    const ping = () => ws.send(encodePing(performance.now()));
    ping();
    timer = window.setInterval(ping, PING_INTERVAL_MS);
  };
  ws.onmessage = (ev: MessageEvent<ArrayBuffer | string>) => {
    const msg = decodeServerMessage(ev.data);
    if (msg.t === 'pong') pingMs = performance.now() - msg.clientTime;
  };
  ws.onclose = () => {
    wsState = 'disconnected';
    window.clearInterval(timer);
    window.setTimeout(connect, 2000);
  };
}
connect();

let last = performance.now();
const move = new THREE.Vector3();
function frame() {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  camera.rotation.set(pitch, yaw, 0);
  move.set(
    (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
    (keys.has('Space') ? 1 : 0) - (keys.has('ShiftLeft') ? 1 : 0),
    (keys.has('KeyS') ? 1 : 0) - (keys.has('KeyW') ? 1 : 0),
  );
  if (move.lengthSq() > 0) {
    move.normalize().multiplyScalar(8 * dt);
    const vertical = move.y;
    move.y = 0;
    move.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    camera.position.add(move);
    camera.position.y += vertical;
  }
  renderer.render(scene, camera);
  const p = camera.position;
  hud.textContent =
    `map: ${map.name}  |  server: ${wsState}${pingMs !== null ? ` (${pingMs.toFixed(0)} ms)` : ''}\n` +
    `pos: ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}  |  click to look, WASD + Space/Shift`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
