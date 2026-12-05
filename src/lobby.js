import * as THREE from 'three';
import { Stickman } from './characters/rig.js';
import { SKINS, IDLE_STATE } from './characters/skins.js';
import { toonMat, outline, canvasTexture, roundRect, makeSky, labelSprite, rng, clamp, damp, wrapAngle, TAU } from './util.js';

/**
 * The lobby: a small open-air pedestrian street. The camera is a third-person orbit
 * around the player; WASD / arrows move relative to where the camera looks.
 */

const WALK = 3.2;
const RUN = 5.6;
const JUMP_V = 6.6;
const GRAVITY = 18;
const SENS = 0.0023; // radians per px of mouse travel
const BOUND = { x: 11, z: 46.5 };
const OUT = 0x1c2233; // ink colour used for every outline in the street
const HORIZON = 0xdcecfb;
const SUN_DIR = new THREE.Vector3(0.42, 0.78, 0.36).normalize();
const SUN_RIGHT = new THREE.Vector3().crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize();
const SUN_UP = new THREE.Vector3().crossVectors(SUN_RIGHT, SUN_DIR).normalize();

// where each skin hangs out when it isn't the player
const HOMES = {
  qzl: { x: -1.9, z: 5.5, yaw: 1.1 },
  hyz: { x: -9.0, z: -9, yaw: Math.PI / 2 },
  tsq: { x: 2.3, z: -24.5, yaw: -1.25 },
  czy: { x: 8.6, z: 14, yaw: -Math.PI / 2 },
};

const _v = new THREE.Vector3();
const _t = new THREE.Vector3();
const _m4 = new THREE.Matrix4();

/* ---------- shared helpers ---------- */

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const _paint = new Map();
function paint(color) {
  let m = _paint.get(color);
  if (!m) {
    m = toonMat(color);
    _paint.set(color, m);
  }
  return m;
}

const css = (c) => '#' + c.getHexString();

/** Square paving tiles: 4x4 per texture repeat. */
const _paving = new Map();
function pavingTexture(base, grout) {
  const key = `${base}|${grout}`;
  if (!_paving.has(key)) {
    const r = rng(hash(key));
    const bc = new THREE.Color(base);
    const gc = new THREE.Color(grout);
    const tex = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = css(gc);
      ctx.fillRect(0, 0, w, h);
      const s = w / 4;
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          ctx.fillStyle = css(bc.clone().multiplyScalar(1 + (r() - 0.5) * 0.1));
          ctx.fillRect(x * s + 1.5, y * s + 1.5, s - 3, s - 3);
        }
      }
    });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    _paving.set(key, tex);
  }
  return _paving.get(key).clone(); // clones share the bitmap but carry their own repeat
}

function signTexture(name, accent) {
  return canvasTexture(512, 136, (ctx, w, h) => {
    ctx.fillStyle = '#262b40';
    roundRect(ctx, 0, 0, w, h, 22);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    roundRect(ctx, 6, 6, w - 12, h - 12, 18);
    ctx.stroke();
    ctx.fillStyle = '#fff8e6';
    ctx.font = '700 76px "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, w / 2, h / 2 + 4);
  });
}

function archTexture() {
  return canvasTexture(1024, 208, (ctx, w, h) => {
    ctx.fillStyle = '#2a2130';
    roundRect(ctx, 0, 0, w, h, 26);
    ctx.fill();
    ctx.strokeStyle = '#e6c27a';
    ctx.lineWidth = 7;
    roundRect(ctx, 9, 9, w - 18, h - 18, 20);
    ctx.stroke();
    ctx.fillStyle = '#fff4d2';
    ctx.font = '700 128px "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('简 约 步 行 街', w / 2, h / 2 + 6);
  });
}

const _awn = new Map();
function awningTexture(a, b) {
  const key = a + b;
  if (!_awn.has(key)) {
    const tex = canvasTexture(64, 128, (ctx, w, h) => {
      ctx.fillStyle = a;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = b;
      for (let y = 0; y < h; y += 32) ctx.fillRect(0, y, w, 16);
    });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    _awn.set(key, tex);
  }
  return _awn.get(key).clone();
}

