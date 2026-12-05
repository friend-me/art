import * as THREE from 'three';
import { rng, smoothstep, TAU } from '../util.js';

function bitGeometry() {
  const r = rng(9);
  const g = new THREE.PlaneGeometry(0.075, 0.095, 1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXY(i, p.getX(i) * (0.55 + r() * 0.9), p.getY(i) * (0.55 + r() * 0.9));
  g.computeVertexNormals();
  return g;
}

/**
 * Glowing paper scraps swirling around a character's feet. More bits are kicked up
 * the faster it walks. Drawn with one InstancedMesh; lives in scene space.
 */
export class PaperBits {
  constructor(count = 60) {
    this.count = count;
    this.mesh = new THREE.InstancedMesh(
      bitGeometry(),
      // colour > 1 so the bloom pass picks it up ("微微发光")
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.2, 0.86), side: THREE.DoubleSide, toneMapped: false }),
      count,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    this.rnd = rng(77);
    this.p = [];
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this.p.push({ x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, life: 9, max: 1, s: 1 });
      c.setHSL(0.1 + this.rnd() * 0.05, 0.45 + this.rnd() * 0.25, 0.8 + this.rnd() * 0.15);
      this.mesh.setColorAt(i, c);
    }
    this.mesh.instanceColor.needsUpdate = true;

    this.cursor = 0;
    this.accum = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
  }

  spawn(o) {
    const q = this.p[this.cursor];
    const r = this.rnd;
    this.cursor = (this.cursor + 1) % this.count;
    const a = r() * TAU;
    const rr = 0.12 + r() * 0.55;
    q.x = o.x + Math.cos(a) * rr;
    q.z = o.z + Math.sin(a) * rr;
    q.y = 0.03 + r() * 0.12;
    const sp = 0.15 + r() * 0.5;
    q.vx = Math.cos(a) * sp;
    q.vz = Math.sin(a) * sp;
    q.vy = 0.45 + r() * 0.95;
    q.rx = r() * TAU;
    q.ry = r() * TAU;
    q.rz = r() * TAU;
    q.wx = (r() - 0.5) * 9;
    q.wy = (r() - 0.5) * 9;
    q.wz = (r() - 0.5) * 9;
    q.life = 0;
    q.max = 1.5 + r() * 1.7;
    q.s = 0.7 + r() * 0.75;
  }

  /** @param origin Vector3 world position of the character's feet @param speed m/s */
  update(dt, origin, speed = 0) {
    this.accum += dt * (4 + speed * 6);
    let guard = 0;
    while (this.accum >= 1 && guard++ < 12) {
      this.accum -= 1;
      this.spawn(origin);
    }

    const { _m, _q, _e, _s, _p } = this;
    for (let i = 0; i < this.count; i++) {
      const q = this.p[i];
      let sc = 0;
      if (q.life < q.max) {
        q.life += dt;
        // floaty paper: light gravity, heavy drag
        q.vy -= 0.9 * dt;
        const drag = Math.exp(-1.4 * dt);
        q.vx *= drag;
        q.vz *= drag;
        q.x += q.vx * dt + Math.sin(q.life * 5 + i) * 0.12 * dt;
        q.y += q.vy * dt;
        q.z += q.vz * dt + Math.cos(q.life * 4.3 + i * 1.7) * 0.12 * dt;
        if (q.y < 0.012) {
          q.y = 0.012;
          q.vy = 0;
          q.vx *= 0.8;
          q.vz *= 0.8;
          q.wx *= 0.86;
          q.wy *= 0.86;
          q.wz *= 0.86;
        }
        q.rx += q.wx * dt;
        q.ry += q.wy * dt;
        q.rz += q.wz * dt;
        sc = q.s * smoothstep(0, 0.12, q.life) * (1 - smoothstep(q.max - 0.6, q.max, q.life));
      }
      _p.set(q.x, q.y, q.z);
      _e.set(q.rx, q.ry, q.rz);
      _q.setFromEuler(_e);
      _s.setScalar(Math.max(sc, 0));
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
