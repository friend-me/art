import * as THREE from 'three';
import { toonMat, outline, clamp, damp } from '../util.js';

/**
 * Proportions traced from the sketches (metres, ~1.8 m tall):
 * round head floating slightly above a single torso line, arms attached at the
 * top of that line, legs meeting at its bottom. No hands/feet unless a skin adds them.
 */
export const RIG = {
  hipY: 0.68,
  torso: 0.585,
  headR: 0.207,
  neckGap: 0.10,
  upperArm: 0.32,
  foreArm: 0.30,
  thigh: 0.36,
  shin: 0.32,
  limbR: 0.04,
  torsoR: 0.046,
  side: 0.028, // tiny lateral offset so left/right limbs don't z-fight
};

const LEG = RIG.thigh + RIG.shin;

const _geo = new Map();
const geo = (key, make) => {
  let v = _geo.get(key);
  if (!v) {
    v = make();
    _geo.set(key, v);
  }
  return v;
};
export const cylGeo = (r, len, seg = 16) => geo(`cyl|${r}|${len}|${seg}`, () => new THREE.CylinderGeometry(r, r, len, seg));
export const ballGeo = (r, w = 20, h = 14) => geo(`ball|${r}|${w}|${h}`, () => new THREE.SphereGeometry(r, w, h));

/**
 * Builds the skeleton as nested groups (one per joint) so a pose is just a set of
 * Euler angles. The character faces +Z; its left side is +X.
 */
export function createRig({ bodyColor, outlineColor = 0x0b0b14, outlineWidth = 0.011 }) {
  const mat = toonMat(bodyColor);
  const ol = (mesh, w = outlineWidth) => outline(mesh, outlineColor, w);

  // A segment hangs down (-Y) from its parent joint. Returns the joint at its far end.
  function segment(parent, len, endR) {
    const m = new THREE.Mesh(cylGeo(RIG.limbR, len), mat);
    m.position.y = -len / 2;
    parent.add(m);
    ol(m);
    const end = new THREE.Group();
    end.position.y = -len;
    parent.add(end);
    const cap = new THREE.Mesh(ballGeo(endR), mat);
    end.add(cap);
    ol(cap);
    return end;
  }

  function joint(parent, x, y) {
    const g = new THREE.Group();
    g.position.set(x, y, 0);
    parent.add(g);
    return g;
  }

  const root = new THREE.Group();
  const hips = joint(root, 0, RIG.hipY);
  const spine = joint(hips, 0, 0);

  const torso = new THREE.Mesh(cylGeo(RIG.torsoR, RIG.torso), mat);
  torso.position.y = RIG.torso / 2;
  spine.add(torso);
  ol(torso);

  const head = joint(spine, 0, RIG.torso + RIG.neckGap + RIG.headR);
  const headMesh = new THREE.Mesh(ballGeo(RIG.headR, 40, 28), mat);
  head.add(headMesh);
  ol(headMesh);

  const shoulderL = joint(spine, RIG.side, RIG.torso);
  const elbowL = segment(shoulderL, RIG.upperArm, RIG.limbR);
  const handL = segment(elbowL, RIG.foreArm, RIG.limbR * 1.12);
  const shoulderR = joint(spine, -RIG.side, RIG.torso);
  const elbowR = segment(shoulderR, RIG.upperArm, RIG.limbR);
  const handR = segment(elbowR, RIG.foreArm, RIG.limbR * 1.12);

  const hipL = joint(hips, RIG.side, 0);
  const kneeL = segment(hipL, RIG.thigh, RIG.limbR);
  const footL = segment(kneeL, RIG.shin, RIG.limbR);
  const hipR = joint(hips, -RIG.side, 0);
  const kneeR = segment(hipR, RIG.thigh, RIG.limbR);
  const footR = segment(kneeR, RIG.shin, RIG.limbR);

  return {
    root, hips, spine, head, headMesh,
    shoulderL, elbowL, handL, shoulderR, elbowR, handR,
    hipL, kneeL, footL, hipR, kneeR, footR,
    material: mat,
  };
}

/* ---------- poses ----------
 * Every pose is a flat object of numbers (radians / metres):
 *   *F = swing forward, *S = swing sideways (outward), *E = elbow bend, *K = knee bend
 */
