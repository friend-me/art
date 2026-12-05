import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Stickman } from './characters/rig.js';
import { SKINS, getSkin, IDLE_STATE } from './characters/skins.js';
import { canvasTexture, dotTexture, glowTexture, makeSky, rng, clamp, lerp, damp, easeOutCubic, easeInCubic, easeOutBack, pulse, TAU, DEG } from './util.js';

/**
 * The skin selection screen's 3D part: a dark stage with a pedestal, the selected
 * skin standing on it, and — rendered into round "windows" cut into the DOM list —
 * a live 3D portrait of every unlocked skin.
 */

const STAGE_Y = 0.14;
const BLOOM_BASE = 0.55;
const HIDES_Y = -2.6; // below the floor, where off-stage skins wait

const _themeCache = new Map();
/** Pre-parsed THREE.Color versions of a skin's theme, so per-frame lerping allocates nothing. */
function themeColors(def) {
  let c = _themeCache.get(def.id);
  if (!c) {
    c = {
      top: new THREE.Color(def.theme.top),
      bottom: new THREE.Color(def.theme.bottom),
      rim: new THREE.Color(def.theme.rim),
      glow: new THREE.Color(def.theme.glow),
      portrait: new THREE.Color(def.theme.portrait),
    };
    _themeCache.set(def.id, c);
  }
  return c;
}

function magicCircleTexture() {
  return canvasTexture(1024, 1024, (ctx, w, h) => {
    const c = w / 2;
    const r = rng(3);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    const ring = (rad, lw) => {
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(c, c, rad, 0, TAU);
      ctx.stroke();
    };
    ring(500, 5);
    ring(486, 1.5);
    ring(440, 2);
    ring(400, 3);
    ring(384, 1.5);
    ring(330, 2.5);
    ring(206, 4);
    ring(192, 1.5);

    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU;
      const major = i % 6 === 0;
      ctx.lineWidth = major ? 4 : 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * (major ? 452 : 466), c + Math.sin(a) * (major ? 452 : 466));
      ctx.lineTo(c + Math.cos(a) * 486, c + Math.sin(a) * 486);
      ctx.stroke();
    }

    // rune-like strokes between the two middle rings
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU;
      ctx.save();
      ctx.translate(c + Math.cos(a) * 365, c + Math.sin(a) * 365);
      ctx.rotate(a + Math.PI / 2);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-10, -16);
      for (let k = 0; k < 4; k++) ctx.lineTo((r() - 0.5) * 22, -16 + (k + 1) * 8);
      ctx.stroke();
      ctx.restore();
    }

    // hexagram inside the inner ring
    for (const off of [0, Math.PI / 3]) {
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i <= 6; i++) {
        const a = (i / 6) * TAU - Math.PI / 2 + off;
        const x = c + Math.cos(a) * 330;
        const y = c + Math.sin(a) * 330;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  });
}

