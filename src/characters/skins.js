import * as THREE from 'three';
import { RIG, cylGeo, ballGeo } from './rig.js';
import { toonMat, outline, canvasTexture, starTexture, streakTexture, TAU, DEG, lerp, pulse, rng } from '../util.js';
import { Cloth } from './cloth.js';
import { PaperBits } from './paper.js';

/**
 * The four "normal" skins, traced from the pencil sketches.
 * Each entry: colours, UI copy, decorations (build), idle stance tweaks and per-frame effects.
 * Character space: faces +Z, its left side is +X.
 */

const INK = 0x0b0b14;
const ZERO = new THREE.Vector3();
/** Shared standing-still state so idle callers don't allocate every frame. */
export const IDLE_STATE = { speed: 0, grounded: true, velocity: ZERO };

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _wind = new THREE.Vector3();
const FORWARD = new THREE.Vector3(0, 0, 1);

/* ---------- caches shared by every copy of a skin (lobby / stage / portrait) ---------- */
const _g = new Map();
const geo = (key, make) => {
  let v = _g.get(key);
  if (!v) {
    v = make();
    _g.set(key, v);
  }
  return v;
};
const box = (x, y, z) => geo(`box|${x}|${y}|${z}`, () => new THREE.BoxGeometry(x, y, z));

const _m = new Map();
const mat = (key, make) => {
  let v = _m.get(key);
  if (!v) {
    v = make();
    _m.set(key, v);
  }
  return v;
};
const GOLD = () => mat('gold', () => new THREE.MeshStandardMaterial({ color: 0xffc23a, metalness: 1, roughness: 0.24, emissive: 0x8a5200, emissiveIntensity: 0.5 }));
const GOLD_DS = () => mat('goldDS', () => new THREE.MeshStandardMaterial({ color: 0xffc23a, metalness: 1, roughness: 0.24, emissive: 0x8a5200, emissiveIntensity: 0.5, side: THREE.DoubleSide }));
const STEEL = () => mat('steel', () => new THREE.MeshStandardMaterial({ color: 0xe6ecf3, metalness: 1, roughness: 0.13, emissive: 0x4a5f82, emissiveIntensity: 0.4 }));
const DARK_STEEL = () => mat('darkSteel', () => new THREE.MeshStandardMaterial({ color: 0x4a5162, metalness: 0.9, roughness: 0.36 }));
const LINE = (color) => mat(`line|${color}`, () => new THREE.MeshBasicMaterial({ color, toneMapped: false }));
const PAINT = (key, color, opts) => mat(key, () => toonMat(color, opts));

/* ---------- small helpers ---------- */

/** Sticks `obj` flat onto the head sphere at head-local (x, y), rolled by `roll` radians. */
function onHead(obj, x, y, roll = 0) {
  const R = RIG.headR;
  const z = Math.sqrt(Math.max(0, R * R - x * x - y * y));
  obj.position.set(x, y, z);
  obj.quaternion.setFromUnitVectors(FORWARD, _v.set(x, y, z).normalize());
  if (roll) obj.rotateZ(roll);
  return obj;
}

/** A dark line lying on the head's surface. points = [[x, dy], ...] around the mouth centre. */
function mouth(points, y, radius, key) {
  const g = geo(key, () => {
    const R = RIG.headR + 0.003;
    const v = points.map(([x, dy]) => {
      const yy = y + dy;
      return new THREE.Vector3(x, yy, Math.sqrt(Math.max(0, R * R - x * x - yy * yy)));
    });
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v), 28, radius, 8, false);
  });
  return new THREE.Mesh(g, LINE(0x14141c));
}

function plus(len, t) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(box(len, t, t), GOLD()), new THREE.Mesh(box(t, len, t), GOLD()));
  return g;
}

/* ======================= RP狂魔 ======================= */

let _rp = null;
function rpTexture() {
  if (!_rp) {
    _rp = canvasTexture(512, 160, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.font = '900 118px "Arial Black", "Impact", "Segoe UI Black", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 16;
      ctx.strokeStyle = '#5a3600';
      ctx.strokeText('RP++', w / 2, h / 2 + 4);
      const g = ctx.createLinearGradient(0, 20, 0, 140);
      g.addColorStop(0, '#fff8d0');
      g.addColorStop(0.5, '#ffd24a');
      g.addColorStop(1, '#d58a12');
      ctx.fillStyle = g;
      ctx.fillText('RP++', w / 2, h / 2 + 4);
    });
  }
  return _rp;
}

