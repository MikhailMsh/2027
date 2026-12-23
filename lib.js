// Shared foundation: uniforms, noise, materials with the "wave of colour" shader, geometry kit.
import * as THREE from './vendor/three.js?v=f28595a0';
export { THREE };

// ---------- shared uniforms ----------
// uWaves[i] = (x, z, radius, 0): inside the radius the world is alive and colourful, outside it is frozen.
export const U = {
  uTime: { value: 0 },
  uWaves: { value: Array.from({ length: 7 }, () => new THREE.Vector4(0, 0, -20, 0)) },
};

// ---------- maths ----------
export const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), u), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v);
}
export function fbm(x, y, o = 4) { let a = 0.5, s = 0; for (let i = 0; i < o; i++) { s += a * noise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; } return s; }

// ---------- materials ----------
// mat({rough, metal, glow, twinkle, life, rim, sparkle, color, clear, opacity})
//   vertex colours are always on; glow = emissive strength of the vertex colour;
//   life:false = never frozen (hero and other characters who keep their colours).
const cache = new Map();
export function mat(o = {}) {
  o = { rough: 0.75, metal: 0, glow: 0, twinkle: 0, life: true, rim: 0.35, sparkle: 0, color: '#ffffff', clear: 0, flat: false, side: THREE.FrontSide, ...o };
  const key = JSON.stringify(o);
  if (cache.has(key)) return cache.get(key);
  const m = o.clear
    ? new THREE.MeshPhysicalMaterial({ clearcoat: o.clear, clearcoatRoughness: 0.12 })
    : new THREE.MeshStandardMaterial();
  m.color.set(o.color); m.roughness = o.rough; m.metalness = o.metal; m.vertexColors = true; m.flatShading = o.flat; m.side = o.side;
  if (o.opacity) { m.transparent = true; m.opacity = o.opacity; m.depthWrite = false; }
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 wq = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wq = instanceMatrix * wq;
        #endif
        vWP = (modelMatrix * wq).xyz; }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP; uniform float uTime; uniform vec4 uWaves[7]; float gLife, gEdge;
        float h31(vec3 p){ p = fract(p * vec3(.1031,.1030,.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
        void lifeAt(vec3 p){ gLife = 0.; gEdge = 0.;
          float w = sin(p.x*.9 + p.y*1.3) * .5 + sin(p.z*1.1 - p.y) * .5;
          for (int i = 0; i < 7; i++) { float d = length(p.xz - uWaves[i].xy) + w * .8; float r = uWaves[i].z;
            gLife = max(gLife, smoothstep(r, r - 5., d)); gEdge = max(gEdge, exp(-pow((d - r + 1.) * .7, 2.)) * uWaves[i].w); } }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${o.life ? `lifeAt(vWP);
          diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.)); float lum = dot(diffuseColor.rgb, vec3(.3,.55,.15));
          vec3 frozen = mix(vec3(.16,.24,.46), vec3(.74,.85,1.), pow(lum, .6));
          diffuseColor.rgb = mix(mix(frozen, diffuseColor.rgb, .32), diffuseColor.rgb, gLife);` : 'gLife = 1.; gEdge = 0.;'}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 V = normalize(vViewPosition);
          float fr = pow(1. - clamp(dot(normalize(normal), V), 0., 1.), 3.);
          totalEmissiveRadiance += fr * ${o.rim.toFixed(3)} * mix(vec3(.35,.5,1.), diffuseColor.rgb * .8 + vec3(.2,.22,.4), .55);
          ${o.glow ? `float tw = 1.; ${o.twinkle ? `vec3 cell = floor(vWP * 1.7); float ph = h31(cell) * 6.283; tw = .55 + .45 * sin(uTime * ${o.twinkle.toFixed(2)} + ph);` : ''}
          totalEmissiveRadiance += vColor.rgb * ${o.glow.toFixed(3)} * tw * mix(.05, 1., gLife);` : ''}
          ${o.sparkle ? `vec3 c = floor(vWP * 9.); float h = h31(c); float s = pow(max(0., sin(h * 60. + dot(V, vec3(31., 47., 23.)) + uTime * .6)), 24.);
          totalEmissiveRadiance += step(.965, h) * s * ${o.sparkle.toFixed(2)} * vec3(.8,.92,1.2);` : ''}
          totalEmissiveRadiance += gEdge * vec3(.75, .5, .18); }`);
  };
  m.customProgramCacheKey = () => key;
  cache.set(key, m);
  return m;
}
export const MATS = {
  matte: {}, soft: { rough: 0.95, rim: 0.6 }, gloss: { rough: 0.22, clear: 1, rim: 0.3 },
  metal: { rough: 0.24, metal: 0.95, rim: 0.2 }, snow: { rough: 0.85, sparkle: 2.2, rim: 0.4 },
  glow: { rough: 0.5, glow: 2.2, rim: 0 }, twinkle: { rough: 0.4, glow: 3.2, twinkle: 2.4, rim: 0 },
  ice: { rough: 0.08, clear: 1, rim: 1.5, glow: 0.18, sparkle: 1.2 },
};

// ---------- geometry kit ----------
// const k = new Kit(); k.add(G.sph(1), '#f00', {p:[x,y,z], r:[rx,ry,rz], s:1|[x,y,z]}, 'gloss'); group.add(k.build());
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _c = new THREE.Color();
export function xf({ p = [0, 0, 0], r = [0, 0, 0], s = 1 } = {}) {
  const sc = Array.isArray(s) ? s : [s, s, s];
  return new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...sc));
}
export class Kit {
  constructor(extra = {}) { this.b = {}; this.extra = extra; this.base = new THREE.Matrix4(); }
  at(o) { this.base = o ? (o.isMatrix4 ? o : xf(o)) : new THREE.Matrix4(); return this; }
  // color: a CSS colour, or a function (x,y,z,nx,ny,nz)=>THREE.Color in LOCAL geometry space
  add(geo, color = '#fff', t = {}, key = 'matte') {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal') g.deleteAttribute(n);
    const P = g.attributes.position, N = g.attributes.normal, a = new Float32Array(P.count * 3);
    if (typeof color === 'function') for (let i = 0; i < P.count; i++) color(P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i)).toArray(a, i * 3);
    else { _c.set(color); for (let i = 0; i < P.count; i++) _c.toArray(a, i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    _m.multiplyMatrices(this.base, t.isMatrix4 ? t : xf(t));
    g.applyMatrix4(_m);
    if (_m.determinant() < 0) for (const n of ['position', 'normal', 'color']) { const A = g.attributes[n].array; for (let i = 0; i < A.length; i += 9) for (let j = 0; j < 3; j++) { const x = A[i + 3 + j]; A[i + 3 + j] = A[i + 6 + j]; A[i + 6 + j] = x; } }
    (this.b[key] ||= []).push(g);
    return this;
  }
  geometry() { return THREE.mergeGeometries(Object.values(this.b).flat()); }
  build({ cast = true, receive = true } = {}) {
    const grp = new THREE.Group();
    for (const [k, list] of Object.entries(this.b)) {
      const mesh = new THREE.Mesh(THREE.mergeGeometries(list), mat({ ...MATS[k], ...this.extra }));
      mesh.castShadow = cast && k !== 'glow' && k !== 'twinkle'; mesh.receiveShadow = receive; mesh.name = k;
      grp.add(mesh);
    }
    return grp;
  }
}
export const G = {
  box: (w, h, d, r = 0.06) => Math.min(w, h, d) < 0.075 ? new THREE.BoxGeometry(w, h, d) : new THREE.RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.01, h / 2.01, d / 2.01)),
  sph: (r = 1, a = 20, b = 14) => new THREE.SphereGeometry(r, a, b),
  dome: (r = 1, a = 20, b = 8) => new THREE.SphereGeometry(r, a, b, 0, TAU, 0, Math.PI / 2),
  cyl: (rt, rb, h, n = 18, open = false) => new THREE.CylinderGeometry(rt, rb, h, n, 1, open),
  cone: (r, h, n = 18) => new THREE.ConeGeometry(r, h, n),
  tor: (r, t, n = 28, m = 10, arc = TAU) => new THREE.TorusGeometry(r, t, m, n, arc),
  cap: (r, l, n = 14) => new THREE.CapsuleGeometry(r, l, 6, n),
  lathe: (pts, n = 24) => new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(...p)), n),
  tube: (pts, r = 0.05, n = 32, m = 8, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => (p.isVector3 ? p : new THREE.Vector3(...p))), closed), n, r, m, closed),
  star: (R = 1, r = 0.5, d = 0.3, n = 5) => { const s = new THREE.Shape(); for (let i = 0; i <= n * 2; i++) { const a = (i / (n * 2)) * TAU + Math.PI / 2, q = i % 2 ? r : R; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); } const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: 0.12 * R, bevelThickness: 0.14 * R, bevelSegments: 3 }); g.translate(0, 0, -d / 2); return g; },
};

// ---------- image based light ----------
export function makeEnv(renderer) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide,
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'varying vec3 d; void main(){ vec3 c = mix(vec3(.10,.07,.25), vec3(.10,.22,.55), smoothstep(-.2,.9,d.y)); c += vec3(.5,.22,.35) * exp(-pow(d.y*4.,2.)) * .6; c = mix(c, vec3(.35,.42,.62), smoothstep(-.05,-.6,d.y)); gl_FragColor = vec4(c,1.); }' })));
  const L = (x, y, z, w, h, c, i) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  L(-20, 26, 14, 14, 14, '#dfeaff', 9); L(28, 6, 10, 7, 16, '#ffb060', 7); L(-26, 4, -18, 6, 18, '#6fd0ff', 6); L(6, 10, -30, 20, 5, '#d58bff', 4); L(4, 34, -6, 10, 6, '#fff', 5);
  const p = new THREE.PMREMGenerator(renderer), rt = p.fromScene(s, 0.02); p.dispose();
  return rt.texture;
}
