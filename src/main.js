import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Input } from './input.js';
import { Lobby } from './lobby.js';
import { Showcase } from './showcase.js';
import { SkinUI } from './skinui.js';
import { SKINS, getSkin } from './characters/skins.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
const isTouch = window.matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 1);

/* ---------- app state ---------- */
const app = {
  screen: 'lobby', // 'lobby' | 'skin'
  equippedId: SKINS[0].id,
  selectedId: SKINS[0].id,
  paused: !isTouch, // on desktop the lobby waits for a click (to grab the mouse)
  freeLook: false, // mouse-look without pointer lock, for browsers that refuse to lock
};
try {
  const saved = localStorage.getItem('stickman.equippedSkin');
  if (saved && getSkin(saved)) app.equippedId = saved;
} catch (e) {
  /* storage unavailable: keep the default skin */
}
app.selectedId = app.equippedId;

/* ---------- renderer ---------- */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  $('loading').querySelector('.load-text').textContent = '无法启动 WebGL：请换一个浏览器，或开启硬件加速后重试';
  document.querySelector('.spinner').style.display = 'none';
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;

// a neutral studio environment so gold / steel have something to reflect
const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

/* ---------- world ---------- */
const input = new Input(canvas, { joyBase: $('joyBase'), joyKnob: $('joyKnob'), jumpBtn: $('btnJump') });
const lobby = new Lobby({ envTex, shadowSize: isTouch ? 1024 : 2048 });
lobby.setEquipped(app.equippedId);
let ui; // created below; the showcase asks it where the portrait windows are
const showcase = new Showcase({ renderer, envTex, getPortraits: () => ui.getPortraits() });
ui = new SkinUI({
  onSelect: (id) => selectSkin(id),
  onLocked: () => ui.toast('更多皮肤，敬请期待'),
  onEquip: equipSkin,
  onBack: closeSkins,
});

const fade = $('fade');
const startOverlay = $('startOverlay');
const skinScreen = $('skinScreen');
const loading = $('loading');

/* ---------- screen flow ---------- */

function transition(swap) {
  fade.classList.add('show');
  setTimeout(() => {
    swap();
    requestAnimationFrame(() => fade.classList.remove('show'));
  }, 330);
}

function showStart(again) {
  $('btnStart').textContent = again ? '点击继续' : '点击进入';
  $('startTips').textContent = app.freeLook
    ? '移动鼠标 视角 · WASD / 方向键 移动 · 空格 跳跃 · Esc 暂停'
    : '鼠标移动视角 · WASD / 方向键 移动 · 空格 跳跃';
  startOverlay.classList.remove('hidden');
  app.paused = true;
}

function enterSkinScreen() {
  app.screen = 'skin';
  input.touchEnabled = false;
  input.exitLock();
  input.releaseAll();
  $('hud').classList.add('hidden');
  $('mobile').classList.add('hidden');
  startOverlay.classList.add('hidden');
  ui.setEquipped(app.equippedId);
  ui.select(app.selectedId, false);
  ui.show();
  showcase.open(app.selectedId);
  showcase.resize(window.innerWidth, window.innerHeight);
}

function enterLobby() {
  app.screen = 'lobby';
  input.touchEnabled = true;
  ui.hide();
  $('hud').classList.remove('hidden');
  if (isTouch) {
    $('mobile').classList.remove('hidden');
    app.paused = false;
  } else {
    showStart(true); // pointer lock can only be re-acquired from a click
  }
  lobby.resize(window.innerWidth, window.innerHeight);
}

function openSkins() {
  if (app.screen === 'skin') return;
  transition(enterSkinScreen);
}

function closeSkins() {
  if (app.screen === 'lobby') return;
  transition(enterLobby);
}

function selectSkin(id) {
  if (!getSkin(id)) return;
  app.selectedId = id;
  showcase.select(id);
  ui.select(id);
}