function buildQZL(st) {
  const { rig } = st;

  // 小皇冠（以后还有大皇冠皮肤，所以这顶刻意做小）
  const crown = new THREE.Group();
  const band = new THREE.Mesh(geo('crownBand', () => new THREE.CylinderGeometry(0.104, 0.13, 0.055, 20, 1, true)), GOLD_DS());
  band.position.y = 0.0275;
  crown.add(band);
  outline(band, INK, 0.006);
  const spikeGeo = geo('crownSpike', () => new THREE.ConeGeometry(0.036, 0.085, 4));
  const tipGeo = ballGeo(0.014);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + Math.PI / 2;
    const spike = new THREE.Mesh(spikeGeo, GOLD());
    spike.position.set(Math.cos(a) * 0.112, 0.094, Math.sin(a) * 0.112);
    spike.rotation.y = -a;
    crown.add(spike);
    outline(spike, INK, 0.005);
    const tip = new THREE.Mesh(tipGeo, GOLD());
    tip.position.set(Math.cos(a) * 0.112, 0.142, Math.sin(a) * 0.112);
    crown.add(tip);
  }
  crown.position.y = RIG.headR * 0.8;
  rig.head.add(crown);

  // 光环：围绕身体的大环，倾斜 30°，绕自身轴不停转动，环上写着 RP++
  const R = 0.84;
  const halo = new THREE.Group();
  halo.position.y = 0.98;
  halo.rotation.z = 30 * DEG;
  rig.root.add(halo);
  const spin = new THREE.Group();
  halo.add(spin);

  const ring = new THREE.Mesh(geo('qzlRing', () => new THREE.TorusGeometry(R, 0.027, 18, 220)), GOLD());
  ring.rotation.x = Math.PI / 2;
  spin.add(ring);

  const onRing = (mesh, a, y = 0) => {
    mesh.position.set(Math.sin(a) * R, y, Math.cos(a) * R);
    mesh.rotation.y = a; // face outward, so the text reads from outside the ring
    spin.add(mesh);
  };
  const quadGeo = geo('qzlTextQuad', () => new THREE.PlaneGeometry(0.46, 0.15));
  const textMat = mat('qzlText', () => new THREE.MeshBasicMaterial({ map: rpTexture(), transparent: true, depthWrite: false, toneMapped: false }));
  for (let i = 0; i < 3; i++) onRing(new THREE.Mesh(quadGeo, textMat), (i / 3) * TAU);

  // 线稿里散落在环上的小记号：○ ＋ ×
  onRing(new THREE.Mesh(geo('qzlO', () => new THREE.TorusGeometry(0.034, 0.009, 8, 24)), GOLD()), 2.2, 0.055);
  onRing(plus(0.08, 0.013), 4.4, 0);
  const cross = plus(0.065, 0.011);
  onRing(cross, 5.5, -0.05);
  cross.rotateZ(Math.PI / 4);

  st.spin = spin;
}

/* ======================= 修正者 ======================= */

