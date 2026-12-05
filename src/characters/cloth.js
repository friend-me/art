import * as THREE from 'three';

const GRAVITY = -9.8;
const ITERATIONS = 5;
const _p = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/**
 * Verlet cloth for the cape. Particles live in world space; the top row is pinned to
 * `pins` (positions expressed in `anchor`'s local space) so the cape follows the body,
 * trails with movement and reacts to wind. A capsule keeps it off the torso.
 */
export class Cloth {
  constructor({
    cols = 9,
    rows = 11,
    topWidth = 0.3,
    bottomWidth = 1.05,
    length = 1.2,
    material,
    anchor,
    pins,
    capsule = { y0: -0.1, y1: 0.64, r: 0.1 },
  }) {
    this.cols = cols;
    this.rows = rows;
    const n = this.n = cols * rows;
    this.anchor = anchor;
    this.pins = pins;
    this.capsule = capsule;
    this.time = 0;

    this.pos = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    this.free = new Uint8Array(n).fill(1);

    anchor.updateWorldMatrix(true, false);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const v = r / (rows - 1);
        const u = c / (cols - 1);
        if (r === 0) {
          _p.copy(pins[c]);
          this.free[i] = 0;
        } else {
          const w = topWidth + (bottomWidth - topWidth) * v;
          _p.set((u - 0.5) * w, -0.06 - v * length, -0.06 * v);
        }
        anchor.localToWorld(_p);
        this.pos[i * 3] = _p.x;
        this.pos[i * 3 + 1] = _p.y;
        this.pos[i * 3 + 2] = _p.z;
      }
    }
    this.prev.set(this.pos);

    // structural + shear + bending links, rest lengths from the initial layout
    const cons = this.cons = [];
    const dist = (a, b) =>
      Math.hypot(this.pos[a * 3] - this.pos[b * 3], this.pos[a * 3 + 1] - this.pos[b * 3 + 1], this.pos[a * 3 + 2] - this.pos[b * 3 + 2]);
    const link = (a, b) => cons.push(a, b, dist(a, b));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (c < cols - 1) link(i, i + 1);
        if (r < rows - 1) link(i, i + cols);
        if (c < cols - 1 && r < rows - 1) {
          link(i, i + cols + 1);
          link(i + 1, i + cols);
        }
        if (c < cols - 2) link(i, i + 2);
        if (r < rows - 2) link(i, i + 2 * cols);
      }
    }

    const idx = [];
    const uv = new Float32Array(n * 2);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        uv[i * 2] = c / (cols - 1);
        uv[i * 2 + 1] = 1 - r / (rows - 1);
        if (r < rows - 1 && c < cols - 1) idx.push(i, i + 1, i + cols, i + 1, i + cols + 1, i + cols);
      }
    }
    const g = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.attr);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);

    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.syncGeometry();
  }

  /** @param dt seconds @param wind world-space acceleration (m/s^2) */
  step(dt, wind) {
    this.time += dt;
    const steps = Math.min(4, Math.max(1, Math.ceil(dt / (1 / 60))));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) this.substep(h, wind);
    this.syncGeometry();
  }

  substep(h, wind) {
    const { pos, prev, free, n, cols, anchor, pins, capsule } = this;
    const h2 = h * h;

    // pinned row follows the shoulders, keeping the momentum of the anchor
    anchor.updateWorldMatrix(true, false);
    for (let c = 0; c < cols; c++) {
      const j = c * 3;
      _p.copy(pins[c]);
      anchor.localToWorld(_p);
      prev[j] += _p.x - pos[j];
      prev[j + 1] += _p.y - pos[j + 1];
      prev[j + 2] += _p.z - pos[j + 2];
      pos[j] = _p.x;
      pos[j + 1] = _p.y;
      pos[j + 2] = _p.z;
    }

    const t = this.time;
    for (let i = 0; i < n; i++) {
      if (!free[i]) continue;
      const j = i * 3;
      const x = pos[j];
      const y = pos[j + 1];
      const z = pos[j + 2];
      const vx = (x - prev[j]) * 0.975;
      const vy = (y - prev[j + 1]) * 0.975;
      const vz = (z - prev[j + 2]) * 0.975;
      prev[j] = x;
      prev[j + 1] = y;
      prev[j + 2] = z;
      const fx = Math.sin(t * 7.3 + i * 1.93) * 0.9;
      const fz = Math.cos(t * 6.1 + i * 1.37) * 0.9;
      pos[j] = x + vx + (wind.x + fx) * h2;
      pos[j + 1] = y + vy + (wind.y + GRAVITY) * h2;
      pos[j + 2] = z + vz + (wind.z + fz) * h2;
    }

    // keep the cloth outside a capsule around the torso, and above the ground
    _a.set(0, capsule.y0, 0);
    anchor.localToWorld(_a);
    _b.set(0, capsule.y1, 0);
    anchor.localToWorld(_b);
    const abx = _b.x - _a.x;
    const aby = _b.y - _a.y;
    const abz = _b.z - _a.z;
    const ab2 = abx * abx + aby * aby + abz * abz || 1e-6;
    const R = capsule.r;
    for (let i = 0; i < n; i++) {
      if (!free[i]) continue;
      const j = i * 3;
      const px = pos[j] - _a.x;
      const py = pos[j + 1] - _a.y;
      const pz = pos[j + 2] - _a.z;
      let tt = (px * abx + py * aby + pz * abz) / ab2;
      tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
      const cx = px - abx * tt;
      const cy = py - aby * tt;
      const cz = pz - abz * tt;
      const d2 = cx * cx + cy * cy + cz * cz;
      if (d2 < R * R && d2 > 1e-10) {
        const k = R / Math.sqrt(d2);
        pos[j] = _a.x + abx * tt + cx * k;
        pos[j + 1] = _a.y + aby * tt + cy * k;
        pos[j + 2] = _a.z + abz * tt + cz * k;
      }
      if (pos[j + 1] < 0.02) {
        pos[j + 1] = 0.02;
        prev[j] = pos[j]; // friction: stop sliding along the ground
        prev[j + 2] = pos[j + 2];
      }
    }

    // distance constraints
    const cons = this.cons;
    for (let k = 0; k < ITERATIONS; k++) {
      for (let ci = 0; ci < cons.length; ci += 3) {
        const ia = cons[ci];
        const ib = cons[ci + 1];
        const a = ia * 3;
        const b = ib * 3;
        const dx = pos[b] - pos[a];
        const dy = pos[b + 1] - pos[a + 1];
        const dz = pos[b + 2] - pos[a + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const wa = free[ia];
        const wb = free[ib];
        const sum = wa + wb;
        if (!sum) continue;
        const s = (d - cons[ci + 2]) / d / sum;
        pos[a] += dx * s * wa;
        pos[a + 1] += dy * s * wa;
        pos[a + 2] += dz * s * wa;
        pos[b] -= dx * s * wb;
        pos[b + 1] -= dy * s * wb;
        pos[b + 2] -= dz * s * wb;
      }
    }
  }

  syncGeometry() {
    this.attr.array.set(this.pos);
    this.attr.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}