export class Showcase {
  constructor({ renderer, envTex, getPortraits }) {
    this.renderer = renderer;
    this.getPortraits = getPortraits;
    this.w = 1;
    this.h = 1;
    this.t = 0;
    this.userYaw = 0;
    this.yawVel = 0;
    this.dragging = false;
    this.zoom = 1;
    this.introT = 1;
    this.out = null;
    this.inc = null;
    this.burstT = 1;
    this.flashT = 1;
    this.currentId = SKINS[0].id;
    this.glowMats = []; // materials whose colour follows the selected skin's theme

    this.scene = new THREE.Scene();
    this.scene.environment = envTex;
    this.scene.fog = new THREE.FogExp2(0x04061a, 0.03);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
    this.portraitScene = new THREE.Scene();
    this.portraitScene.environment = envTex;

    this.theme = { top: new THREE.Color(), bottom: new THREE.Color(), rim: new THREE.Color(), glow: new THREE.Color() };
    const th = getSkin(this.currentId).theme;
    this.theme.top.set(th.top);
    this.theme.bottom.set(th.bottom);
    this.theme.rim.set(th.rim);
    this.theme.glow.set(th.glow);

    this.buildStage();
    this.buildCharacters();
    this.buildPortraits();
    this.applyTheme();

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM_BASE, 0.55, 0.88);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.setPixelRatio(renderer.getPixelRatio());
  }

  /* ---------- the stage ---------- */

  _glow(k, opts = {}) {
    const m = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, ...opts });
    this.glowMats.push({ mat: m, k });
    return m;
  }

  _circle(size, y, k) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), this._glow(k, { map: magicCircleTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    mesh.position.y = y;
    return mesh;
  }

  buildStage() {
    const s = this.scene;
    const first = getSkin(this.currentId).theme;

    this.sky = makeSky({ radius: 120, top: first.top, horizon: first.bottom, bottom: first.top, sunPower: 0 });
    s.add(this.sky);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(70, 80).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x0c1020, roughness: 0.42, metalness: 0.55 }),
    );
    floor.receiveShadow = true;
    s.add(floor);

    this.circle1 = this._circle(6.6, 0.012, 1.25);
    this.circle2 = this._circle(3.8, 0.016, 0.9);
    s.add(this.circle1, this.circle2);

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(1.42, 1.52, STAGE_Y, 72),
      new THREE.MeshStandardMaterial({ color: 0x171b30, roughness: 0.26, metalness: 0.7 }),
    );
    pedestal.position.y = STAGE_Y / 2;
    pedestal.receiveShadow = true;
    s.add(pedestal);

    this.rimRing = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.016, 10, 120).rotateX(Math.PI / 2), this._glow(2.0));
    this.rimRing.position.y = STAGE_Y + 0.004;
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.006, 8, 100).rotateX(Math.PI / 2), this._glow(1.3));
    innerRing.position.y = STAGE_Y + 0.003;
    s.add(this.rimRing, innerRing);

    // ornamental rings behind the model
    this.ringGroup = new THREE.Group();
    this.ringGroup.position.set(0, 2.35, -2.9);
    this.ringGroup.rotation.x = 0.2;
    s.add(this.ringGroup);
    this.ringA = new THREE.Mesh(new THREE.TorusGeometry(3.15, 0.014, 8, 220), this._glow(1.7));
    this.ringB = new THREE.Group();
    this.ringB.add(new THREE.Mesh(new THREE.TorusGeometry(3.6, 0.005, 6, 220), this._glow(1.2)));
    const tickGeo = new THREE.BoxGeometry(0.022, 0.2, 0.022);
    const tickMat = this._glow(1.4);
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU;
      const m = new THREE.Mesh(tickGeo, tickMat);
      m.position.set(Math.cos(a) * 3.82, Math.sin(a) * 3.82, 0);
      m.rotation.z = a;
      m.scale.y = i % 3 === 0 ? 1.6 : 0.7;
      this.ringB.add(m);
    }
    this.ringGroup.add(this.ringA, this.ringB);

    // faint rays fanning out from the rings
    this.rays = new THREE.Group();
    this.rayMat = this._glow(1.3, { transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const rayGeo = new THREE.PlaneGeometry(0.03, 8.5);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU;
      const m = new THREE.Mesh(rayGeo, this.rayMat);
      m.position.set(Math.sin(a) * 4.4, Math.cos(a) * 4.4, -0.03);
      m.rotation.z = -a;
      this.rays.add(m);
    }
    this.ringGroup.add(this.rays);

    // spotlight cone + a light pillar used for the equip flash
    const coneTex = canvasTexture(16, 128, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.6, 'rgba(255,255,255,0.18)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(3.1, 11, 48, 1, true),
      new THREE.MeshBasicMaterial({ map: coneTex, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }),
    );
    cone.position.y = STAGE_Y + 5.5;
    s.add(cone);

    this.pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.8, 6.5, 32, 1, true),
      new THREE.MeshBasicMaterial({ map: coneTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }),
    );
    this.pillar.position.y = STAGE_Y + 3.25;
    this.pillar.visible = false;
    s.add(this.pillar);

    this.burst = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.03, 8, 100).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    );
    this.burst.visible = false;
    s.add(this.burst);

    // drifting gold dust
    const N = this.pCount = 420;
    const rnd = rng(101);
    const pos = new Float32Array(N * 3);
    this.pSpeed = new Float32Array(N);
    this.pBase = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = rnd() * TAU;
      const r = 0.6 + rnd() * 7;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = rnd() * 7.5;
      pos[i * 3 + 2] = Math.sin(a) * r;
      this.pSpeed[i] = 0.08 + rnd() * 0.25;
      this.pBase[i] = a;
    }
    const pg = new THREE.BufferGeometry();
    this.pAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    pg.setAttribute('position', this.pAttr);
    this.pMat = new THREE.PointsMaterial({ size: 0.055, map: dotTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    this.particles = new THREE.Points(pg, this.pMat);
    this.particles.frustumCulled = false;
    s.add(this.particles);

    // lights: a warm key spot, a theme-coloured rim from behind, soft fill
    this.spot = new THREE.SpotLight(0xfff1d8, 420, 30, 0.46, 0.55, 1.6);
    this.spot.position.set(1.6, 9.5, 5.5);
    this.spot.target.position.set(0, 1, 0);
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(1024, 1024);
    this.spot.shadow.bias = -0.0004;
    this.spot.shadow.normalBias = 0.03;
    this.spot.shadow.camera.near = 2;
    this.spot.shadow.camera.far = 20;
    this.rim = new THREE.DirectionalLight(0xffffff, 2.2);
    this.rim.position.set(-3, 4.5, -5);
    s.add(this.spot, this.spot.target, this.rim, new THREE.HemisphereLight(0x5566aa, 0x0a0a14, 0.9));
    const fill = new THREE.PointLight(0xffe6c0, 18, 12, 2);
    fill.position.set(1.5, 2.2, 5);
    s.add(fill);

    this.turn = new THREE.Group(); // drag to spin the model
    this.turn.position.y = STAGE_Y;
    s.add(this.turn);
  }

  buildCharacters() {
    this.chars = new Map();
    for (const def of SKINS) {
      const s = new Stickman(def);
      s.addTo(this.turn);
      s.setVisible(false);
      this.chars.set(def.id, s);
    }
  }

  buildPortraits() {
    const ps = this.portraitScene;
    this.portraitCam = new THREE.PerspectiveCamera(28, 1, 0.05, 30);
    ps.add(this.portraitCam);

    const key = new THREE.DirectionalLight(0xfff2dc, 3.0);
    key.position.set(1.5, 2.5, 3);
    this.pRim = new THREE.DirectionalLight(0xffffff, 1.8);
    this.pRim.position.set(-2, 1.6, -2.5);
    ps.add(key, this.pRim, new THREE.HemisphereLight(0x8899cc, 0x22223a, 1.3));

    const size = 2 * 3 * Math.tan(14 * DEG) * 1.04; // just enough to fill the view from 3 m away
    this.pBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: glowTexture(), toneMapped: false }));
    this.pBackdrop.scale.set(size, size, 1);
    this.pBackdrop.position.z = -3;
    this.portraitCam.add(this.pBackdrop);

    this.portraits = new Map();
    for (const def of SKINS) {
      const s = new Stickman(def);
      s.addTo(ps);
      s.setVisible(false);
      this.portraits.set(def.id, s);
    }
  }

  /* ---------- theming ---------- */

  applyTheme() {
    const T = this.theme;
    const cols = themeColors(getSkin(this.currentId));
    for (const g of this.glowMats) g.mat.color.copy(T.glow).multiplyScalar(g.k);
    this.rim.color.copy(T.rim);
    this.pRim.color.copy(T.rim);
    this.pMat.color.copy(T.glow).multiplyScalar(1.7);
    this.burst.material.color.copy(T.glow).multiplyScalar(2.2);
    this.pillar.material.color.copy(T.glow).multiplyScalar(1.6);
    this.pBackdrop.material.color.copy(cols.portrait);
    const u = this.sky.material.uniforms;
    u.top.value.copy(T.top);
    u.horizon.value.copy(T.bottom);
    u.bottom.value.copy(T.top);
    this.scene.fog.color.copy(T.top);
  }

  /* ---------- public API ---------- */

  resize(w, h) {
    this.w = w;
    this.h = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  /** Shows the stage with `id` on the pedestal and starts the camera intro. */
  open(id) {
    this.currentId = id;
    this.out = null;
    this.inc = null;
    for (const [k, s] of this.chars) {
      s.object.position.y = 0;
      s.setVisible(k === id);
    }
    const c = themeColors(getSkin(id));
    this.theme.top.copy(c.top);
    this.theme.bottom.copy(c.bottom);
    this.theme.rim.copy(c.rim);
    this.theme.glow.copy(c.glow);
    this.introT = 0;
    this.userYaw = 0;
    this.yawVel = 0;
    this.t = 0;
  }

  /** Swaps the skin on the pedestal: the old one sinks, the new one rises out of it. */
  select(id) {
    if (id === this.currentId || !this.chars.has(id)) return;
    this.out = { s: this.chars.get(this.currentId), t: 0 };
    this.currentId = id;
    const next = this.chars.get(id);
    next.object.position.y = HIDES_Y;
    next.setVisible(true);
    this.inc = { s: next, t: 0, fired: false };
  }

  /** Light pillar + bloom spike when a skin is equipped. */
  flash() {
    this.flashT = 0;
  }

  turnBy(delta) {
    this.userYaw += delta;
    this.yawVel = delta * 30;
  }

  zoomBy(delta) {
    this.zoom = clamp(this.zoom + delta, 0.7, 1.5);
  }

  /* ---------- per-frame ---------- */

  update(dt) {
    this.t += dt;

    // colours glide toward the selected skin's theme
    const cols = themeColors(getSkin(this.currentId));
    const T = this.theme;
    const k = 1 - Math.exp(-5 * dt);
    T.top.lerp(cols.top, k);
    T.bottom.lerp(cols.bottom, k);
    T.rim.lerp(cols.rim, k);
    T.glow.lerp(cols.glow, k);
    this.applyTheme();

    this.circle1.rotation.z += dt * 0.1;
    this.circle2.rotation.z -= dt * 0.17;
    this.ringA.rotation.z += dt * 0.05;
    this.ringB.rotation.z -= dt * 0.09;
    this.rays.rotation.z += dt * 0.02;

    const arr = this.pAttr.array;
    for (let i = 0; i < this.pCount; i++) {
      const j = i * 3;
      arr[j + 1] += this.pSpeed[i] * dt;
      arr[j] += Math.sin(this.t * 0.4 + this.pBase[i]) * 0.05 * dt;
      arr[j + 2] += Math.cos(this.t * 0.35 + this.pBase[i]) * 0.05 * dt;
      if (arr[j + 1] > 7.5) arr[j + 1] = 0.1;
    }
    this.pAttr.needsUpdate = true;

    for (const s of this.chars.values()) if (s.object.visible) s.update(dt, IDLE_STATE);

    if (this.out) {
      this.out.t += dt / 0.3;
      const u = Math.min(1, this.out.t);
      this.out.s.object.position.y = HIDES_Y * easeInCubic(u);
      if (u >= 1) {
        this.out.s.setVisible(false);
        this.out = null;
      }
    }
    if (this.inc) {
      this.inc.t += dt;
      const u = clamp((this.inc.t - 0.12) / 0.55, 0, 1);
      // easeOutBack overshoots a touch, so the skin hops as it lands
      this.inc.s.object.position.y = lerp(HIDES_Y, 0, Math.min(1.04, easeOutBack(u)));
      if (u > 0.35 && !this.inc.fired) {
        this.inc.fired = true;
        this.fire();
      }
      if (u >= 1) this.inc = null;
    }

    if (this.burstT < 1) {
      this.burstT = Math.min(1, this.burstT + dt / 0.7);
      this.burst.visible = this.burstT < 1;
      this.burst.scale.setScalar(lerp(0.4, 4.4, easeOutCubic(this.burstT)));
      this.burst.material.opacity = 1 - this.burstT;
    }
    if (this.flashT < 1) {
      this.flashT = Math.min(1, this.flashT + dt / 0.6);
      const p = pulse(this.flashT);
      this.bloom.strength = BLOOM_BASE + 0.9 * p;
      this.pillar.visible = p > 0.01;
      this.pillar.material.opacity = 0.35 * p;
      this.pillar.rotation.y += dt * 2;
    }

    // turntable: drag with inertia, slow idle sway, drifts back to front when let go
    this.yawVel *= Math.exp(-4 * dt);
    this.userYaw += this.yawVel * dt;
    if (!this.dragging) this.userYaw = damp(this.userYaw, 0, 0.25, dt);
    this.turn.rotation.y = this.userYaw + Math.sin(this.t * 0.45) * 0.14;

    // camera: dolly in from a close-up on the head to the full-body shot, then float
    this.introT = Math.min(1, this.introT + dt / 1.6);
    const e = easeOutCubic(this.introT);
    const aspect = this.w / this.h;
    const wide = clamp((aspect - 1.15) / 0.5, 0, 1);
    const shift = -0.62 * wide; // nudge the model right of centre so it clears the skin list
    const dist = 6.1 * this.zoom * (1 + Math.max(0, 1.15 - aspect) * 0.75);
    this.camera.position.set(
      lerp(shift, shift + 0.25, e),
      lerp(1.62, 1.5, e) + Math.sin(this.t * 0.5) * 0.025,
      lerp(2.4, dist, e),
    );
    this.camera.lookAt(shift, lerp(1.5, 1.02, e), 0);
  }

  /** Draws the stage, then each skin's head into its round window in the list. */
  render(dt) {
    this.composer.render();
    const rects = this.getPortraits();
    if (!rects.length) return;

    const r = this.renderer;
    const W = this.w;
    const H = this.h;
    const prevAuto = r.autoClear;
    r.autoClear = false;
    r.setScissorTest(true);
    for (const rc of rects) {
      if (rc.w < 6 || rc.h < 6) continue;
      if (rc.x + rc.w <= 0 || rc.y + rc.h <= 0 || rc.x >= W || rc.y >= H) continue;
      const y = H - rc.y - rc.h; // GL viewport origin is the bottom-left corner
      r.setViewport(rc.x, y, rc.w, rc.h);
      r.setScissor(rc.x, y, rc.w, rc.h);
      r.clearDepth();

      const def = getSkin(rc.id);
      const cam = this.portraitCam;
      const pp = def.portrait;
      for (const [id, inst] of this.portraits) {
        const on = id === rc.id;
        inst.setVisible(on);
        if (on) {
          inst.update(dt, IDLE_STATE);
          inst.object.rotation.y = Math.sin(inst.time * 0.6) * 0.25;
        }
      }
      cam.aspect = rc.w / rc.h;
      cam.updateProjectionMatrix();
      const d = pp.dist;
      cam.position.set(Math.sin(pp.yaw) * Math.cos(pp.pitch) * d, pp.y + Math.sin(pp.pitch) * d, Math.cos(pp.yaw) * Math.cos(pp.pitch) * d);
      cam.lookAt(0, pp.y, 0);
      r.render(this.portraitScene, cam);
    }
    r.setScissorTest(false);
    r.setViewport(0, 0, W, H);
    r.setScissor(0, 0, W, H);
    r.autoClear = prevAuto;
  }

  /** Shockwave ring when the new skin lands on the pedestal. */
  fire() {
    this.burstT = 0;
    this.burst.visible = true;
    this.burst.scale.setScalar(0.4);
    this.burst.material.opacity = 1;
  }
}