function buildHYZ(st) {
  const { rig } = st;

  // 钟形头盔：圆顶 + 帽檐横线 + 正面 ◎ 徽记 + 顶部小脊（橙 + 蓝）
  const helmet = new THREE.Group();
  const dome = new THREE.Mesh(
    geo('helmetDome', () => {
      const profile = [[0.244, 0], [0.244, 0.035], [0.238, 0.09], [0.22, 0.145], [0.185, 0.192], [0.135, 0.23], [0.07, 0.254], [0, 0.262]];
      return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 40);
    }),
    PAINT('helmet', 0x2f6be6, { side: THREE.DoubleSide }),
  );
  helmet.add(dome);
  outline(dome, INK, 0.008);
  const brim = new THREE.Mesh(cylGeo(0.272, 0.022, 40), PAINT('helmetTrim', 0x1b46a8));
  brim.position.y = -0.004;
  helmet.add(brim);
  outline(brim, INK, 0.007);
  const crest = new THREE.Mesh(box(0.036, 0.03, 0.11), PAINT('helmetTrim', 0x1b46a8));
  crest.position.y = 0.272;
  helmet.add(crest);
  outline(crest, INK, 0.006);

  const emblem = new THREE.Group();
  emblem.position.set(0, 0.128, 0.226);
  emblem.rotation.x = -0.34;
  const ering = new THREE.Mesh(geo('emblemRing', () => new THREE.TorusGeometry(0.04, 0.0105, 10, 28)), PAINT('white', 0xffffff));
  const edot = new THREE.Mesh(cylGeo(0.017, 0.014, 16), PAINT('orange', 0xff7a18));
  edot.rotation.x = Math.PI / 2;
  emblem.add(ering, edot);
  outline(ering, INK, 0.005);
  helmet.add(emblem);

  helmet.position.y = 0.045;
  rig.head.add(helmet);

  // 嘴：一条短横线
  rig.head.add(mouth([[-0.03, 0], [0, -0.002], [0.03, 0]], -0.07, 0.0085, 'hyzMouth'));

  // 左手钳子，钳口朝上
  const tool = new THREE.Group();
  const PIVOT = 0.072;
  const pivot = new THREE.Mesh(cylGeo(0.023, 0.036, 14), STEEL());
  pivot.rotation.x = Math.PI / 2;
  pivot.position.y = PIVOT;
  tool.add(pivot);
  for (const sgn of [-1, 1]) {
    const h = new THREE.Group();
    h.position.y = PIVOT - 0.006;
    h.rotation.z = sgn * 0.17;
    const grip = new THREE.Mesh(geo('plierGrip', () => new THREE.CylinderGeometry(0.0165, 0.019, 0.2, 10)), PAINT('grip', 0x1b46a8));
    grip.position.y = -0.105;
    const cap = new THREE.Mesh(ballGeo(0.019), PAINT('grip', 0x1b46a8));
    cap.position.y = -0.205;
    h.add(grip, cap);
    outline(grip, INK, 0.006);
    outline(cap, INK, 0.005);
    tool.add(h);
  }
  st.jaws = [];
  for (const sgn of [-1, 1]) {
    const jaw = new THREE.Group();
    jaw.position.y = PIVOT;
    const jm = new THREE.Mesh(geo('plierJaw', () => new THREE.CylinderGeometry(0.0085, 0.018, 0.125, 8)), STEEL());
    jm.position.y = 0.0625;
    const tip = new THREE.Mesh(box(0.018, 0.05, 0.02), STEEL());
    tip.position.set(-sgn * 0.012, 0.135, 0);
    tip.rotation.z = -sgn * 0.5;
    jaw.add(jm, tip);
    outline(jm, INK, 0.005);
    outline(tip, INK, 0.004);
    tool.add(jaw);
    st.jaws.push({ g: jaw, sgn });
  }
  tool.rotation.z = -(0.52 + 0.26); // stands the tool upright while the arm hangs at its idle angle
  rig.handL.add(tool);
}

function updateHYZ(st) {
  // the pliers idly open and close
  const open = 0.05 + 0.09 * (0.5 + 0.5 * Math.sin(st.time * 2.4));
  for (const j of st.jaws) j.g.rotation.z = j.sgn * open;
}

/* ======================= 人体拆卸者 ======================= */