const KEYS = [
  'hipsY', 'hipsRX', 'hipsRY', 'hipsRZ',
  'spineRX', 'spineRY', 'spineRZ',
  'headRX', 'headRY', 'headRZ',
  'lArmF', 'lArmS', 'lArmE', 'rArmF', 'rArmS', 'rArmE',
  'lLegF', 'lLegS', 'lLegK', 'rLegF', 'rLegS', 'rLegK',
];

function newPose() {
  const p = {};
  for (const k of KEYS) p[k] = 0;
  return p;
}
function copyPose(src, dst) {
  for (let i = 0; i < KEYS.length; i++) dst[KEYS[i]] = src[KEYS[i]];
}
function mixPose(a, b, t, out) {
  for (let i = 0; i < KEYS.length; i++) {
    const k = KEYS[i];
    out[k] = a[k] + (b[k] - a[k]) * t;
  }
}

// The "A" stance every sketch is drawn in
const REST = newPose();
Object.assign(REST, {
  lArmS: 0.22, rArmS: 0.22, lArmE: 0.12, rArmE: 0.12,
  lLegS: 0.13, rLegS: 0.13, lLegK: 0.03, rLegK: 0.03,
});

// Airborne: knees tucked, arms thrown up
const AIR = newPose();
Object.assign(AIR, {
  hipsY: 0.02, spineRX: -0.06, headRX: -0.08,
  lArmF: -0.45, lArmS: 0.95, lArmE: 0.3, rArmF: -0.45, rArmS: 0.95, rArmE: 0.3,
  lLegF: 0.75, lLegS: 0.12, lLegK: 1.25, rLegF: -0.25, rLegS: 0.1, rLegK: 0.55,
});

const IDLE = { speed: 0, grounded: true };

export function applyPose(r, p) {
  r.hips.position.y = RIG.hipY + p.hipsY;
  r.hips.rotation.set(p.hipsRX, p.hipsRY, p.hipsRZ);
  r.spine.rotation.set(p.spineRX, p.spineRY, p.spineRZ);
  r.head.rotation.set(p.headRX, p.headRY, p.headRZ);

  // shoulder / hip: rotate about X (swing) then Z (lift sideways)
  r.shoulderL.rotation.set(-p.lArmF, 0, p.lArmS);
  r.elbowL.rotation.set(-p.lArmE, 0, 0);
  r.shoulderR.rotation.set(-p.rArmF, 0, -p.rArmS);
  r.elbowR.rotation.set(-p.rArmE, 0, 0);

  r.hipL.rotation.set(-p.lLegF, 0, p.lLegS);
  r.kneeL.rotation.set(p.lLegK, 0, 0);
  r.hipR.rotation.set(-p.rLegF, 0, -p.rLegS);
  r.kneeR.rotation.set(p.rLegK, 0, 0);
}

/**
 * A stick figure plus its procedural animation.
 * `def` comes from skins.js: body colour, decorations (build), idle tweaks and per-frame effects.
 */
export class Stickman {
  constructor(def) {
    this.def = def;
    this.rig = createRig({ bodyColor: def.body, outlineColor: def.outline });
    this.extras = []; // meshes that live in scene space (cloth, particles) and follow the root
    this.time = Math.random() * 30;
    this.phase = 0;
    this.moveBlend = 0;
    this.runBlend = 0;
    this.airBlend = 0;
    this.landT = 1;
    this.grounded = true;
    this.speed = 0;
    this.velocity = new THREE.Vector3();
    this._idle = newPose();
    this._walk = newPose();
    this._pose = newPose();

    def.build?.(this);

    this.rig.root.traverse((o) => {
      if (o.isMesh) o.castShadow = !o.userData.outline && !o.material.transparent;
    });
  }

  get object() {
    return this.rig.root;
  }

  /** Adds the figure and its loose parts (cape, paper bits) to a scene. */
  addTo(parent) {
    parent.add(this.rig.root);
    for (const e of this.extras) parent.add(e);
  }

  removeFrom(parent) {
    parent.remove(this.rig.root);
    for (const e of this.extras) parent.remove(e);
  }