function equipSkin() {
  const id = app.selectedId;
  if (id === app.equippedId) {
    ui.toast('这款皮肤已经在使用了');
    return;
  }
  app.equippedId = id;
  try {
    localStorage.setItem('stickman.equippedSkin', id);
  } catch (e) {
    /* storage unavailable: just for this session */
  }
  lobby.setEquipped(id);
  ui.setEquipped(id);
  showcase.flash();
  updateHud();
  ui.toast(`已穿戴 · ${getSkin(id).name}`);
}

/* ---------- HUD + input wiring ---------- */

function updateHud() {
  const def = getSkin(app.equippedId);
  $('hudSkin').textContent = def.name;
  $('hudDot').style.background = def.body;
}

$('btnSkins').addEventListener('click', openSkins);
$('btnStartSkins').addEventListener('click', openSkins);

$('btnStart').addEventListener('click', () => {
  startOverlay.classList.add('hidden');
  app.paused = false;
  if (!isTouch) input.requestLock();
  // if the browser silently refuses pointer lock, fall back to free mouse-look
  setTimeout(() => {
    if (!input.locked && app.screen === 'lobby' && !app.paused) {
      app.freeLook = true;
      input.freeLook = true;
    }
  }, 700);
});

input.onLockChange = (locked, error) => {
  if (error) {
    app.freeLook = true;
    input.freeLook = true;
    return;
  }
  if (locked || isTouch || app.screen !== 'lobby' || app.freeLook) return;
  showStart(true); // Esc released the mouse: pause until the player clicks back in
};

input.onKeyDown = (e) => {
  if (e.code === 'KeyK' || e.code === 'Tab' || e.code === 'KeyB') {
    if (app.screen === 'skin') closeSkins();
    else openSkins();
  } else if (e.code === 'Escape') {
    if (app.screen === 'skin') closeSkins();
    else if (app.freeLook && !app.paused) showStart(true);
  }
};

// drag / wheel on the canvas = spin / zoom the model on the skin stage
let dragId = null;
let dragX = 0;
canvas.addEventListener('pointerdown', (e) => {
  if (app.screen !== 'skin') return;
  dragId = e.pointerId;
  dragX = e.clientX;
  showcase.dragging = true;
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== dragId) return;
  showcase.turnBy((e.clientX - dragX) * 0.012);
  dragX = e.clientX;
});
const endDrag = (e) => {
  if (e.pointerId === dragId) {
    dragId = null;
    showcase.dragging = false;
  }
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', (e) => {
  if (app.screen !== 'skin') return;
  e.preventDefault();
  showcase.zoomBy(e.deltaY * 0.0012);
}, { passive: false });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// a focused button would otherwise "click" again when the player presses Space to jump
document.addEventListener('click', (e) => {
  const b = e.target && e.target.closest && e.target.closest('button');
  if (b) b.blur();
});

/* ---------- resize + main loop ---------- */

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2));
  renderer.setSize(w, h);
  lobby.resize(w, h);
  showcase.resize(w, h);
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let firstFrame = true;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;

  if (app.screen === 'lobby') {
    input.touchEnabled = true;
    lobby.update(dt, input, { active: !app.paused });
    renderer.render(lobby.scene, lobby.camera);
  } else {
    showcase.update(dt);
    showcase.render(dt);
  }

  if (firstFrame) {
    firstFrame = false;
    loading.classList.add('done');
  }
}

/* ---------- go ---------- */
updateHud();
if (isTouch) {
  $('mobile').classList.remove('hidden');
  startOverlay.classList.add('hidden');
} else {
  showStart(false);
}

// deep link for convenience: #skin opens the skin screen, #skin=tsq preselects one
const deep = /#skin(?:=([a-z]+))?/.exec(window.location.hash);
if (deep) {
  if (deep[1] && getSkin(deep[1])) app.selectedId = deep[1];
  enterSkinScreen();
}

requestAnimationFrame(frame);

// test hook: rAF is throttled to zero in background tabs, so automated checks pump
// frames by hand and read the pixels straight off the canvas (same task => buffer intact)
window.__zPump = (steps = 1, dt = 1 / 30) => {
  for (let i = 0; i < steps; i++) frame(last + i * dt * 1000);
  return true;
};
window.__zShot = () => canvas.toDataURL('image/jpeg', 0.85);