const M = {
  glass: new THREE.MeshStandardMaterial({ color: 0x9cc3dc, roughness: 0.08, metalness: 0.55 }),
  door: new THREE.MeshStandardMaterial({ color: 0x5a4032, roughness: 0.55, metalness: 0.1 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x5b6472, roughness: 0.45, metalness: 0.7 }),
  board: new THREE.MeshStandardMaterial({ color: 0x1d2136, roughness: 0.6 }),
  bulb: new THREE.MeshBasicMaterial({ color: 0xfff6dc }),
};

function shadows(obj) {
  obj.traverse((o) => {
    if (o.isMesh && !o.userData.outline) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
}

/** Slab test: distance along unit direction d from o to the AABB, or null. */
function rayBox(o, d, b) {
  let tmin = 0;
  let tmax = Infinity;
  const axes = [[o.x, d.x, b.minX, b.maxX], [o.y, d.y, 0, b.h], [o.z, d.z, b.minZ, b.maxZ]];
  for (const [ov, dv, mn, mx] of axes) {
    if (Math.abs(dv) < 1e-8) {
      if (ov < mn || ov > mx) return null;
      continue;
    }
    let t1 = (mn - ov) / dv;
    let t2 = (mx - ov) / dv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

export class Lobby {
  constructor({ envTex, shadowSize = 2048 }) {
    this.scene = new THREE.Scene();
    this.scene.environment = envTex;
    this.scene.fog = new THREE.Fog(HORIZON, 60, 230);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 700);
    this.boxes = []; // building AABBs, used to keep the camera out of walls
    this.circles = []; // { x, z, r, h } props the player bumps into
    this.clouds = [];
    this.actors = new Map();
    this.labels = new Map();
    this.equippedId = SKINS[0].id;
    this.windows = [];
    this.time = 0;
    this.rand = rng(5);

    this.player = { x: 0, y: 0, z: 16, vx: 0, vy: 0, vz: 0, yaw: Math.PI, grounded: true, coyote: 0, buffer: 0 };
    this.yaw = 0; // camera orbit: 0 looks down -Z
    this.pitch = 0.24;
    this.dist = 5.6;
    this.distTarget = 5.6;
    this.camT = new THREE.Vector3(0, 1.25, 16);

    this.buildLights(shadowSize);
    this.sky = makeSky({ top: '#4f93ea', horizon: '#dcecfb', sunDir: SUN_DIR, sunColor: '#fff6dc', sunPower: 1.2, radius: 340 });
    this.scene.add(this.sky);
    this.buildGround();
    this.buildBuildings();
    this.buildFurniture();
    this.buildBackdrop();
    this.buildActors();
  }

  buildLights(shadowSize) {
    this.shadowSize = shadowSize;
    this.sun = new THREE.DirectionalLight(0xfff3df, 3.0);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    const sc = this.sun.shadow.camera;
    sc.left = -17;
    sc.right = 17;
    sc.top = 17;
    sc.bottom = -17;
    sc.near = 1;
    sc.far = 90;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0xcfe6ff, 0xe8dcc4, 1.5));
  }

  buildGround() {
    const s = this.scene;
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2), paint(0xc5dcae));
    grass.receiveShadow = true;
    s.add(grass);

    const streetMap = pavingTexture('#d9d3c7', '#cbc4b6');
    streetMap.repeat.set(8, 56);
    const street = new THREE.Mesh(new THREE.PlaneGeometry(16, 112).rotateX(-Math.PI / 2), toonMat(0xffffff, { map: streetMap }));
    street.position.y = 0.01;
    street.receiveShadow = true;
    s.add(street);

    const walkMap = pavingTexture('#efeae0', '#e2dccf');
    walkMap.repeat.set(2, 56);
    const walkMat = toonMat(0xffffff, { map: walkMap });
    for (const side of [-1, 1]) {
      const walk = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 112).rotateX(-Math.PI / 2), walkMat);
      walk.position.set(side * 9.75, 0.012, 0);
      walk.receiveShadow = true;
      s.add(walk);

      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 112), paint(0xfaf6ec));
      curb.position.set(side * 7.9, 0.035, 0);
      curb.receiveShadow = true;
      s.add(curb);
      outline(curb, OUT, 0.012);
    }
  }

  buildBuildings() {
    const rand = rng(5);
    const names = ['咖啡铺', '书店', '面包房', '花店', '杂货铺', '冰淇淋', '修理铺', '文具店', '唱片店', '照相馆', '茶铺', '便利店'];
    const colors = [0xf6f1e7, 0xf3e3d3, 0xdcebe3, 0xdbe7f3, 0xf6e0e6, 0xefe9dc, 0xe8e2cf, 0xf0eadf];
    const awnings = [['#e5534b', '#fff5ec'], ['#3b82c4', '#f4f9ff'], ['#3aa66a', '#f2fff7'], ['#e39a2e', '#fffaf0'], ['#7c5cc4', '#f7f3ff']];
    let k = 0;
    for (const side of [-1, 1]) {
      let z = -45;
      while (z < 43) {
        const w = 7 + rand() * 4; // along the street
        const h = 4.5 + rand() * 4.5;
        const d = 8 + rand() * 2; // away from the street
        this.makeBuilding(side, z + w / 2, w, h, d, colors[k % colors.length], names[k % names.length], awnings[k % awnings.length], rand);
        z += w + 0.6;
        k++;
      }
    }
    // every window shares one geometry + material, so they all draw in a single call
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1.15, 1.0), M.glass, this.windows.length);
    this.windows.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.castShadow = true;
    inst.receiveShadow = true;
    this.scene.add(inst);
  }

  makeBuilding(side, zc, w, h, d, color, name, awn, rand) {
    const s = this.scene;
    const fx = side * 11.6; // facade plane
    const cx = side * (11.6 + d / 2);

    const body = new THREE.Mesh(new THREE.BoxGeometry(d, h, w), paint(color));
    body.position.set(cx, h / 2, zc);
    s.add(body);
    outline(body, OUT, 0.04);

    const parapet = new THREE.Mesh(new THREE.BoxGeometry(d + 0.35, 0.28, w + 0.35), paint(new THREE.Color(color).multiplyScalar(0.86).getHex()));
    parapet.position.set(cx, h + 0.1, zc);
    s.add(parapet);
    outline(parapet, OUT, 0.025);

    // ground floor: glass front, door, awning, sign board
    const glassW = w * 0.58;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.25, glassW), M.glass);
    glass.position.set(fx - side * 0.02, 1.2, zc + w * 0.17);
    s.add(glass);
    outline(glass, OUT, 0.012);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.15, 0.95), M.door);
    door.position.set(fx - side * 0.02, 1.075, zc - w * 0.33);
    s.add(door);
    outline(door, OUT, 0.012);

    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 0.05, glassW + 0.3),
      toonMat(0xffffff, { map: awningTexture(awn[0], awn[1]) }),
    );
    awning.material.map.repeat.set(1, Math.round((glassW + 0.3) / 0.45));
    awning.position.set(fx - side * 0.52, 2.72, zc + w * 0.17);
    awning.rotation.z = 0.24 * side; // outer edge droops toward the street
    s.add(awning);
    outline(awning, OUT, 0.015);

    const signW = Math.min(3.6, w * 0.5);
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.12, signW + 0.16), M.board);
    board.position.set(fx - side * 0.045, 3.55, zc);
    s.add(board);
    outline(board, OUT, 0.012);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(signW, 0.95), new THREE.MeshBasicMaterial({ map: signTexture(name, awn[0]), toneMapped: false }));
    sign.position.set(fx - side * 0.09, 3.55, zc);
    sign.rotation.y = -side * Math.PI / 2;
    s.add(sign);

    // upper floors: window grid
    const cols = Math.max(1, Math.floor((w - 1.2) / 2.3));
    const floors = Math.max(0, Math.floor((h - 3.9) / 1.75));
    for (let f = 0; f < floors; f++) {
      for (let c = 0; c < cols; c++) {
        this.windows.push(_m4.makeTranslation(fx - side * 0.03, 4.9 + f * 1.75, zc - ((cols - 1) * 2.3) / 2 + c * 2.3).clone());
      }
    }

    // a little roof clutter for silhouette variety
    const props = 1 + Math.floor(rand() * 2);
    for (let i = 0; i < props; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.4), M.metal);
      b.position.set(cx + (rand() - 0.5) * (d - 3), h + 0.64, zc + (rand() - 0.5) * (w - 3));
      s.add(b);
      outline(b, OUT, 0.02);
    }

    shadows(body);
    shadows(parapet);
    shadows(glass);
    shadows(door);
    shadows(awning);
    shadows(board);
    this.boxes.push({
      minX: Math.min(fx, fx + side * d),
      maxX: Math.max(fx, fx + side * d),
      minZ: zc - w / 2,
      maxZ: zc + w / 2,
      h,
    });
  }

  buildFurniture() {
    const rand = this.rand;
    for (const side of [-1, 1]) {
      for (let z = -42; z <= 42; z += 12) this.makeLamp(side * 8.5, z);
      for (let z = -36; z <= 36; z += 12) this.makeTree(side * 10.2, z + (side > 0 ? 0 : 1.5), 0.9 + rand() * 0.35);
    }
    for (const z of [-32, -10.5, 10.5, 32]) this.makePlanter(0, z);
    for (const z of [-21, 0, 21]) this.makeBench(0, z);
    for (const z of [-47.6, 47.6]) {
      for (let x = -6; x <= 6; x += 2) {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.6, 10), M.metal);
        b.position.set(x, 0.3, z);
        shadows(b);
        this.scene.add(b);
        outline(b, OUT, 0.01);
      }
    }
    this.makeArch(-50.5);
    this.makeArch(50.5);
  }

  makeLamp(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const add = (mesh) => {
      g.add(mesh);
      outline(mesh, OUT, 0.012);
    };
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.12, 12), M.metal);
    base.position.y = 0.06;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 3.6, 10), M.metal);
    pole.position.y = 1.8;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.12, 0.1, 12), M.metal);
    cap.position.y = 3.55;
    add(base);
    add(pole);
    add(cap);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), M.bulb);
    bulb.position.y = 3.4;
    g.add(bulb);
    shadows(g);
    this.scene.add(g);
    this.circles.push({ x, z, r: 0.2, h: 3 });
  }

  makeTree(x, z, s) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.scale.setScalar(s);
    g.rotation.y = this.rand() * TAU;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 1.7, 10), paint(0x9b7453));
    trunk.position.y = 0.85;
    g.add(trunk);
    outline(trunk, OUT, 0.012);
    const greens = [0x79bf74, 0x8ecf88, 0x63ad63];
    const blobs = [[0, 2.3, 0, 0.95], [0.55, 2.0, 0.2, 0.7], [-0.5, 2.05, -0.15, 0.65], [0.1, 2.95, 0, 0.6]];
    blobs.forEach(([bx, by, bz, r], i) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12), paint(greens[i % 3]));
      b.position.set(bx, by, bz);
      g.add(b);
      outline(b, OUT, 0.02);
    });
    shadows(g);
    this.scene.add(g);
    this.circles.push({ x, z, r: 0.32 * s, h: 3 });
  }

  makePlanter(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.56, 0.5, 20), paint(0xd9cbb6));
    pot.position.y = 0.25;
    g.add(pot);
    outline(pot, OUT, 0.014);
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.62, 18, 12), paint(0x7cc07a));
    bush.position.y = 0.95;
    const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.38, 14, 10), paint(0x95d68c));
    tuft.position.set(0.3, 1.12, 0.12);
    g.add(bush, tuft);
    outline(bush, OUT, 0.016);
    outline(tuft, OUT, 0.012);
    shadows(g);
    this.scene.add(g);
    this.circles.push({ x, z, r: 0.75, h: 0.6 });
  }

  makeBench(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const add = (mesh, w) => {
      g.add(mesh);
      outline(mesh, OUT, w);
    };
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 1.7), paint(0xc08a5a));
    seat.position.y = 0.45;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 1.7), paint(0xc08a5a));
    back.position.set(-0.22, 0.7, 0);
    add(seat, 0.014);
    add(back, 0.012);
    for (const zz of [-0.7, 0.7]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.07), M.metal);
      leg.position.set(0, 0.21, zz);
      add(leg, 0.01);
    }
    shadows(g);
    this.scene.add(g);
    this.circles.push({ x, z, r: 0.85, h: 0.55 });
  }

  makeArch(z) {
    const g = new THREE.Group();
    g.position.z = z;
    const add = (mesh, w) => {
      g.add(mesh);
      outline(mesh, OUT, w);
    };
    for (const x of [-8.6, 8.6]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.2, 0.6), paint(0xf4efe4));
      pillar.position.set(x, 2.6, 0);
      add(pillar, 0.03);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.7, 0.6), paint(0xe9dcc4));
    beam.position.y = 5.45;
    add(beam, 0.03);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.3), new THREE.MeshBasicMaterial({ map: archTexture(), toneMapped: false }));
    sign.position.set(0, 5.45, z > 0 ? -0.36 : 0.36); // face the street
    if (z > 0) sign.rotation.y = Math.PI;
    g.add(sign);
    shadows(g);
    this.scene.add(g);
  }

  buildBackdrop() {
    const rand = rng(99);
    const hillMats = [paint(0xa9cbb4), paint(0x9fc0d4), paint(0xb4d3bd)];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + rand() * 0.4;
      const r = 190 + rand() * 50;
      const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), hillMats[i % 3]);
      hill.scale.set(60 + rand() * 40, 16 + rand() * 16, 60 + rand() * 40);
      hill.position.set(Math.cos(a) * r, -4, Math.sin(a) * r);
      this.scene.add(hill);
    }
    for (let i = 0; i < 10; i++) {
      const c = this.makeCloud(0.8 + rand() * 0.8);
      c.position.set((rand() - 0.5) * 260, 28 + rand() * 18, (rand() - 0.5) * 280);
      c.userData.v = 0.5 + rand() * 0.7;
      this.clouds.push(c);
    }
  }

  makeCloud(s) {
    const g = new THREE.Group();
    const m = paint(0xffffff);
    const puffs = [[0, 0, 0, 3.2], [2.9, -0.5, 0.3, 2.3], [-2.9, -0.6, -0.2, 2.1], [0.6, 1.5, -0.4, 2.2]];
    for (const [x, y, z, r] of puffs) {
      const p = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), m);
      p.position.set(x, y, z);
      p.scale.y = 0.75;
      g.add(p);
      outline(p, OUT, 0.06);
    }
    g.scale.setScalar(s);
    this.scene.add(g);
    return g;
  }

  buildActors() {
    for (const def of SKINS) {
      const s = new Stickman(def);
      s.home = HOMES[def.id];
      s.object.position.set(s.home.x, 0, s.home.z);
      s.object.rotation.y = s.home.yaw;
      s.addTo(this.scene);
      this.actors.set(def.id, s);

      const label = labelSprite(def.name, { accent: def.accent });
      label.position.set(s.home.x, def.labelY, s.home.z);
      this.scene.add(label);
      this.labels.set(def.id, label);
    }
  }

  /** Swaps which skin the player controls; the old one walks back to its spot. */
  setEquipped(id) {
    const prev = this.actors.get(this.equippedId);
    if (prev && this.equippedId !== id) {
      prev.object.position.set(prev.home.x, 0, prev.home.z);
      prev.object.rotation.y = prev.home.yaw;
    }
    this.equippedId = id;
    for (const [k, l] of this.labels) l.visible = k !== id;
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Keeps the shadow frustum centred on the player. Snapping to whole texels stops the shadow edge from crawling. */
  followSun(x, z) {
    const texel = 34 / this.shadowSize;
    const snap = (v) => Math.round(v / texel) * texel;
    _t.set(0, 0, 0)
      .addScaledVector(SUN_RIGHT, snap(x * SUN_RIGHT.x + z * SUN_RIGHT.z))
      .addScaledVector(SUN_UP, snap(x * SUN_UP.x + z * SUN_UP.z))
      .addScaledVector(SUN_DIR, x * SUN_DIR.x + z * SUN_DIR.z);
    this.sun.target.position.copy(_t);
    this.sun.position.copy(_t).addScaledVector(SUN_DIR, 45);
  }

  collide(p) {
    for (const c of this.circles) {
      if (p.y > c.h) continue; // low props can be jumped over
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const rr = c.r + 0.3;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-8) {
        const d = Math.sqrt(d2);
        p.x = c.x + (dx / d) * rr;
        p.z = c.z + (dz / d) * rr;
      }
    }
    p.x = clamp(p.x, -BOUND.x, BOUND.x);
    p.z = clamp(p.z, -BOUND.z, BOUND.z);
  }

  /** @param input Input @param active whether controls are accepted (false while paused) */
  update(dt, input, { active = true } = {}) {
    this.time += dt;
    const p = this.player;

    // look
    const look = input.consumeLook();
    if (active) {
      this.yaw -= look.x * SENS;
      this.pitch = clamp(this.pitch + look.y * SENS, -0.15, 1.15);
    }

    // move relative to the camera: forward is where the camera looks
    let mx = active ? input.moveX : 0;
    let my = active ? input.moveY : 0;
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    const top = input.running ? RUN : WALK;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const accel = p.grounded ? 11 : 4.5;
    p.vx = damp(p.vx, (fx * my + rx * mx) * top, accel, dt);
    p.vz = damp(p.vz, (fz * my + rz * mx) * top, accel, dt);

    // jump, with coyote time + input buffering so it feels forgiving
    const jumped = input.consumeJump();
    p.buffer = active && jumped ? 0.12 : p.buffer - dt;
    p.coyote = p.grounded ? 0.1 : p.coyote - dt;
    if (p.buffer > 0 && p.coyote > 0) {
      p.vy = JUMP_V;
      p.grounded = false;
      p.buffer = 0;
      p.coyote = 0;
    }
    p.vy = Math.max(-22, p.vy - GRAVITY * dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    if (p.y <= 0) {
      p.y = 0;
      p.vy = 0;
      p.grounded = true;
    } else {
      p.grounded = false;
    }
    this.collide(p);

    // face the direction of travel
    const speed = Math.hypot(p.vx, p.vz);
    if (speed > 0.35) {
      const want = Math.atan2(p.vx, p.vz);
      p.yaw += wrapAngle(want - p.yaw) * (1 - Math.exp(-14 * dt));
    }

    // animate everyone
    const me = this.actors.get(this.equippedId);
    me.object.position.set(p.x, p.y, p.z);
    me.object.rotation.y = p.yaw;
    _v.set(p.vx, p.vy, p.vz);
    me.update(dt, { speed, grounded: p.grounded, velocity: _v });

    for (const [id, s] of this.actors) {
      if (id === this.equippedId) continue;
      const h = s.home; // bystanders turn to watch you when you come close
      const dx = p.x - h.x;
      const dz = p.z - h.z;
      const want = dx * dx + dz * dz < 56 ? Math.atan2(dx, dz) : h.yaw;
      s.object.rotation.y += wrapAngle(want - s.object.rotation.y) * (1 - Math.exp(-3 * dt));
      s.update(dt, IDLE_STATE);
    }

    // camera: smoothed orbit that never enters a wall
    this.dist = damp(this.dist, this.distTarget, 8, dt);
    _t.set(p.x, p.y + 1.25, p.z);
    this.camT.x = damp(this.camT.x, _t.x, 16, dt);
    this.camT.y = damp(this.camT.y, _t.y, 16, dt);
    this.camT.z = damp(this.camT.z, _t.z, 16, dt);
    const cp = Math.cos(this.pitch);
    _v.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    let d = this.dist;
    for (const b of this.boxes) {
      const hit = rayBox(this.camT, _v, b);
      if (hit !== null && hit < d) d = Math.max(0.9, hit - 0.35);
    }
    const cam = this.camera;
    cam.position.set(this.camT.x + _v.x * d, Math.max(0.45, this.camT.y + _v.y * d), this.camT.z + _v.z * d);
    cam.lookAt(this.camT.x, this.camT.y + 0.05, this.camT.z);
    this.sky.position.set(cam.position.x, 0, cam.position.z);

    this.followSun(p.x, p.z);
    for (const c of this.clouds) {
      c.position.x += c.userData.v * dt;
      if (c.position.x > 170) c.position.x = -170;
    }
  }
}