  setVisible(v) {
    this.rig.root.visible = v;
    for (const e of this.extras) e.visible = v;
  }

  /**
   * @param {object} st { speed: horizontal m/s, grounded: bool, velocity: Vector3 }
   */
  update(dt, st = IDLE) {
    this.time += dt;
    if (st.speed !== undefined) this.speed = st.speed;
    if (st.grounded !== undefined) {
      if (st.grounded && !this.grounded) this.landT = 0;
      this.grounded = st.grounded;
    }
    if (st.velocity) this.velocity.copy(st.velocity);

    const t = this.time;
    const grounded = this.grounded;
    this.moveBlend = damp(this.moveBlend, grounded ? clamp(this.speed / 2.4, 0, 1) : 0, 10, dt);
    this.runBlend = damp(this.runBlend, clamp((this.speed - 3.4) / 1.8, 0, 1), 6, dt);
    this.airBlend = damp(this.airBlend, grounded ? 0 : 1, 14, dt);
    if (grounded) this.phase += this.speed * dt * 5.4;
    this.landT = Math.min(1, this.landT + dt / 0.3);

    // --- idle: breathing, glancing around ---
    const p = this._idle;
    copyPose(REST, p);
    const b = Math.sin(t * 2.0);
    p.hipsY = b * 0.008;
    p.spineRX = 0.015 + b * 0.012;
    p.headRX = Math.sin(t * 1.3) * 0.03;
    p.headRY = Math.sin(t * 0.63) * 0.16;
    p.headRZ = Math.sin(t * 0.9) * 0.02;
    p.lArmS = REST.lArmS + b * 0.025;
    p.rArmS = REST.rArmS - b * 0.025;
    p.lArmF = Math.sin(t * 2.0 + 1.2) * 0.04;
    p.rArmF = Math.sin(t * 2.0 + 2.0) * 0.04;
    this.def.idlePose?.(p, t, st);

    // --- walk / run cycle: legs alternate, arms counter-swing, knees lift the swinging foot ---
    const w = this._walk;
    copyPose(REST, w);
    const amp = this.moveBlend;
    const run = this.runBlend * amp;
    const ph = this.phase;
    const s = Math.sin(ph);
    const c = Math.cos(ph);
    const A = (0.42 + 0.2 * run) * amp;
    w.hipsY = -LEG * (1 - Math.cos(A * Math.abs(s))) + 0.004 * amp; // keeps the stance foot on the ground
    w.hipsRY = s * 0.07 * amp;
    w.spineRX = 0.09 + 0.16 * run;
    w.spineRY = -s * 0.07 * amp;
    w.headRX = -0.05 * amp - 0.1 * run;
    w.headRY = s * 0.03 * amp;
    w.lArmF = -s * (0.5 + 0.35 * run) * amp;
    w.rArmF = s * (0.5 + 0.35 * run) * amp;
    w.lArmS = 0.2;
    w.rArmS = 0.2;
    w.lArmE = 0.22 + run * 0.7 + Math.max(0, s) * 0.5 * amp;
    w.rArmE = 0.22 + run * 0.7 + Math.max(0, -s) * 0.5 * amp;
    w.lLegF = s * A;
    w.rLegF = -s * A;
    w.lLegS = 0.1;
    w.rLegS = 0.1;
    w.lLegK = 0.05 + Math.max(0, c) * (1.0 + 0.5 * run) * amp;
    w.rLegK = 0.05 + Math.max(0, -c) * (1.0 + 0.5 * run) * amp;

    // --- blend idle / walk / air, then squash on landing ---
    const out = this._pose;
    mixPose(p, w, this.moveBlend, out);
    mixPose(out, AIR, this.airBlend, out);
    if (this.landT < 1 && grounded) {
      const l = Math.sin(this.landT * Math.PI);
      out.hipsY -= 0.09 * l;
      out.spineRX += 0.14 * l;
      out.lLegK += 0.55 * l;
      out.rLegK += 0.55 * l;
      out.lLegF += 0.2 * l;
      out.rLegF += 0.2 * l;
      out.lArmS += 0.25 * l;
      out.rArmS += 0.25 * l;
    }
    applyPose(this.rig, out);

    this.def.update?.(this, dt, st);
  }
}
