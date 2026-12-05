import * as THREE from 'three';

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

/* ---------- math ---------- */
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
export const easeInCubic = (t) => t * t * t;
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
/** 0 -> 1 -> 0 over t in [0, 1] */
export const pulse = (t) => Math.sin(clamp(t, 0, 1) * Math.PI);

/** Small seeded PRNG (mulberry32) so procedural layouts stay stable. */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- toon shading ---------- */
let _grad = null;
export function toonGradient() {
  if (!_grad) {
    const data = new Uint8Array([136, 146, 214, 255]);
    _grad = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
    _grad.minFilter = THREE.NearestFilter;
    _grad.magFilter = THREE.NearestFilter;
    _grad.generateMipmaps = false;
    _grad.needsUpdate = true;
  }
  return _grad;
}

export function toonMat(color, opts = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...opts });
}

/* ---------- inverted-hull outlines (the "line art" look) ---------- */
const _olMats = new Map();
export function outlineMat(color) {
  let m = _olMats.get(color);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, toneMapped: false });
    _olMats.set(color, m);
  }
  return m;
}

/**
 * Adds a back-face copy of `mesh` behind it, expanded by `width` metres on every side.
 * The copy is parented to `mesh`, so it follows every transform for free.
 */
export function outline(mesh, color = 0x0b0b14, width = 0.011) {
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const c = new THREE.Vector3();
  const s = new THREE.Vector3();
  geo.boundingBox.getCenter(c);
  geo.boundingBox.getSize(s);
  const k = (v) => (v > 1e-6 ? (v + 2 * width) / v : 1);
  const sx = k(s.x);
  const sy = k(s.y);
  const sz = k(s.z);
  const o = new THREE.Mesh(geo, outlineMat(color));
  o.scale.set(sx, sy, sz);
  o.position.set(c.x * (1 - sx), c.y * (1 - sy), c.z * (1 - sz));
  o.userData.outline = true;
  mesh.add(o);
  return o;
}

/* ---------- canvas textures ---------- */
export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

const _tex = {};
export function dotTexture() {
  if (!_tex.dot) {
    _tex.dot = canvasTexture(64, 64, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }
  return _tex.dot;
}

export function starTexture() {
  if (!_tex.star) {
    _tex.star = canvasTexture(128, 128, (ctx, w, h) => {
      const c = w / 2;
      const g = ctx.createRadialGradient(c, c, 0, c, c, c);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      for (const [len, thick] of [[60, 5], [60, 5]]) {
        ctx.beginPath();
        ctx.moveTo(c, c - len);
        ctx.lineTo(c + thick, c);
        ctx.lineTo(c, c + len);
        ctx.lineTo(c - thick, c);
        ctx.closePath();
        ctx.fill();
        ctx.translate(c, c);
        ctx.rotate(Math.PI / 2);
        ctx.translate(-c, -c);
      }
    });
  }
  return _tex.star;
}

export function streakTexture() {
  if (!_tex.streak) {
    _tex.streak = canvasTexture(256, 64, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        const fy = Math.sin((y / (h - 1)) * Math.PI);
        for (let x = 0; x < w; x++) {
          const fx = Math.pow(Math.sin((x / (w - 1)) * Math.PI), 1.6);
          const a = Math.round(255 * fy * fy * fx);
          const i = (y * w + x) * 4;
          img.data[i] = 255;
          img.data[i + 1] = 255;
          img.data[i + 2] = 255;
          img.data[i + 3] = a;
        }
      }
      ctx.putImageData(img, 0, 0);
    });
  }
  return _tex.streak;
}

export function glowTexture() {
  if (!_tex.glow) {
    _tex.glow = canvasTexture(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#c9c9c9');
      g.addColorStop(1, '#6a6a6a');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }
  return _tex.glow;
}

/** A soft pill-shaped name tag that always faces the camera. */
export function labelSprite(text, { accent = '#ffc53d', width = 2.4 } = {}) {
  const tex = canvasTexture(384, 96, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRect(ctx, 48, 14, w - 96, h - 28, (h - 28) / 2);
    ctx.fillStyle = 'rgba(12,16,36,0.66)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.font = '700 36px "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(width, width / 4, 1); // texture is 384x96
  return s;
}

/** Gradient sky dome. Move it with the camera so its edge is never reachable. */
export function makeSky({
  top = '#2f6fe0',
  horizon = '#cfe6ff',
  bottom,
  sunDir,
  sunColor = '#fff4d6',
  sunPower = 1,
  radius = 300,
} = {}) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(top) },
      horizon: { value: new THREE.Color(horizon) },
      bottom: { value: new THREE.Color(bottom ?? horizon) },
      sunDir: { value: sunDir ? sunDir.clone().normalize() : new THREE.Vector3(0.4, 0.55, 0.3) },
      sunColor: { value: new THREE.Color(sunColor) },
      sunPower: { value: sunPower },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top;
      uniform vec3 horizon;
      uniform vec3 bottom;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float sunPower;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -1.0, 1.0);
        vec3 col = mix(horizon, top, pow(smoothstep(0.0, 1.0, h), 0.5));
        col = mix(bottom, col, smoothstep(-0.3, 0.0, h));
        float s = max(dot(d, sunDir), 0.0);
        col += sunColor * sunPower * (pow(s, 900.0) * 2.0 + pow(s, 10.0) * 0.16);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return mesh;
}