function buildSword() {
  const g = new THREE.Group();
  const ABOVE = 0.74;
  const BELOW = 0.655;

  // 圆头刀首 + 长柄
  const pommel = new THREE.Mesh(ballGeo(0.047, 18, 12), DARK_STEEL());
  pommel.position.y = ABOVE;
  const collar = new THREE.Mesh(cylGeo(0.027, 0.03, 14), GOLD());
  collar.position.y = ABOVE - 0.046;
  const handle = new THREE.Mesh(cylGeo(0.021, ABOVE - 0.075, 12), PAINT('handle', 0x2a2220));
  handle.position.y = (ABOVE - 0.075) / 2 + 0.025;
  g.add(pommel, collar, handle);
  outline(pommel, INK, 0.006);
  outline(handle, INK, 0.005);
  const wrapGeo = geo('wrapRing', () => new THREE.TorusGeometry(0.023, 0.004, 6, 14));
  for (let i = 0; i < 6; i++) {
    const r = new THREE.Mesh(wrapGeo, GOLD());
    r.rotation.x = Math.PI / 2;
    r.position.y = 0.09 + i * 0.1;
    g.add(r);
  }

  const guard = new THREE.Mesh(box(0.22, 0.03, 0.055), DARK_STEEL());
  g.add(guard);
  outline(guard, INK, 0.006);

  // 刀身：直背、弧刃、下半段变宽，刀尖偏向直背一侧（照线稿）
  const bladeGeo = geo('blade', () => {
    const sh = new THREE.Shape();
    sh.moveTo(-0.044, 0);
    sh.lineTo(0.052, 0);
    sh.bezierCurveTo(0.1, -0.1, 0.13, -0.26, 0.112, -0.4);
    sh.bezierCurveTo(0.096, -0.5, 0.045, -0.6, -0.03, -BELOW);
    sh.lineTo(-0.042, -0.3);
    sh.lineTo(-0.044, 0);
    const b = new THREE.ExtrudeGeometry(sh, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.007, bevelSegments: 2, curveSegments: 28 });
    b.translate(0, 0, -0.007);
    return b;
  });
  const blade = new THREE.Mesh(bladeGeo, STEEL());
  blade.position.y = -0.012;
  g.add(blade);
  outline(blade, INK, 0.0055);
  const fuller = new THREE.Mesh(box(0.012, 0.4, 0.02), PAINT('fuller', 0x8d97a6));
  fuller.position.set(-0.006, -0.26, 0);
  g.add(fuller);

  // 寒光：沿刀身掠过的高光 + 迸出的星芒（颜色 > 1，交给泛光去发光）
  const glint = new THREE.Mesh(
    geo('glint', () => new THREE.PlaneGeometry(0.3, 0.06)),
    new THREE.MeshBasicMaterial({ map: streakTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, color: new THREE.Color(2.4, 2.7, 3.2) }),
  );
  glint.position.z = 0.03;
  glint.visible = false;
  const star = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: starTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, color: new THREE.Color(3, 3.2, 3.6) }),
  );
  star.visible = false;
  g.add(glint, star);
  g.userData.glint = glint;
  g.userData.star = star;
  return g;
}

function capeMaterial() {
  return mat('cape', () => {
    const m = toonMat(0xd7262e, { side: THREE.DoubleSide });
    // the inside of the cape reads darker than the outside
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n\tif ( ! gl_FrontFacing ) diffuseColor.rgb *= vec3( 0.6, 0.55, 0.66 );',
      );
    };
    return m;
  });
}

function buildTSQ(st) {
  const { rig } = st;

  // 创可贴：右脸颊上斜贴的一小块
  const aid = new THREE.Group();
  const strip = new THREE.Mesh(box(0.1, 0.05, 0.008), PAINT('aid', 0xf4c893));
  const pad = new THREE.Mesh(box(0.04, 0.036, 0.01), PAINT('aidPad', 0xfdebd4));
  aid.add(strip, pad);
  outline(strip, INK, 0.005);
  outline(pad, INK, 0.003);
  rig.head.add(onHead(aid, -0.105, -0.03, 0.75));

  // 嘴：坏笑的波浪线
  rig.head.add(mouth([[-0.05, 0.012], [-0.027, -0.011], [0, 0.006], [0.028, -0.01], [0.055, 0]], -0.082, 0.011, 'tsqMouth'));

  // 大刀：握在左手，刀尖拄地
  st.sword = buildSword();
  st.sword.rotation.z = -0.3; // cancels the arm's idle splay so the blade stands vertical
  rig.handL.add(st.sword);

  // 披风：别在肩后的一块布料
  const pins = [];
  for (let c = 0; c < 9; c++) pins.push(new THREE.Vector3(lerp(-0.15, 0.15, c / 8), RIG.torso - 0.06, -0.09));
  st.cape = new Cloth({ pins, anchor: rig.spine, material: capeMaterial() });
  st.extras.push(st.cape.mesh);
}

function updateTSQ(st, dt) {
  const t = st.time;

  // wind: a steady "hero gust" toward the character's right-rear, plus turbulence and movement
  const gust = 0.7 + 0.3 * Math.sin(t * 1.7) + 0.18 * Math.sin(t * 3.9 + 1.0);
  _wind.set(-2.3 * gust, 0.8 + 0.5 * Math.sin(t * 2.3), -1.4 * gust);
  st.object.getWorldQuaternion(_q);
  _wind.applyQuaternion(_q);
  _wind.addScaledVector(st.velocity, -1.2);
  st.cape.step(dt, _wind);

  // 寒光
  const { glint, star } = st.sword.userData;
  const u = (t % 2.6) / 2.6;
  if (u > 0.12 && u < 0.5) {
    const v = (u - 0.12) / 0.38;
    glint.visible = true;
    glint.position.set(0.04, lerp(-0.08, -0.58, v), 0.03);
    glint.material.opacity = pulse(v) * 0.9;
  } else {
    glint.visible = false;
  }
  if (u > 0.5 && u < 0.74) {
    const v = (u - 0.5) / 0.24;
    const k = pulse(v);
    star.visible = true;
    star.position.set(0.1, -0.36, 0.03);
    star.scale.setScalar(0.12 + 0.5 * k);
    star.material.opacity = k;
  } else {
    star.visible = false;
  }
}

/* ======================= 撕裂者 ======================= */

/** A thin thread helix wound around a horizontal circle. Three of them make the braided halo. */
class ThreadCurve extends THREE.Curve {
  constructor(R, r, twists, phase) {
    super();
    this.R = R;
    this.r = r;
    this.twists = twists;
    this.phase = phase;
  }
  getPoint(t, target = new THREE.Vector3()) {
    const a = t * TAU;
    const p = a * this.twists + this.phase;
    const rr = this.R + this.r * Math.cos(p);
    return target.set(rr * Math.cos(a), this.r * Math.sin(p), rr * Math.sin(a));
  }
}

let _paper = null;
function paperTexture() {
  if (!_paper) {
    const r = rng(42);
    _paper = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#fff8e8';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = `rgba(150,130,90,${r() * 0.08})`;
        ctx.fillRect(r() * w, r() * h, 2 + r() * 5, 1 + r() * 2);
      }
      ctx.strokeStyle = 'rgba(120,150,190,0.32)';
      ctx.lineWidth = 1;
      for (let y = 18; y < h; y += 26) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(70,70,84,0.5)';
      ctx.lineCap = 'round';
      for (let i = 0; i < 26; i++) {
        let x = r() * w;
        let y = r() * h;
        ctx.lineWidth = 0.6 + r() * 1.2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 0; k < 7; k++) {
          x += (r() - 0.5) * 46;
          y += (r() - 0.5) * 30;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    });
    _paper.wrapS = _paper.wrapT = THREE.RepeatWrapping;
  }
  return _paper;
}

let _scraps = null;
function scrapGeos() {
  if (!_scraps) {
    _scraps = [];
    for (let i = 0; i < 18; i++) {
      const r = rng(300 + i);
      const n = 6 + Math.floor(r() * 3);
      const shape = new THREE.Shape();
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU + (r() - 0.5) * 0.5;
        const rr = 0.62 + r() * 0.5;
        if (k === 0) shape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else shape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      shape.closePath();
      const g = new THREE.ShapeGeometry(shape);
      const uv = g.attributes.uv;
      const pos = g.attributes.position;
      const ou = r() * 4;
      const ov = r() * 4;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, pos.getX(k) * 2.2 + ou, pos.getY(k) * 2.2 + ov);
      _scraps.push(g);
    }
  }
  return _scraps;
}

function paperMats() {
  const tints = [0xfff6e0, 0xf3e9d2, 0xeef1f6];
  return ['paperA', 'paperB', 'paperC'].map((key, i) =>
    mat(key, () => toonMat(tints[i], { map: paperTexture(), side: THREE.DoubleSide, emissive: 0x8a7448, emissiveIntensity: 0.45 })),
  );
}

/** One wing's worth of torn-paper scraps, laid out once (seeded) and shared by every copy. */
const WING = (() => {
  const r = rng(21);
  const items = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const u = (col + 0.5) / 4; // 0 at the shoulder -> 1 at the wing tip
      const v = (row + 0.5) / 4; // 0 top -> 1 bottom
      items.push({
        x: 0.07 + u * 0.52 + (r() - 0.5) * 0.09,
        y: lerp(-0.42 + u * 0.05, 0.14 + u * 0.22, 1 - v) + (r() - 0.5) * 0.09,
        z: (r() - 0.5) * 0.02,
        r: 0.12 + r() * 0.06 + u * 0.02,
        rot: (r() - 0.5) * 1.4,
        phase: r() * TAU,
        tint: Math.floor(r() * 3),
        geo: Math.floor(r() * 18),
      });
    }
  }
  return items;
})();

function buildClaw(side) {
  const g = new THREE.Group();
  const ink = PAINT('ink', 0x14111f);
  const palm = new THREE.Mesh(ballGeo(0.078, 18, 12), ink);
  palm.scale.set(1, 0.82, 0.72);
  g.add(palm);
  outline(palm, INK, 0.008);
  const fingerGeo = geo('clawFinger', () => new THREE.ConeGeometry(0.022, 0.13, 6));
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Group();
    f.rotation.z = lerp(-0.3, 1.3, i / 3) * side; // fan from straight down to outward
    const cone = new THREE.Mesh(fingerGeo, ink);
    cone.rotation.z = Math.PI; // point down
    cone.position.y = -0.115;
    f.add(cone);
    outline(cone, INK, 0.005);
    g.add(f);
  }
  return g;
}

function buildCZY(st) {
  const { rig } = st;

  // 光环：三股细金线缠绕成的环，飘在头顶，略微倾斜
  const halo = new THREE.Group();
  halo.position.y = RIG.torso + RIG.neckGap + RIG.headR * 2 + 0.17;
  const spin = new THREE.Group();
  halo.add(spin);
  for (let i = 0; i < 3; i++) {
    const tube = geo(`thread${i}`, () => new THREE.TubeGeometry(new ThreadCurve(0.3, 0.02, 26, (i / 3) * TAU), 700, 0.0062, 6, true));
    spin.add(new THREE.Mesh(tube, GOLD()));
  }
  halo.rotation.set(0.08, 0, -0.14);
  rig.spine.add(halo);
  st.haloSpin = spin;

  // 翅膀：撕裂的纸片拼成的两扇
  const wingL = new THREE.Group();
  const wingR = new THREE.Group();
  wingL.position.set(0.03, 0.52, -0.075);
  wingR.position.set(-0.03, 0.52, -0.075);
  wingR.scale.x = -1;
  rig.spine.add(wingL, wingR);
  st.wingL = wingL;
  st.wingR = wingR;
  st.scraps = [];
  const geos = scrapGeos();
  const mats = paperMats();
  for (const o of WING) {
    for (const wing of [wingL, wingR]) {
      const m = new THREE.Mesh(geos[o.geo], mats[o.tint]);
      m.position.set(o.x, o.y, o.z);
      m.rotation.z = o.rot;
      m.scale.setScalar(o.r);
      wing.add(m);
      st.scraps.push({ m, rot: o.rot, phase: o.phase });
    }
  }

  // 大号爪形手套
  rig.handL.add(buildClaw(1));
  rig.handR.add(buildClaw(-1));

  // 嘴：皱眉撇嘴
  const arc = [];
  for (let i = 0; i <= 4; i++) {
    const a = lerp(25, 155, i / 4) * DEG;
    arc.push([Math.cos(a) * 0.064, Math.sin(a) * 0.064]);
  }
  rig.head.add(mouth(arc, -0.088, 0.0115, 'czyMouth'));

  // 走动时带起的纸屑
  st.bits = new PaperBits(60);
  st.extras.push(st.bits.mesh);
}

function updateCZY(st, dt) {
  const t = st.time;
  st.haloSpin.rotation.y = t * 0.55;

  for (const s of st.scraps) {
    s.m.rotation.z = s.rot + Math.sin(t * 2.3 + s.phase) * 0.08;
    s.m.rotation.y = Math.sin(t * 1.9 + s.phase * 1.7) * 0.16;
  }
  const spread = 0.1 + Math.sin(t * 0.9) * 0.08;
  const lift = Math.sin(t * 1.3) * 0.03;
  st.wingL.rotation.set(0, spread, lift);
  st.wingR.rotation.set(0, -spread, -lift); // mirrored wing: mirror the angles too

  st.object.getWorldPosition(_v);
  st.bits.update(dt, _v, st.speed);
}

/* ======================= the list ======================= */

export const TOTAL_SKINS = 9;

export const SKINS = [
  {
    id: 'qzl',
    name: 'RP狂魔',
    code: 'QZL',
    en: 'RP MANIAC',
    type: '普通',
    tagline: '运气，也是一种实力。',
    body: '#0000FF',
    accent: '#ffc53d',
    labelY: 2.34,
    portrait: { y: 1.5, dist: 2.0, yaw: 0.35, pitch: 0.08 },
    theme: { top: '#03071f', bottom: '#1a3378', rim: '#5b8cff', glow: '#ffc53d', portrait: '#223a86' },
    build: buildQZL,
    idlePose: (p) => {
      p.lArmS = 0.52;
      p.rArmS = 0.52;
      p.lArmE = 0.05;
      p.rArmE = 0.05;
      p.lLegS = 0.2;
      p.rLegS = 0.2;
    },
    update: (st, dt) => {
      st.spin.rotation.y += dt * 1.15;
    },
  },
  {
    id: 'hyz',
    name: '修正者',
    code: 'HYZ',
    en: 'THE CORRECTOR',
    type: '普通',
    tagline: '一切偏差，都将被校正。',
    body: '#FF7A18',
    accent: '#6ea4ff',
    labelY: 2.3,
    portrait: { y: 1.5, dist: 1.9, yaw: 0.42, pitch: 0.1 },
    theme: { top: '#0a0503', bottom: '#4a2410', rim: '#ff8a3d', glow: '#ffc53d', portrait: '#6a3412' },
    build: buildHYZ,
    idlePose: (p) => {
      p.lArmS = 0.52; // pliers arm held straight out
      p.lArmE = 0;
      p.rArmS = 0.3;
      p.rArmE = 0.06;
      p.lLegS = 0.15;
      p.rLegS = 0.15;
    },
    update: updateHYZ,
  },
  {
    id: 'tsq',
    name: '人体拆卸者',
    code: 'TSQ',
    en: 'DISMANTLER',
    type: '普通',
    tagline: '刀锋所向，披风为证。',
    body: '#2453C9',
    accent: '#ff5a66',
    labelY: 2.22,
    portrait: { y: 1.46, dist: 1.9, yaw: 0.3, pitch: 0.08 },
    theme: { top: '#080307', bottom: '#47101c', rim: '#ff4d5e', glow: '#ffd27a', portrait: '#5a1826' },
    build: buildTSQ,
    idlePose: (p) => {
      p.lArmS = 0.3; // sword arm
      p.lArmE = 0;
      p.rArmS = 0.26;
      p.rArmE = 0.1;
      p.lLegS = 0.17;
      p.rLegS = 0.15;
      p.spineRX = -0.03;
      p.headRZ = 0.03;
    },
    update: updateTSQ,
  },
  {
    id: 'czy',
    name: '撕裂者',
    code: 'CZY',
    en: 'THE RIPPER',
    type: '普通',
    tagline: '撕裂的是纸，也是沉默。',
    body: '#26213F',
    accent: '#ffe3a0',
    labelY: 2.66,
    portrait: { y: 1.64, dist: 2.25, yaw: 0, pitch: 0.1 },
    theme: { top: '#07050e', bottom: '#2c2150', rim: '#b89cff', glow: '#ffe3a0', portrait: '#352b5c' },
    build: buildCZY,
    idlePose: (p) => {
      p.lArmS = 0.4;
      p.rArmS = 0.4;
      p.lArmE = 0.1;
      p.rArmE = 0.1;
      p.lLegS = 0.17;
      p.rLegS = 0.17;
      p.headRX = 0.06;
    },
    update: updateCZY,
  },
];

export function getSkin(id) {
  return SKINS.find((s) => s.id === id) || null;
}
