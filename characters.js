// «Снежный шар» – all characters. Procedural models, skinned rigs (one draw call per material), procedural animation.
// Conventions: metres, feet at y=0, faces +Z, character's own left hand is at +X.
import { THREE, U, TAU, clamp, lerp, smooth, damp, rng, noise, mat, MATS, Kit, G } from './lib.js?v=8b07d24a';

// ───────────────────────── small helpers ─────────────────────────
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const M4 = () => new THREE.Matrix4();
const HI = new THREE.Color(3.2, 3.2, 3.4), hi = () => HI;      // over-bright white for eye highlights
const sin = Math.sin, cos = Math.cos, abs = Math.abs, PI = Math.PI;
const FUR = '#fff5ec', FUR2 = '#dfe6f7', GOLD = '#ffc23d', DARK = '#120c14';
const _c1 = new THREE.Color();
const shade = (hex, l) => { const c = new THREE.Color(hex), h = {}; c.getHSL(h); return c.setHSL(h.h, clamp(h.s), clamp(h.l + l)); };
const gradY = (a, b, y0, y1) => { const A = new THREE.Color(a), B = new THREE.Color(b); return (x, y) => _c1.copy(A).lerp(B, smooth(y0, y1, y)); };

// Matrix whose +Z looks along n (y kept as upright as possible)
function orient(p, n, s = 1, roll = 0) {
  const Z = V(...n).normalize(), up = abs(Z.y) > 0.98 ? V(0, 0, -Math.sign(Z.y)) : V(0, 1, 0);
  const X = up.cross(Z).normalize(), Y = Z.clone().cross(X), sc = Array.isArray(s) ? s : [s, s, s];
  return M4().makeBasis(X, Y, Z).setPosition(p[0], p[1], p[2]).multiply(M4().makeRotationZ(roll)).scale(V(...sc));
}
// run fn with the kit's base temporarily moved into frame M
function within(k, M, fn) { const b = k.base; k.base = b.clone().multiply(M); fn(k); k.base = b; }

// closed surface from a list of closed rings (arrays of Vector3); orientation is fixed automatically
function gridGeo(rings, cap = true) {
  const n = rings.length, m = rings[0].length, P = [], I = [];
  for (const r of rings) for (const p of r) P.push(p.x, p.y, p.z);
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < m; j++) { const a = i * m + j, b = i * m + ((j + 1) % m); I.push(a, b, a + m, b, b + m, a + m); }
  if (cap) for (const e of [0, n - 1]) {
    const c = V(); rings[e].forEach((p) => c.add(p)); c.multiplyScalar(1 / m); const q = P.length / 3; P.push(c.x, c.y, c.z);
    for (let j = 0; j < m; j++) { const a = e * m + j, b = e * m + ((j + 1) % m); e ? I.push(a, b, q) : I.push(b, a, q); }
  }
  let vol = 0; const A = V(), B = V(), C = V();
  for (let i = 0; i < I.length; i += 3) { A.fromArray(P, I[i] * 3); B.fromArray(P, I[i + 1] * 3); C.fromArray(P, I[i + 2] * 3); vol += A.dot(B.cross(C)); }
  if (vol < 0) for (let i = 0; i < I.length; i += 3) [I[i], I[i + 1]] = [I[i + 1], I[i]];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g;
}
// tube with varying radius along a smooth path. rad: (t, angle) => radius
function sweep(pts, rad, m = 8, n = 12) {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => V(...p)), false, 'centripetal'), F = c.computeFrenetFrames(n), R = [];
  for (let i = 0; i <= n; i++) { const t = i / n, o = c.getPointAt(t), ring = [];
    for (let j = 0; j < m; j++) { const a = (j / m) * TAU, r = Math.max(0.0015, rad(t, a)); ring.push(o.clone().addScaledVector(F.normals[i], cos(a) * r).addScaledVector(F.binormals[i], sin(a) * r)); }
    R.push(ring); }
  return gridGeo(R);
}
// tapered lock of hair / beard
const lock = (pts, r, m = 6, n = 7, tip = 0.12) => sweep(pts, (t) => r * (t < 0.35 ? 0.62 + 0.38 * sin((t / 0.35) * PI / 2) : lerp(1, tip, Math.pow((t - 0.35) / 0.65, 1.5))), m, n);

// body of revolution with helpers to place things on its surface. profile: [[r,y],…] bottom → top
function rev(pts, { n = 36, m = 18, mod = null, sz = 1, sm = true } = {}) {
  let S = pts;
  if (sm) S = new THREE.CatmullRomCurve3(pts.map(([r, y]) => V(r, y)), false, 'centripetal').getPoints(m).map((p) => [Math.max(0.001, p.x), p.y]);
  const md = mod || (() => 1);
  const r = (y) => { for (let i = 1; i < S.length; i++) { const [r0, y0] = S[i - 1], [r1, y1] = S[i]; if (y >= y0 && y <= y1 && y1 > y0) return lerp(r0, r1, (y - y0) / (y1 - y0)); } return y < S[0][1] ? S[0][0] : S[S.length - 1][0]; };
  const pt = (a, y, off = 0) => { const q = r(y) * md(a, y) + off; return V(sin(a) * q, y, cos(a) * q * sz); };
  const at = (a, y, off = 0, s = 1, roll = 0) => { const e = 0.012, du = pt(a + e, y).sub(pt(a - e, y)), dv = pt(a, y + e).sub(pt(a, y - e)), N = du.cross(dv).normalize(); return orient(pt(a, y, 0).addScaledVector(N, off).toArray(), N.toArray(), s, roll); };
  const ring = (R, y) => Array.from({ length: n }, (_, j) => { const a = (j / n) * TAU, q = R * md(a, y); return V(sin(a) * q, y, cos(a) * q * sz); });
  const geo = gridGeo(S.map(([R, y]) => ring(R, y)));
  // raised band hugging the surface between y0 and y1
  const band = (y0, y1, off = 0.02) => gridGeo([[y0, -0.01], [y0, off * 0.7], [lerp(y0, y1, 0.12), off], [lerp(y0, y1, 0.5), off * 1.08], [lerp(y0, y1, 0.88), off], [y1, off * 0.7], [y1, -0.01]].map(([y, o]) => ring(r(y) + o, y)), false);
  return { geo, r, at, pt, band };
}
// per-triangle flat colour (crisp stripes): fn(cx,cy,cz) => css colour
function paint(k, geo, fn, t = {}, key = 'soft') {
  const g = geo.index ? geo.toNonIndexed() : geo, P = g.attributes.position, C = new Map(), L = []; let i = 0;
  for (let q = 0; q < P.count; q += 3) { const h = fn((P.getX(q) + P.getX(q + 1) + P.getX(q + 2)) / 3, (P.getY(q) + P.getY(q + 1) + P.getY(q + 2)) / 3, (P.getZ(q) + P.getZ(q + 1) + P.getZ(q + 2)) / 3); if (!C.has(h)) C.set(h, new THREE.Color(h)); L.push(C.get(h)); }
  k.add(g, () => L[Math.floor(i++ / 3)], t, key);
}
const LUMP = [G.sph(1, 7, 5), G.sph(1, 6, 4)];
// fur trim: closed or open ring made of overlapping lumpy balls round a soft core
function fur(k, { p = [0, 0, 0], rx = 0.3, rz = rx, r = 0.06, n = 18, rows = 2, a0 = 0, a1 = TAU, col = FUR, col2 = FUR2, seed = 1, lod = 0, y = null, flat = 1, core = true, t = null } = {}) {
  const R = rng(seed * 97 + 5), full = a1 - a0 > TAU - 0.01, A = new THREE.Color(col), B = new THREE.Color(col2), c = new THREE.Color();
  within(k, t || M4(), () => {
    const Y = y || (() => 0);
    if (core) { const N = Math.round(n * 0.9) + 1, pts = Array.from({ length: N }, (_, i) => { const a = lerp(a0, a1, i / (full ? N : N - 1)); return [p[0] + sin(a) * rx, p[1] + Y(a), p[2] + cos(a) * rz]; }); k.add(G.tube(pts, r * 0.86, N, 6, full), col2, {}, 'soft'); }
    for (let w = 0; w < rows; w++) for (let i = 0; i < n; i++) {
      const a = lerp(a0, a1, (i + (w % 2) * 0.5 + (R() - 0.5) * 0.35) / (full ? n : n - 1)), tilt = rows === 1 ? 0.2 : lerp(-0.75, 0.85, w / (rows - 1)) + (R() - 0.5) * 0.4, o = r * 0.42, s = r * (0.68 + R() * 0.32);
      k.add(LUMP[lod], c.copy(A).lerp(B, R() * 0.55).getStyle(), { p: [p[0] + sin(a) * (rx + cos(tilt) * o), p[1] + Y(a) + sin(tilt) * o * 1.35 * flat, p[2] + cos(a) * (rz + cos(tilt) * o)], r: [R() * 3, R() * 3, R() * 3], s: [s, s * (0.85 + R() * 0.3), s] }, 'soft');
    }
  });
}
// fluffy patch: lumps scattered over an ellipsoid
function fluff(k, { p = [0, 0, 0], r = [1, 1, 1], n = 20, s = 0.1, col = FUR, col2 = FUR2, seed = 3, lod = 1, cond = null, key = 'soft' }) {
  const R = rng(seed * 31 + 7), A = new THREE.Color(col), B = new THREE.Color(col2), c = new THREE.Color();
  for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, q = Math.sqrt(1 - y * y), a = i * 2.39996 + R() * 0.3, d = [cos(a) * q, y, sin(a) * q]; if (cond && !cond(...d)) continue;
    const z = s * (0.75 + R() * 0.5); k.add(LUMP[lod], c.copy(A).lerp(B, R() * 0.6).getStyle(), { p: [p[0] + d[0] * r[0], p[1] + d[1] * r[1], p[2] + d[2] * r[2]], r: [R() * 3, R() * 3, 0], s: [z, z * 0.9, z] }, key); }
}
// embroidered snowflake (radius 1) in frame M
const BAR = G.cyl(1, 1, 1, 5);
function flake(k, M, col = '#fff', key = 'soft', w = 0.075, full = true) {
  within(k, M, () => { for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, X = -sin(a), Y = cos(a);
    k.add(BAR, col, { p: [X * 0.5, Y * 0.5, 0], r: [0, 0, a], s: [w, 1, w] }, key);
    if (full) for (const s of [-1, 1]) k.add(BAR, col, { p: [X * 0.62 - sin(a + s * 0.9) * 0.17, Y * 0.62 + cos(a + s * 0.9) * 0.17, 0], r: [0, 0, a + s * 0.9], s: [w * 0.85, 0.36, w * 0.85] }, key); }
    k.add(LUMP[1], col, { s: [w * 2, w * 2, w * 1.6] }, key); });
}
function bow(k, M, col, s = 0.1, key = 'soft', tails = true) {
  const d = shade(col, -0.09).getStyle();
  within(k, M, () => { for (const q of [-1, 1]) {
    k.add(G.sph(1, 12, 8), col, { p: [q * s * 0.95, s * 0.12, 0], r: [0, 0, q * 0.25], s: [s * 0.85, s * 0.62, s * 0.4] }, key);
    k.add(G.sph(1, 8, 6), d, { p: [q * s * 1.15, s * 0.14, s * 0.24], r: [0, 0, q * 0.25], s: [s * 0.4, s * 0.3, s * 0.22] }, key);
    if (tails) k.add(sweep([[0, 0, 0], [q * s * 0.5, -s * 0.8, 0.05 * s], [q * s * 0.75, -s * 1.7, 0]], (t) => s * (0.16 + 0.16 * t), 6, 5), col, {}, key); }
    k.add(G.sph(1, 10, 7), d, { p: [0, 0, s * 0.12], s: [s * 0.36, s * 0.4, s * 0.38] }, key); });
}
function bell(k, p, s = 0.06, col = GOLD, key = 'metal') { k.add(G.sph(1, 10, 7), col, { p, s }, key); k.add(G.tor(1, 0.13, 12, 4), shade(col, -0.12).getStyle(), { p, r: [PI / 2, 0, 0], s: s * 1.02 }, key); k.add(G.sph(1, 6, 4), '#3a2410', { p: [p[0], p[1] - s * 0.8, p[2]], s: s * 0.36 }, key); }
function gift(k, p, r, [w, h, d], col, rib, key = 'gloss') {
  within(k, orient(p, [0, 0, 1]).multiply(M4().makeRotationFromEuler(new THREE.Euler(...r))), () => {
    k.add(G.box(w, h, d, 0.03), col, {}, 'soft'); k.add(G.box(w * 1.03, h * 0.2, d * 1.03, 0.02), shade(col, 0.05).getStyle(), { p: [0, h * 0.42, 0] }, 'soft');
    k.add(G.box(w * 0.18, h * 1.07, d * 1.06, 0.01), rib, {}, key); k.add(G.box(w * 1.06, h * 1.07, d * 0.18, 0.01), rib, {}, key);
    bow(k, orient([0, h * 0.56, 0], [0, 0.8, 0.6]), rib, Math.min(w, d) * 0.24, key, false); });
}

// ───────────────────────── rig ─────────────────────────
// Every joint is a Bone; every joint's Kit is authored in that joint's local space. All parts sharing a material
// are merged into one SkinnedMesh. A "chain" kit is authored in the space of its first joint and bends smoothly.
class Rig {
  constructor(extra = { life: false }) { this.group = new THREE.Group(); this.B = []; this.inv = []; this.kits = []; this.extra = extra; }
  j(parent, p = [0, 0, 0], soft = false) { const b = new THREE.Bone(); b.position.set(...p); (parent || this.group).add(b); b.idx = this.B.length; this.B.push(b); this.inv.push(soft ? M4().makeTranslation(-p[0], -p[1], -p[2]).multiply(this.inv[parent.idx]) : M4()); return b; }
  kit(j, chain = null) { const k = new Kit(); this.kits.push([k, j, chain]); return k; }
  // chain: {axis:0|1|2, sgn, js:[joint…], s:[start of each joint…], h: half blend width}
  finish({ y = 1, r = 2, cast = true } = {}) {
    const parts = {};
    for (const [k, j, ch] of this.kits) for (const [key, list] of Object.entries(k.b)) for (const g of list) {
      if (!ch) g.applyMatrix4(this.inv[j.idx].clone().invert()); // rigid parts are authored in their own joint's space
      const n = g.attributes.position.count, I = new Uint16Array(n * 4), W = new Float32Array(n * 4), A = g.attributes.position.array;
      for (let v = 0; v < n; v++) {
        if (!ch) { I[v * 4] = j.idx; W[v * 4] = 1; continue; }
        const s = A[v * 3 + (ch.axis ?? 1)] * (ch.sgn ?? 1); let i = 0; while (i + 1 < ch.s.length && s >= ch.s[i + 1]) i++;
        let o = i, w = 0; const h = ch.h ?? 0.06;
        if (i + 1 < ch.s.length && ch.s[i + 1] - s < h) { o = i + 1; w = 0.5 * (1 - (ch.s[i + 1] - s) / h); } else if (i > 0 && s - ch.s[i] < h) { o = i - 1; w = 0.5 * (1 - (s - ch.s[i]) / h); }
        I[v * 4] = ch.js[i].idx; W[v * 4] = 1 - w; I[v * 4 + 1] = ch.js[o].idx; W[v * 4 + 1] = w;
      }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(I, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(W, 4)); (parts[key] ||= []).push(g);
    }
    const sk = new THREE.Skeleton(this.B, this.inv), id = M4(); this.meshes = [];
    for (const [key, list] of Object.entries(parts)) {
      const m = new THREE.SkinnedMesh(THREE.mergeGeometries(list), mat({ ...MATS[key], ...this.extra, skin: 1 }));
      m.bind(sk, id); m.name = key; m.castShadow = cast && key !== 'glow' && key !== 'twinkle'; m.receiveShadow = true;
      m.boundingSphere = new THREE.Sphere(V(0, y, 0), r); m.geometry.boundingSphere = m.boundingSphere.clone(); this.group.add(m); this.meshes.push(m);
    }
    this.kits = null; return this.group;
  }
}
class Spring { constructor(k = 120, c = 10) { this.k = k; this.c = c; this.x = 0; this.v = 0; }
  step(target, dt) { const n = Math.max(1, Math.ceil(dt / 0.012)), h = dt / n; for (let i = 0; i < n; i++) { this.v += (this.k * (target - this.x) - this.c * this.v) * h; this.x += this.v * h; } return this.x; } }
// joint that lags behind: rotates by springs driven with (ix, iz)
class Lag { constructor(j, { k = 90, c = 7, gx = 1, gz = 1, max = 0.9 } = {}) { this.j = j; this.r = j.rotation.toArray().slice(0, 3); this.X = new Spring(k, c); this.Z = new Spring(k, c); this.gx = gx; this.gz = gz; this.max = max; }
  step(dt, ix, iz) { const m = this.max; this.j.rotation.x = this.r[0] + clamp(this.X.step(clamp(ix * this.gx, -m, m), dt), -m * 1.3, m * 1.3); this.j.rotation.z = this.r[2] + clamp(this.Z.step(clamp(iz * this.gz, -m, m), dt), -m * 1.3, m * 1.3); } }
// measures how the group moves through the world, in the group's own frame
class Tracker { constructor(g) { this.g = g; this.p = V(); this.v = V(); this.a = V(); this.yaw = 0; this.w = 0; this.first = true; }
  step(dt) { const g = this.g; g.updateWorldMatrix(true, false); const p = V().setFromMatrixPosition(g.matrixWorld), e = g.matrixWorld.elements, yaw = Math.atan2(e[8], e[10]);
    if (this.first || p.distanceTo(this.p) > 3 || dt < 1e-4) { this.first = false; this.p.copy(p); this.yaw = yaw; this.a.set(0, 0, 0); return this; }
    const v = p.clone().sub(this.p).divideScalar(dt); v.applyAxisAngle(V(0, 1, 0), -yaw); const a = v.clone().sub(this.v).divideScalar(dt); this.a.lerp(a.clampLength(0, 40), 1 - Math.exp(-14 * dt)); this.v.copy(v);
    let d = yaw - this.yaw; d = Math.atan2(sin(d), cos(d)); this.w = damp(this.w, d / dt, 12, dt); this.yaw = yaw; this.p.copy(p); return this; } }
// verlet ribbon / rope in world space driving a chain of bones that live directly under the group
class Tail {
  constructor(rig, n, seg, { drag = 3.2, grav = 9, hit = null, wind = 1, rest = [0, -1, 0], stiff = 0.03 } = {}) { Object.assign(this, { n, seg, drag, grav, hit, wind, stiff, g: rig.group }); this.rest = V(...rest).normalize(); this.J = []; this.s = [];
    let a = null; for (let i = 0; i < n; i++) { const b = rig.j(null, [0, 0, 0]); rig.inv[b.idx] = M4().makeTranslation(0, i * seg, 0); this.J.push(b); this.s.push(i * seg); }
    this.P = Array.from({ length: n + 1 }, () => V()); this.O = Array.from({ length: n + 1 }, () => V()); this.ready = false; }
  chain(h) { return { axis: 1, sgn: -1, js: this.J, s: this.s, h: h ?? this.seg * 0.5 }; }
  // anchor: local (group space) position
  step(dt, t, anchor) {
    const M = this.g.matrixWorld, Mi = M4().copy(M).invert(), sc = V().setFromMatrixScale(M).y, L = this.seg * sc, A = anchor.clone().applyMatrix4(M), P = this.P, O = this.O, N = this.n;
    const down = this.rest.clone().transformDirection(M);
    if (!this.ready || A.distanceTo(P[0]) > 2.5 * sc) { this.ready = true; for (let i = 0; i <= N; i++) { P[i].copy(A).addScaledVector(down, i * L); O[i].copy(P[i]); } }
    const S = clamp(Math.ceil(dt / 0.0168), 1, 4), h = Math.min(dt / S, 0.025), k = Math.exp(-this.drag * h), A0 = P[0].clone(), d = V(), l = V();
    for (let s = 1; s <= S; s++) {
      P[0].lerpVectors(A0, A, s / S); O[0].copy(P[0]);
      for (let i = 1; i <= N; i++) { d.copy(P[i]).sub(O[i]).multiplyScalar(k).clampLength(0, 0.5 * sc); O[i].copy(P[i]); P[i].add(d); P[i].y -= this.grav * sc * h * h; const w = this.wind * sc * h * h * 3; P[i].x += w * sin(t * 2.1 + i * 0.7); P[i].z += w * cos(t * 1.7 + i * 0.9); l.copy(P[i - 1]).addScaledVector(down, L); P[i].lerp(l, this.stiff); }
      for (let q = 0; q < 3; q++) for (let i = 1; i <= N; i++) {
        if (this.hit) { l.copy(P[i]).applyMatrix4(Mi); this.hit(l, i); P[i].copy(l.applyMatrix4(M)); }
        d.copy(P[i]).sub(P[i - 1]); const len = d.length() || 1; P[i].copy(P[i - 1]).addScaledVector(d, L / len); }
    }
    const X = V(1, 0, 0), Y = V(), Z = V(), m = M4(), a = V(), b = V();
    for (let i = 0; i < N; i++) { a.copy(P[i]).applyMatrix4(Mi); b.copy(P[i + 1]).applyMatrix4(Mi); Y.copy(a).sub(b).normalize(); X.addScaledVector(Y, -X.dot(Y)).normalize(); Z.crossVectors(X, Y); m.makeBasis(X, Y, Z); this.J[i].position.copy(a); this.J[i].quaternion.setFromRotationMatrix(m); }
  }
}
const cylHit = (R, zc = 0, floor = 0.03) => (l) => { const q = R(l.y), z = l.z - zc, d = Math.hypot(l.x, z) || 1; if (d < q) { l.x *= q / d; l.z = zc + z * (q / d); } if (l.y < floor) l.y = floor; };

// two bone arm IK: puts the hand (L1+L2 from the shoulder along -Y) on `target` given in the arm's parent space
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
function reach(sh, el, L1, L2, target, twist = 0, w = 1) {
  const d = target.clone().sub(sh.position), D = clamp(d.length(), abs(L1 - L2) + 0.02, (L1 + L2) * 0.999), b = Math.acos(clamp((D * D - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1));
  const h = V(0, -L1 - L2 * cos(b), L2 * sin(b)).normalize(); _q1.setFromUnitVectors(h, d.clone().normalize()); _q2.setFromAxisAngle(d.normalize(), twist); _q1.premultiply(_q2);
  sh.quaternion.slerp(_q1, w); el.rotation.set(lerp(el.rotation.x, -b, w), 0, 0);
}

// ───────────────────────── faces ─────────────────────────
// o: {c,r (head ellipsoid), ex,ey,ew,eh, iris, my (mouth y), mw, skin, blush, brow:{col,r,w,y}, lash, smile}
function face(rig, head, kh, o) {
  const [cx, cy, cz] = o.c, [rx, ry, rz] = o.r;
  const S = (x, y) => { const q = 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2; return cz + rz * Math.sqrt(Math.max(0.02, q)); };
  const N = (x, y) => { const z = S(x, y); return V((x - cx) / rx ** 2, (y - cy) / ry ** 2, (z - cz) / rz ** 2).normalize(); };
  const eyes = rig.j(head, [0, o.ey, 0]), arcs = rig.j(head, [0, o.ey, 0]), ke = rig.kit(eyes), ka = rig.kit(arcs);
  const iris = new THREE.Color(o.iris || '#5a2c12'), blk = new THREE.Color('#050308');
  for (const s of [-1, 1]) {
    const x = s * o.ex, z = S(x, o.ey), n = N(x, o.ey), f = [n.x * 0.75, n.y * 0.6, n.z + 0.25], w = o.ew, h = o.eh, d = w * 0.62;
    within(ke, orient([x, 0, z - d * 0.3], f, 1, -s * 0.06), (k) => {
      if (o.white) k.add(G.sph(1, 18, 12), '#fffaf6', { p: [0, 0, -d * 0.25], s: [w * 1.28, h * 1.2, d] }, 'gloss');
      k.add(G.sph(1, 20, 16), (X, Y, Z) => { const q = Math.hypot(X, Y); return _c1.copy(blk).lerp(iris, 0.95 * smooth(0.05, -0.75, Y) * smooth(1, 0.8, q) * smooth(0.25, 0.5, q)); }, { s: [w, h, d] }, 'gloss');
      const E = (X, Y) => d * Math.sqrt(Math.max(0, 1 - X * X - Y * Y));
      k.add(G.sph(1, 10, 8), hi, { p: [-0.3 * w, 0.4 * h, E(0.3, 0.4) * 0.93], s: [w * 0.34, w * 0.36, d * 0.2] }, 'gloss');
      k.add(G.sph(1, 8, 6), hi, { p: [0.36 * w, -0.34 * h, E(0.36, 0.34) * 0.95], s: [w * 0.16, w * 0.17, d * 0.14] }, 'gloss');
      if (o.lash) { const pts = [-1.02, -0.6, 0, 0.6, 1.02].map((u) => [u * w, h * (0.98 - 0.62 * u * u) + (u * s > 1 ? 0.12 * h : 0), d * (0.55 - 0.3 * u * u)]); k.add(sweep(pts, (t) => w * 0.13 * (0.35 + 0.65 * sin(t * PI)), 5, 8), '#1c0e14', {}, 'gloss');
        for (const q of [0, 1, 2]) k.add(G.cone(w * 0.075, w * 0.48, 5), '#1c0e14', { p: [s * w * (0.72 + q * 0.17), h * (0.78 - q * 0.22), d * 0.42], r: [0.25, 0, -s * (0.6 + q * 0.28)] }, 'gloss'); }
    });
    within(ka, orient([x, 0, z + 0.004], f, 1, 0), (k) => k.add(G.tube([[-w, -h * 0.28, -d * 0.15], [-w * 0.55, h * 0.18, 0.004], [0, h * 0.34, 0.008], [w * 0.55, h * 0.18, 0.004], [w, -h * 0.28, -d * 0.15]], w * 0.17, 10, 6), '#1c0e14', {}, 'gloss'));
  }
  let brows = null;
  if (o.brow) { brows = rig.j(head, [0, 0, 0]); const kb = rig.kit(brows), b = o.brow; for (const s of [-1, 1]) { const pts = [-1, -0.35, 0.35, 1].map((u) => { const x = s * o.ex + s * u * b.w, y = b.y + b.w * (0.32 * (1 - u * u) - 0.12 * u); return [x, y, S(x, y) + b.r * 0.35]; });
    if (b.bushy) { for (let i = 0; i < 6; i++) { const u = i / 5, a = V(...pts[0]).lerp(V(...pts[3]), u); a.y += b.w * 0.3 * sin(u * PI); a.z = S(a.x, a.y) + b.r * 0.4; kb.add(LUMP[1], i % 2 ? b.col : shade(b.col, -0.06).getStyle(), { p: a.toArray(), r: [0, 0, s * (0.5 - u)], s: [b.r * 1.25, b.r * (1.1 - u * 0.4), b.r] }, 'soft'); } }
    else kb.add(sweep(pts, (t) => b.r * (0.45 + 0.55 * sin(PI * (0.15 + 0.8 * t))), 6, 7), b.col, {}, 'soft'); } }
  let mouth = null;
  if (o.my !== undefined) {
    const w = o.mw, c = 0.42 / w, y0 = o.my, mz = S(0, y0); mouth = rig.j(head, [0, y0, 0]); const km = rig.kit(mouth);
    const g = G.sph(1, 18, 12), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const X = P.getX(i), Y = P.getY(i), x = X * w * 0.88, y = (Y > 0 ? Y * 0.1 : Y * 1.05) * w + c * x * x; P.setXYZ(i, x, y, S(x, y0 + y * 0.6) + P.getZ(i) * w * 0.1 + 0.002); } g.computeVertexNormals();
    km.add(g, (x, y) => _c1.set('#5e1020'), {}, 'gloss');
    km.add(G.sph(1, 10, 7), '#ff7d86', { p: [0, -w * 0.68, S(0, y0 - w * 0.6) + w * 0.06], s: [w * 0.48, w * 0.27, w * 0.09] }, 'gloss');
    if (o.teeth !== false) km.add(G.box(w * 0.7, w * 0.2, w * 0.09, 0.01), '#fffaf2', { p: [0, -w * 0.03, mz + w * 0.075] }, 'gloss');
    if (o.smile !== false) kh.add(G.tube([-1, -0.5, 0, 0.5, 1].map((u) => { const x = u * w, y = y0 + c * x * x; return [x, y, S(x, y) + 0.001]; }), w * 0.085, 12, 5), '#7a2430', {}, 'soft');
    if (o.smile !== false) for (const s of [-1, 1]) kh.add(LUMP[1], '#7a2430', { p: [s * w, y0 + c * w * w, S(w, y0)], s: w * 0.13 }, 'soft');
    mouth.scale.set(1, 0.001, 1); mouth.position.z = 0;
  }
  return { eyes, arcs, brows, mouth, S, N };
}
// skin coloured ellipsoid with painted blush
function headBall(k, o, extra) {
  const a = new THREE.Color(o.skin), b = new THREE.Color(o.blush || '#ff7a6b'), bx = o.bx ?? 0.62, by = o.by ?? -0.3;
  k.add(G.sph(1, 30, 22), (x, y, z) => { const d = Math.hypot(abs(x) - bx, (y - by) * 1.25); _c1.copy(a).lerp(b, z > 0 ? 0.75 * smooth(0.36, 0.05, d) : 0); return extra ? extra(_c1, x, y, z) : _c1; }, { p: o.c, s: o.r }, 'soft');
}
const blinkAt = (t, seed) => { const T = 3.1 + noise(seed, 5) * 1.6, u = (t + seed * 1.37) % T, d = (x) => (x > 0 && x < 0.17 ? 1 - sin((x / 0.17) * PI) : 1); return Math.min(d(u - 0.4), noise(Math.floor((t + seed * 1.37) / T), seed) > 0.6 ? d(u - 0.68) : 1); };
const lookAt = (t, seed) => { const T = 2.7, i = Math.floor(t / T), f = smooth(0, 0.16, t / T - i), h = (n, q) => (noise(n, seed * 7 + q) - 0.5) * 2; return [lerp(h(i - 1, 1), h(i, 1), f), lerp(h(i - 1, 2), h(i, 2), f)]; };
const chat = (t) => clamp(0.25 + 0.75 * abs(sin(t * 9.1) * sin(t * 5.3 + 1)) + 0.2 * sin(t * 17));
function setFace(F, t, seed, happy, open) {
  const b = blinkAt(t, seed) * (happy > 0.55 ? 0 : 1); F.eyes.scale.set(1, Math.max(0.05, b), 1); const h = happy > 0.55; F.eyes.scale.multiplyScalar(h ? 0.001 : 1); F.arcs.scale.setScalar(h ? 1 : 0.001);
  if (F.brows) { F.brows.position.y = 0.02 * (F.bs || 1) * (happy + open * 0.6) + (1 - b) * -0.004; }
  if (F.mouth) F.mouth.scale.y = Math.max(0.001, open);
}
// sleeve + cuff + mitten; elbow bends smoothly. Returns joints
function arm(rig, parent, s, { p, L1, L2, r0, r1, col, cuff = null, mitt, mr, key = 'soft', trim = null, bare = false }) {
  const sh = rig.j(parent, [s * p[0], p[1], p[2] || 0]), el = rig.j(sh, [0, -L1, 0], true), hand = rig.j(el, [0, -L2, 0], true), L = L1 + L2;
  const k = rig.kit(sh, { axis: 1, sgn: -1, js: [sh, el, hand], s: [0, L1, L * 1.0], h: L1 * 0.45 }); hand.idx2 = 1;
  k.add(sweep([[0, r0 * 0.35, 0], [0, -L1 * 0.5, 0], [0, -L1, 0], [0, -L * 0.8, 0], [0, -L + mr * 0.55, 0]], (t, a) => { const q = lerp(r0, r1, smooth(0, 1, t)); return t < 0.02 ? q * 0.55 : t < 0.1 ? q * 0.9 : q * (1 + 0.035 * sin(t * 34)); }, 14, 16), col, {}, key);
  const kh = rig.kit(el); const yo = (y) => y + L1; // rigid part in elbow space
  if (cuff) fur(kh, { p: [0, yo(-L + mr * 0.75), 0], rx: r1 * 0.95, r: cuff, n: 9, rows: 2, seed: 11 + s });
  if (trim) trim(kh, yo(-L + mr * 0.75), r1);
  const km = rig.kit(hand); // mitten, thumb points inwards/forwards
  km.add(G.sph(1, 14, 11), mitt, { p: [0, -mr * 0.35, 0], s: [mr * 0.8, mr * 1.12, mr * 0.95] }, 'soft');
  km.add(G.sph(1, 10, 8), mitt, { p: [-s * mr * 0.35, -mr * 0.05, mr * 0.75], r: [-0.7, 0, 0], s: [mr * 0.34, mr * 0.58, mr * 0.36] }, 'soft');
  return { sh, el, hand, km, kh, L1, L2 };
}
const setA = (A, x, y, z, e = -0.25) => { A.sh.rotation.set(x, y, z); A.el.rotation.set(e, 0, 0); };
const mixA = (A, w, x, y, z, e = -0.25) => { if (w < 0.001) return; const r = A.sh.rotation; r.set(lerp(r.x, x, w), lerp(r.y, y, w), lerp(r.z, z, w)); A.el.rotation.x = lerp(A.el.rotation.x, e, w); };

// shared behaviour for standing, talking characters
function npc(o) {
  let wt = 0, wc = 0, op = 0, hv = 0; const { root, spine, head, F, L, R, lags = [], seed = 1, hop = 0.18, restL = [0.05, 0, 0.22, -0.35], restR = [0.05, 0, 0.22, -0.35] } = o;
  return function update(dt, t, s = {}) {
    dt = Math.min(dt, 0.1); wt = damp(wt, s.talk ? 1 : 0, 7, dt); wc = damp(wc, s.cheer ? 1 : 0, 6, dt); op = damp(op, Math.max(s.talk ? chat(t + seed) : 0, s.cheer ? 0.85 : 0), 22, dt);
    const T = t * 5.4 + seed, b = abs(sin(T)), h = b * hop * wc, v = cos(T) * Math.sign(sin(T)) * wc, sq = wc * (0.1 * b - 0.07) + sin(t * 1.9 + seed) * 0.008; hv = v;
    root.position.y = h; root.scale.set(1 - sq * 0.55, 1 + sq, 1 - sq * 0.55); root.rotation.z = sin(T) * 0.045 * wc; root.rotation.y = sin(T * 0.5) * 0.3 * wc;
    const [ly, lx] = lookAt(t, seed), id = 1 - Math.max(wt, wc);
    spine.rotation.set(0.02 * sin(t * 1.9 + seed) + wt * 0.035 * sin(t * 2.6), 0.05 * ly * id + wt * 0.07 * sin(t * 1.4), 0.018 * sin(t * 0.95 + seed) + wc * 0.07 * sin(T));
    head.rotation.set((0.1 * lx) * id + wt * (0.05 * sin(t * 4.7) + 0.02) - wc * 0.12, 0.42 * ly * id + wt * 0.12 * sin(t * 1.7), wt * 0.07 * sin(t * 2.3 + 1) + wc * 0.12 * sin(T) + 0.03 * sin(t * 0.8));
    for (const [A, r, sg, q] of [[L, restL, 1, 0], [R, restR, -1, 1.7]]) { if (!A) continue;
      setA(A, r[0] + 0.03 * sin(t * 1.9 + q), sg * r[1], sg * (r[2] + 0.025 * sin(t * 1.9)), r[3]);
      const g = wt * smooth(-0.3, 0.6, sin(t * 1.35 + q * 1.9)); mixA(A, g, -0.75 + 0.18 * sin(t * 5 + q), sg * -0.35, sg * 0.42, -1.05 + 0.25 * sin(t * 6.2 + q));
      mixA(A, wc, -0.25 + 0.15 * sin(T * 2), 0, sg * (2.45 + 0.28 * sin(T * 2 + q)), -0.35); }
    if (o.F) setFace(F, t, seed, wc, op);
    for (const l of lags) l.step(dt, v * 0.4 + op * 0.05 + 0.03 * sin(t * 1.3 + seed), -spine.rotation.z * 1.5 - head.rotation.z * 0.6 + 0.02 * sin(t * 1.1));
    if (o.extra) o.extra(dt, t, { talk: wt, cheer: wc, open: op, v, T });
  };
}
const P3 = (group, m) => { group.updateMatrixWorld(true); return m; };

// ═════════════════════════ HERO «Лучик» ═════════════════════════
export function makeHero({ hat: hatC = '#e3202f', coat: coatC = '#2b55d9', trim: trimC = '#1b3a9c' } = {}) {
  const R = new Rig(), g = R.group, SK = '#ffd0ae', RED = hatC, EM = coatC, HON = '#b4552a';
  const root = R.j(null), hips = R.j(root, [0, 0.36, 0]), spine = R.j(hips, [0, 0.13, 0], true), chestK = { axis: 1, sgn: 1, js: [hips, spine], s: [-1, 0.13], h: 0.12 };
  // coat ----------------------------------------------------------------
  const k = R.kit(hips, chestK);
  const coat = rev([[0.05, -0.15], [0.29, -0.165], [0.318, -0.12], [0.295, -0.02], [0.262, 0.1], [0.25, 0.2], [0.225, 0.29], [0.16, 0.36], [0.08, 0.39]], { n: 44, m: 20, sz: 0.94, mod: (a, y) => 1 + 0.022 * cos(a * 8) * smooth(0.12, -0.14, y) });
  k.add(coat.geo, gradY(shade(EM, -0.05).getStyle(), shade(EM, 0.03).getStyle(), -0.15, 0.3), {}, 'soft');
  fur(k, { p: [0, -0.135, 0], rx: 0.305, rz: 0.288, r: 0.058, n: 21, rows: 2, seed: 1 });
  k.add(coat.band(-0.062, -0.045, 0.008), GOLD, {}, 'soft'); k.add(coat.band(-0.01, 0.0, 0.007), GOLD, {}, 'soft');
  for (let i = 0; i < 18; i++) k.add(G.sph(1, 6, 4), i % 2 ? '#fff3d8' : '#ff5a4d', coat.at((i / 18) * TAU, -0.028, 0.006, [0.011, 0.011, 0.008]), 'soft');
  k.add(coat.band(0.088, 0.142, 0.018), '#7a3d1c', {}, 'soft');                                    // belt
  for (let i = 0; i < 22; i++) k.add(LUMP[1], '#ffd98a', coat.at((i / 22) * TAU + 0.14, 0.133, 0.02, 0.0055), 'soft');
  within(k, coat.at(0, 0.115, 0.026), () => { k.add(G.tor(0.043, 0.011, 4, 6), GOLD, { r: [0, 0, PI / 4], s: [1.15, 1.15, 1] }, 'metal'); k.add(G.star(0.024, 0.012, 0.008), GOLD, {}, 'metal'); });
  for (const y of [0.2, 0.265]) for (const s of [-1, 1]) { const M = coat.at(s * 0.2, y, 0.012, 0.024); k.add(G.sph(1, 10, 7), GOLD, M.clone().scale(V(1, 1, 0.55)), 'metal'); k.add(G.tor(0.9, 0.18, 12, 5), GOLD, M, 'metal'); }
  k.add(G.tube([-0.14, -0.02, 0.06, 0.16, 0.24, 0.3].map((y) => coat.pt(0, y, 0.004)), 0.005, 12, 4), trimC, {}, 'soft');
  for (const s of [-1, 1]) within(k, coat.at(s * 0.95, 0.018, 0.004), () => { k.add(G.box(0.12, 0.085, 0.026, 0.03), shade(EM, -0.035).getStyle(), {}, 'soft'); k.add(G.box(0.128, 0.03, 0.04, 0.015), '#ffe9cf', { p: [0, 0.036, 0] }, 'soft'); flake(k, orient([0, -0.012, 0.014], [0, 0, 1], 0.021), GOLD, 'soft', 0.11, false); });
  flake(k, coat.at(PI, 0.02, 0.01, 0.052), '#ffe9b8', 'soft', 0.09); flake(k, coat.at(PI, 0.235, 0.008, 0.045), GOLD, 'soft', 0.1);
  // legs: valenki ---------------------------------------------------------
  const legs = [-1, 1].map((s) => {
    const h = R.j(hips, [s * 0.125, -0.02, 0]), kn = R.j(h, [0, -0.13, 0], true), kl = R.kit(h, { axis: 1, sgn: -1, js: [h, kn], s: [-1, 0.13], h: 0.05 }), BT = '#a78a7c';
    kl.add(sweep([[0, 0.05, 0], [0, -0.05, 0], [0, -0.13, 0], [0, -0.22, 0.005], [0, -0.285, 0.012]], (t) => 0.088 + 0.012 * sin(t * PI) + (t > 0.85 ? -0.004 : 0), 14, 12), gradY('#8f7468', '#bd9f8f', -0.3, -0.1), {}, 'soft');
    kl.add(G.sph(1, 16, 12), BT, { p: [0, -0.268, 0.068], s: [0.098, 0.074, 0.142] }, 'soft');
    kl.add(G.sph(1, 14, 10), RED, { p: [0, -0.266, 0.108], s: [0.092, 0.067, 0.108] }, 'soft');
    kl.add(sweep([[0, -0.327, -0.075], [0, -0.33, 0.06], [0, -0.327, 0.2]], (t) => 0.03 + 0.06 * sin(PI * (0.12 + 0.76 * t)), 10, 8), '#5a3b33', M4().makeScale(1, 0.2, 1).setPosition(0, -0.262, 0), 'soft');
    fur(kl, { p: [0, -0.1, 0], rx: 0.088, r: 0.034, n: 9, rows: 1, seed: 5 + s, lod: 1 });
    flake(kl, orient([s * 0.1, -0.19, 0.012], [s, 0, 0.05], 0.034), RED, 'soft', 0.12, false);
    return { h, kn };
  });
  // arms --------------------------------------------------------------------
  const mk = (s) => { const A = arm(R, spine, s, { p: [0.205, 0.16, 0], L1: 0.16, L2: 0.19, r0: 0.078, r1: 0.088, col: EM, cuff: 0.036, mitt: RED, mr: 0.078 }); flake(A.km, orient([s * 0.061, -0.03, 0], [s, 0.1, 0], 0.034), '#fff3e0', 'soft', 0.12, false); A.kh.add(G.tor(0.09, 0.007, 16, 5), GOLD, { p: [0, -0.075, 0], r: [PI / 2, 0, 0] }, 'soft'); return A; };
  const AL = mk(1), AR = mk(-1);
  // head --------------------------------------------------------------------
  const head = R.j(spine, [0, 0.225, 0.005]), kh = R.kit(head), HC = { c: [0, 0.235, 0.015], r: [0.375, 0.335, 0.335], skin: SK, blush: '#ff6f63' };
  headBall(kh, HC);
  const F = face(R, head, kh, { ...HC, ex: 0.142, ey: 0.205, ew: 0.063, eh: 0.09, iris: '#2f8fe0', my: 0.052, mw: 0.082, brow: { col: '#d9821c', r: 0.017, w: 0.062, y: 0.318 } });
  kh.add(G.sph(1, 14, 10), '#ff9a80', { p: [0, 0.128, F.S(0, 0.128) + 0.018], s: [0.05, 0.043, 0.042] }, 'soft');
  for (const s of [-1, 1]) {
    kh.add(G.sph(1, 12, 9), '#ffb79a', { p: [s * 0.215, 0.105, F.S(0.215, 0.105) - 0.042], s: [0.082, 0.07, 0.058] }, 'soft');
    for (const [a, b] of [[0.19, 0.135], [0.225, 0.118], [0.205, 0.095]]) kh.add(LUMP[1], '#e98a5c', { p: [s * a, b, F.S(0.215, 0.105) + 0.012 - abs(a - 0.21) * 0.3], s: 0.0065 }, 'soft');
    kh.add(sweep([[s * 0.33, 0.2, 0], [s * 0.42, 0.225, -0.025], [s * 0.5, 0.275, -0.06]], (t) => 0.062 * (1 - t * 0.82), 10, 8), SK, {}, 'soft'); kh.add(G.sph(1, 8, 6), '#ff9f88', { p: [s * 0.408, 0.226, 0.018], r: [0, 0, s * 0.5], s: [0.04, 0.026, 0.02] }, 'soft');
  }
  // hair: honey locks escaping from the hat
  const lk = (pts, r, c = HON) => kh.add(lock(pts, r), c, {}, 'soft'), hz = (x, y, o = 0.012) => [x, y, F.S(x, y) + o];
  lk([hz(-0.03, 0.44), hz(0.05, 0.39, 0.03), hz(0.13, 0.35, 0.035), hz(0.19, 0.36, 0.02)], 0.042); lk([hz(-0.02, 0.45), hz(-0.07, 0.4, 0.03), hz(-0.15, 0.365, 0.035), hz(-0.21, 0.375, 0.02)], 0.042, '#96411f'); lk([hz(0, 0.45), hz(0.0, 0.4, 0.035), hz(0.035, 0.345, 0.045), hz(0.085, 0.325, 0.035)], 0.036, '#cf6d38');
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) lk([[s * 0.3, 0.38, 0.16 - i * 0.07], [s * 0.375, 0.3, 0.17 - i * 0.09], [s * 0.385, 0.2 - i * 0.02, 0.15 - i * 0.1], [s * (0.4 + 0.01 * i), 0.13, 0.18 - i * 0.1]], 0.042, i % 2 ? '#96411f' : HON);
  for (let i = 0; i < 9; i++) { const a = PI + (i - 4) * 0.3; lk([[sin(a) * 0.33, 0.36, cos(a) * 0.3], [sin(a) * 0.385, 0.2, cos(a) * 0.345], [sin(a) * 0.35, 0.05, cos(a) * 0.33], [sin(a + 0.15) * 0.375, 0.0, cos(a + 0.15) * 0.37]], 0.062, i % 2 ? '#96411f' : HON); }
  // hat -----------------------------------------------------------------------
  const h0 = R.j(head, [0, 0.36, -0.01]), h1 = R.j(h0, [0, 0.17, 0], true), h2 = R.j(h1, [0, 0.15, 0], true), hc = { axis: 1, sgn: 1, js: [h0, h1, h2], s: [-1, 0.17, 0.32], h: 0.085 }, kt = R.kit(h0, hc);
  const RIB = 22, hat = rev([[0.35, -0.02], [0.372, 0.03], [0.352, 0.11], [0.29, 0.2], [0.215, 0.29], [0.145, 0.38], [0.085, 0.45], [0.02, 0.475]], { n: RIB * 4, m: 17, sz: 0.94, mod: (a, y) => 1 + 0.024 * cos(a * RIB + sin(y * 85) * 0.9) });
  kt.add(hat.geo, gradY('#c81226', '#ff3a3d', 0.0, 0.45), {}, 'soft');
  kt.add(hat.band(0.1, 0.125, 0.012), GOLD, {}, 'soft'); kt.add(hat.band(0.335, 0.352, 0.01), GOLD, {}, 'soft');
  for (let i = 0; i < 9; i++) kt.add(G.star(0.036, 0.017, 0.012), GOLD, hat.at((i / 9) * TAU, 0.19, 0.014, 1, 0.15), 'metal');
  for (let i = 0; i < 6; i++) kt.add(G.star(0.026, 0.012, 0.01), GOLD, hat.at((i / 6) * TAU + 0.3, 0.29, 0.012, 1, -0.2), 'metal');
  for (let i = 0; i < 26; i++) kt.add(LUMP[1], '#ffe9c4', hat.at((i / 26) * TAU, 0.146, 0.01, 0.0085), 'soft');
  fur(R.kit(h0), { p: [0, 0.03, 0], rx: 0.366, rz: 0.342, r: 0.066, n: 24, rows: 2, seed: 8 });
  const pom = R.j(h2, [0, 0.19, 0]), kp = R.kit(pom); kp.add(G.sph(0.085, 14, 10), '#ff9d1c', {}, 'glow'); fluff(kp, { r: [0.075, 0.075, 0.075], n: 26, s: 0.036, col: '#ffb02e', col2: '#d97a10', key: 'glow', lod: 1 });
  h1.rotation.set(-0.12, 0, -0.3); h2.rotation.set(-0.2, 0, -0.5);
  // scarf ---------------------------------------------------------------------
  const ks = R.kit(spine), stripe = (u) => (((u % 2) + 2) % 2 < 1 ? GOLD : RED);
  for (const [y, rr, rt, tl] of [[0.205, 0.19, 0.056, 0.1], [0.265, 0.175, 0.05, -0.1]]) {
    const pts = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * TAU; return [sin(a) * rr, y + sin(a * 2 + y * 9) * 0.008 + cos(a) * tl * 0.14, cos(a) * rr * 0.98]; }), tg = G.tube(pts, rt, 48, 9, true);
    paint(ks, tg, (x, Y, z) => stripe(Math.floor(((Math.atan2(x, z) + PI) / TAU) * 16)), {}, 'soft'); }
  ks.add(G.sph(1, 12, 9), RED, { p: [0.075, 0.215, -0.2], s: [0.075, 0.062, 0.055] }, 'soft');
  const hit = cylHit((y) => (y > 0.76 ? 0.2 : y > 0.6 ? 0.29 : lerp(0.4, 0.3, clamp((y - 0.2) / 0.4))));
  const tails = [0, 1].map((q) => { const n = q ? 6 : 7, sg = 0.092, T = new Tail(R, n, sg, { hit, drag: 3.4, stiff: 0.012 }), kk = R.kit(T.J[0], T.chain()), Ln = n * sg, m = 12, rows = n * 4, rg = [];
    for (let i = 0; i <= rows; i++) { const y = -(i / rows) * Ln, w = lerp(0.05, 0.074, smooth(0, 0.5, i / rows)), th = i === rows ? 0.008 : 0.021 + (i % 2) * 0.0025; rg.push(Array.from({ length: m }, (_, j) => { const a = (j / m) * TAU, C = cos(a), S = sin(a); return V(Math.sign(C) * Math.pow(abs(C), 0.55) * w, y, Math.sign(S) * Math.pow(abs(S), 0.7) * th); })); }
    paint(kk, gridGeo(rg), (x, y) => stripe(Math.floor((-y / Ln) * n * 1.0 + q)), {}, 'soft');
    const kf = R.kit(T.J[n - 1]); for (let i = 0; i < 5; i++) kf.add(G.cap(0.013, 0.045, 6), i % 2 ? RED : GOLD, { p: [(i - 2) * 0.031, -sg - 0.022, 0] }, 'soft');
    return T; });
  const carry = new THREE.Object3D(); carry.position.set(0, 0.79, -0.02); spine.add(carry);
  R.finish({ y: 0.9, r: 1.7 });

  const tr = new Tracker(g), sq = new Spring(170, 11), hx = new Spring(70, 6.5), hz2 = new Spring(70, 6.5), hy = new Spring(110, 8), w = {}, pc = [V(0.06, 0.19, -0.23), V(-0.05, 0.19, -0.23)];
  let ph = 0, wasAir = false, lastVy = 0, op = 0, airT = 0;
  function update(dt, t, st = {}) {
    dt = Math.min(Math.max(dt, 0.0001), 0.1); const sp = st.speed || 0, gr = st.grounded !== false, vy = st.vy || 0, W = (n, v, k) => (w[n] = damp(w[n] || 0, v, k, dt));
    airT = gr ? 0 : airT + dt; if (wasAir && gr) sq.v -= clamp(abs(lastVy) * 0.42, 1.2, 4.6); if (!wasAir && !gr && vy > 1) sq.v += 2.6; wasAir = !gr; if (!gr) lastVy = vy;
    const air = W('air', gr ? 0 : 1, 16), sl = W('sl', gr ? st.slide || 0 : 0, 8), ca = W('ca', st.carry ? 1 : 0, 10), ch = W('ch', st.cheer ? 1 : 0, 8), pu = W('pu', st.push ? 1 : 0, 10), ta = W('ta', st.talk ? 1 : 0, 7), v = W('v', sp, 14);
    const mv = smooth(0.05, 0.9, v) * (1 - sl) * (1 - ch), run = smooth(1.5, 6, v), up = W('up', smooth(-3.5, 3.5, vy), 12), gm = mv * (1 - air);
    ph += dt * TAU * (0.95 + v * 0.155) * (v > 0.05 ? 1 : 0); const s = sin(ph), c = cos(ph), idle = (1 - mv) * (1 - air) * (1 - sl) * (1 - ch);
    tr.step(dt); const T = t * 6.2, hopb = abs(sin(T)), spin = (() => { const u = (t % 3.04) / 3.04; return smooth(0.55, 0.88, u) * TAU; })();
    // legs
    const amp = lerp(0.42, 0.98, run) * gm;
    legs.forEach((L, i) => { const q = i ? 1 : -1, sw = q * s, cw = q * c; let hxr = -sw * amp - 0.12 * run * gm, kn = (Math.max(0, cw) * lerp(0.6, 1.45, run) + 0.12) * gm, hzr = q * 0.03;
      const fw = i ? 1 : -1; hxr = lerp(hxr, lerp(i ? 0.1 : -0.35, i ? 0.75 : -0.95, up), air); kn = lerp(kn, lerp(0.5, i ? 1.0 : 1.25, up), air); hzr = lerp(hzr, q * 0.16, air);
      hxr = lerp(hxr, i ? -0.55 : 0.25, sl); kn = lerp(kn, i ? 0.35 : 0.55, sl); hzr = lerp(hzr, q * 0.22, sl);
      const cc = ch * (1 - air); hxr = lerp(hxr, -0.5 * hopb * (sin(T * 0.5) * q > 0 ? 1.4 : 0.2), cc); kn = lerp(kn, hopb * 0.9, cc); hzr = lerp(hzr, q * (0.1 + 0.22 * hopb), cc);
      L.h.rotation.set(hxr, fw * 0.12 * idle, hzr); L.kn.rotation.x = kn; });
    // keep the lowest foot on the ground
    let low = 0; for (const L of legs) { const a = L.h.rotation.x, b = a + L.kn.rotation.x; for (const z of [-0.07, 0.17]) low = Math.max(low, 0.13 * cos(a) + (0.21 * cos(b)) + z * sin(b) + (z > 0 ? 0 : 0)); }
    const flight = run * gm * Math.max(0, sin(ph * 2 - 0.9)) * 0.055;
    hips.position.y = lerp(0.02 + low, 0.36, air) + flight + ch * (1 - air) * hopb * 0.2 - 0.004;
    hips.rotation.set((0.05 + run * 0.16) * gm + 0.18 * pu + sl * -0.12 + air * lerp(0.18, -0.08, up), s * 0.13 * gm + sl * 0.5 + 0.04 * sin(t * 0.7) * idle, c * 0.055 * gm + 0.025 * sin(t * 0.9) * idle + sin(T) * 0.1 * ch + sl * 0.08 * sin(t * 2.2));
    root.rotation.y = ch * spin * (w.ch > 0.5 ? 1 : 0); root.rotation.z = clamp(tr.w * 0.05, -0.22, 0.22) * -mv * -1; 
    // squash & stretch
    const q = clamp(sq.step(0, dt), -0.34, 0.3) + air * smooth(0.5, 5, abs(vy)) * 0.075 + ch * (hopb * 0.1 - 0.05) + gm * run * 0.03 * sin(ph * 2 - 0.9) + sin(t * 2.3) * 0.008 * idle; root.scale.set(1 - q * 0.55, 1 + q, 1 - q * 0.55);
    // spine, head
    const [ly, lx] = lookAt(t, 3); op = damp(op, Math.max(st.talk ? chat(t) : 0, ch * 0.95, air * up * 0.55, run * mv * 0.28, sl * 0.6), 20, dt);
    spine.rotation.set((0.04 + run * 0.1) * gm + 0.16 * pu + sl * -0.05 + ca * -0.09 + ta * 0.03 * sin(t * 2.7) + sin(t * 2.3) * 0.012 * idle, -s * 0.22 * gm + sl * 0.2 + idle * ly * 0.08, -c * 0.05 * gm + sl * -0.1 + sin(T) * 0.06 * ch);
    head.rotation.set((-0.03 - run * 0.17) * gm - 0.22 * pu + 0.05 * abs(c) * gm + idle * (lx * 0.1 - ta * 0.06 * sin(t * 4.6)) + air * lerp(0.22, -0.22, up) - ch * 0.15 - ca * 0.05, s * 0.09 * gm + idle * ly * 0.5 * (1 - ta * 0.6) - sl * 0.6, clamp(-tr.w * 0.05, -0.2, 0.2) + idle * 0.05 * sin(t * 0.75) + ta * 0.08 * sin(t * 2.1) + sin(T) * 0.12 * ch);
    // arms
    [[AL, 1], [AR, -1]].forEach(([A, d]) => { const sw = d * s;
      setA(A, sw * lerp(0.5, 1.05, run) * gm + 0.05 * sin(t * 2.3) * idle, 0, d * (0.3 + 0.04 * sin(t * 2.3 + 0.6) + run * 0.1 * gm), lerp(-0.35, -1.35, run * gm));
      mixA(A, ta * idle * smooth(-0.2, 0.7, sin(t * 1.5 + (d > 0 ? 0 : 2.4))), -0.95 + 0.2 * sin(t * 5.4), -d * 0.3, d * 0.5, -1.0 + 0.3 * sin(t * 6.1));
      mixA(A, air, lerp(-0.25, d > 0 ? -0.9 : 0.5, up), 0, d * lerp(2.0 + 0.4 * sin(t * 21), 1.75, up), lerp(-0.3, -0.45, up));
      mixA(A, sl, -0.25 + 0.2 * sin(t * 3 + d), 0, d * (1.5 + 0.22 * sin(t * 4.1 + d)), -0.25);
      mixA(A, ch, -0.2, 0, d * (2.5 + 0.3 * sin(T * 2 + d)), -0.35 + 0.25 * sin(T * 2));
      A.sh.scale.set(1, 1 + ca * 0.32 + ch * 0.12, 1);
      mixA(A, ca, -0.22 + 0.04 * s * gm, 0, d * (2.62 + 0.04 * sin(ph * 2) * gm), -0.18);
      if (pu > 0.01) reach(A.sh, A.el, A.L1, A.L2, V(d * 0.13, 0.12 + 0.015 * s * gm, 0.36), d * 0.5, pu); });
    setFace(F, t, 2.2, ch, op); F.brows.position.y += air * 0.02 - pu * 0.012; F.eyes.scale.y *= 1 + 0.08 * air;
    // hat follow-through
    const bob = c * s * 2 * gm * run; hx.step(clamp(-tr.a.z * 0.022 - tr.v.z * 0.03 + bob * 0.05 - gm * run * 0.12, -0.5, 0.5), dt); hz2.step(clamp(tr.a.x * 0.025 + tr.w * 0.07 + c * 0.1 * gm + sin(T) * 0.3 * ch + 0.03 * sin(t * 1.2), -0.5, 0.5), dt); hy.step(clamp(vy * 0.05 * air + sq.v * 0.02 + cos(T) * Math.sign(sin(T)) * 0.25 * ch, -0.45, 0.4), dt);
    const st1 = clamp(hy.x, -0.5, 0.4); h0.rotation.set(-0.1 + hx.x * 0.12, 0, -0.03 + hz2.x * 0.1); h0.scale.y = 1 - st1 * 0.25 - ca * 0.3; h1.rotation.set(-0.12 + hx.x * 0.7 - ca * 0.6 , 0, -0.3 * (1 + st1) + hz2.x * 0.7); h2.rotation.set(-0.2 + hx.x * 1.0 - ca * 0.6, 0, -0.5 * (1 + st1 * 1.6) + hz2.x); pom.scale.setScalar(1 + 0.03 * sin(t * 3));
    // scarf
    spine.updateWorldMatrix(true, false); const Mi = M4().copy(g.matrixWorld).invert().multiply(spine.matrixWorld); tails.forEach((T2, i) => T2.step(dt, t + i * 1.7, V().copy(pc[i]).applyMatrix4(Mi)));
  }
  update(0.016, 0, {});
  return { group: g, update, height: 1.7, head, hands: [AL.hand, AR.hand], carry, portrait: { target: V(0, 1.02, 0.1), dist: 2.6 } };
}

// ═════════════════════════ DED MOROZ ═════════════════════════
export function makeDedMoroz() {
  const R = new Rig(), g = R.group, RED = '#d3142c', SIL = '#e6efff', BLU = '#2458d6', SK = '#ffc4a2';
  const root = R.j(null), spine = R.j(root, [0, 1.0, 0], true), k = R.kit(root, { axis: 1, sgn: 1, js: [root, spine], s: [-1, 1.0], h: 0.55 });
  for (const s of [-1, 1]) { k.add(G.sph(1, 14, 9), '#f4ede6', { p: [s * 0.24, 0.1, 0.52], s: [0.17, 0.12, 0.25] }, 'soft'); k.add(G.sph(1, 12, 6), SIL, { p: [s * 0.24, 0.085, 0.62], s: [0.16, 0.1, 0.17] }, 'metal'); }
  const c = rev([[0.1, 0.07], [0.66, 0.06], [0.72, 0.14], [0.665, 0.42], [0.6, 0.75], [0.575, 1.02], [0.58, 1.25], [0.54, 1.5], [0.42, 1.7], [0.24, 1.8], [0.1, 1.83]], { n: 54, m: 22, sz: 0.92, mod: (a, y) => 1 + 0.035 * cos(a * 9) * smooth(1.0, 0.1, y) });
  k.add(c.geo, gradY('#a30d24', '#e01e34', 0.0, 1.3), {}, 'soft');
  fur(k, { p: [0, 0.14, 0], rx: 0.7, rz: 0.645, r: 0.115, n: 26, rows: 2, seed: 2, lod: 1 });
  // embroidery: silver ribbons, snowflakes and pearls
  k.add(c.band(0.3, 0.322, 0.012), SIL, {}, 'metal'); k.add(c.band(0.64, 0.662, 0.012), SIL, {}, 'metal');
  for (let i = 0; i < 9; i++) { const a = ((i + 0.5) / 9) * TAU; if (abs(a - PI) > 2.95) continue; flake(k, c.at(a, 0.48, 0.02, 0.13, 0.2 * (i % 2)), SIL, 'metal', 0.06); }
  for (let i = 0; i < 27; i++) k.add(LUMP[1], '#ffffff', c.at((i / 27) * TAU, i % 2 ? 0.7 : 0.725, 0.01, 0.016), 'soft');
  for (const s of [-1, 1]) flake(k, c.at(s * 0.95, 1.22, 0.014, 0.1), SIL, 'metal', 0.07, true); flake(k, c.at(PI, 1.28, 0.014, 0.2), SIL, 'metal', 0.055);
  for (let y = 0.24; y < 1.62; y += 0.105) for (const s of [-1, 1]) k.add(LUMP[1], s > 0 ? FUR : FUR2, { p: c.pt(s * 0.085, y, 0.035).toArray(), r: [y * 9, s, y * 5], s: [0.082, 0.085, 0.075] }, 'soft');
  k.add(c.band(1.0, 1.13, 0.035), '#f2f6ff', {}, 'soft'); k.add(c.band(1.005, 1.022, 0.046), SIL, {}, 'metal'); k.add(c.band(1.108, 1.125, 0.046), SIL, {}, 'metal');
  within(k, c.at(0, 1.065, 0.1), () => { k.add(G.cyl(0.115, 0.115, 0.05, 8), SIL, { r: [PI / 2, 0, 0] }, 'metal'); flake(k, orient([0, 0, 0.035], [0, 0, 1], 0.085), '#8fd4ff', 'soft', 0.12); });
  const ks = R.kit(spine); fur(ks, { p: [0, 0.66, 0], rx: 0.42, rz: 0.36, r: 0.13, n: 17, rows: 2, seed: 4, lod: 1, y: (a) => -0.07 * cos(a) });
  // arms
  const mk = (s) => arm(R, spine, s, { p: [0.47, 0.5, 0.02], L1: 0.36, L2: 0.4, r0: 0.165, r1: 0.19, col: '#d3142c', cuff: 0.085, mitt: BLU, mr: 0.14, trim: (q, y, r) => { q.add(G.tor(r * 1.02, 0.013, 20, 5), SIL, { p: [0, y + 0.13, 0], r: [PI / 2, 0, 0] }, 'metal'); } });
  const AL = mk(1), AR = mk(-1); flake(AL.km, orient([0.11, -0.05, 0], [1, 0.1, 0], 0.07), '#fff', 'soft', 0.1);
  // head
  const head = R.j(spine, [0, 0.78, 0.04]), kh = R.kit(head), HC = { c: [0, 0.22, 0], r: [0.33, 0.33, 0.31], skin: SK, blush: '#ff5a4e', by: -0.25 };
  headBall(kh, HC);
  const F = face(R, head, kh, { ...HC, ex: 0.115, ey: 0.25, ew: 0.042, eh: 0.056, iris: '#4aa8f0', my: 0.02, mw: 0.075, smile: false, teeth: false, brow: { col: '#ffffff', r: 0.042, w: 0.085, y: 0.35, bushy: true } });
  kh.add(G.sph(1, 14, 10), '#ff7d66', { p: [0, 0.165, 0.335], s: [0.075, 0.065, 0.07] }, 'soft'); for (const s of [-1, 1]) { kh.add(G.sph(1, 12, 9), '#ff9c85', { p: [s * 0.175, 0.15, 0.225], s: [0.095, 0.075, 0.07] }, 'soft'); kh.add(G.tube([[s * 0.06, 0.196, 0.31], [s * 0.115, 0.184, 0.298], [s * 0.175, 0.2, 0.27]], 0.007, 6, 4), '#e58d70', {}, 'soft'); }
  for (let i = 0; i < 13; i++) { const a = PI + (i - 6) * 0.29; kh.add(lock([[sin(a) * 0.3, 0.33, cos(a) * 0.28], [sin(a) * 0.36, 0.18, cos(a) * 0.33], [sin(a) * 0.35, 0.0, cos(a) * 0.34], [sin(a + 0.2) * 0.4, -0.08, cos(a + 0.2) * 0.4]], 0.075), i % 2 ? '#fff' : '#e3eaf7', {}, 'soft'); }
  // hat
  const hat = rev([[0.3, 0.0], [0.37, 0.03], [0.385, 0.12], [0.35, 0.24], [0.24, 0.335], [0.1, 0.375], [0.01, 0.38]], { n: 40, m: 14, mod: (a, y) => 1 + 0.02 * cos(a * 8) * smooth(0.0, 0.2, y) });
  within(kh, orient([0, 0.4, -0.02], [0, 0.07, 1]), () => { kh.add(hat.geo, gradY('#b81028', '#ec2a3d', 0, 0.35), {}, 'soft'); fur(kh, { p: [0, 0.045, 0], rx: 0.355, rz: 0.345, r: 0.09, n: 18, rows: 2, seed: 9, lod: 1 });
    for (let i = 0; i < 6; i++) flake(kh, hat.at((i / 6) * TAU, 0.2, 0.014, 0.075), SIL, 'metal', 0.085); fluff(kh, { p: [0, 0.4, 0], r: [0.055, 0.045, 0.055], n: 10, s: 0.05 }); });
  // layered beard on a springy chain
  const b0 = R.j(head, [0, 0.07, 0.16]), b1 = R.j(b0, [0, -0.24, 0.05], true), b2 = R.j(b1, [0, -0.24, 0.03], true), kb = R.kit(b0, { axis: 1, sgn: -1, js: [b0, b1, b2], s: [-1, 0.22, 0.46], h: 0.12 });
  kb.add(sweep([[0, 0.03, 0.03], [0, -0.14, 0.1], [0, -0.34, 0.16], [0, -0.56, 0.16], [0, -0.74, 0.13]], (t, a) => (0.2 + 0.09 * sin(t * PI * 0.9)) * (1 - Math.pow(t, 3) * 0.75), 12, 12), '#d5deef', M4().makeScale(1.12, 1, 0.62), 'soft');
  const rb = rng(5); for (const [y0, n, sp, Ln, rr, z0] of [[-0.42, 6, 0.75, 0.42, 0.075, 0.06], [-0.24, 7, 0.95, 0.42, 0.08, 0.06], [-0.08, 8, 1.15, 0.4, 0.08, 0.05], [0.05, 9, 1.35, 0.34, 0.075, 0.0]])
    for (let i = 0; i < n; i++) { const a = lerp(-sp, sp, i / (n - 1)) + (rb() - 0.5) * 0.08, Rr = y0 > 0 ? 0.27 : 0.285 + 0.02 * (-y0), S = sin(a), C = cos(a) * 0.62, cu = (S > 0 ? 1 : -1) * (0.03 + rb() * 0.05), z = z0 + (y0 > 0 ? -0.06 : -0.02), len = Ln * (0.85 + rb() * 0.3) * (1 - abs(S) * 0.25);
      kb.add(lock([[S * Rr * 0.9, y0 + 0.03, z + C * Rr * 0.9], [S * (Rr + 0.035), y0 - len * 0.3, z + C * (Rr + 0.1) + 0.02], [S * (Rr + 0.01), y0 - len * 0.7, z + C * (Rr + 0.13) + 0.02], [S * (Rr - 0.05) - cu, y0 - len, z + C * (Rr + 0.14) + 0.05]], rr, 7, 8), ['#ffffff', '#eef2fb', '#dfe7f5'][(i * 2 + n) % 3], {}, 'soft'); }
  const km = R.kit(b0); for (const s of [-1, 1]) { km.add(lock([[s * 0.01, 0.03, 0.185], [s * 0.1, 0.025, 0.2], [s * 0.2, -0.035, 0.165], [s * 0.285, -0.02, 0.1], [s * 0.31, 0.04, 0.07]], 0.062, 9, 10), '#ffffff', {}, 'soft'); km.add(lock([[s * 0.01, 0.0, 0.195], [s * 0.08, -0.03, 0.21], [s * 0.15, -0.095, 0.19], [s * 0.2, -0.12, 0.15]], 0.048, 8, 8), '#eaf0fb', {}, 'soft'); }
  // staff
  const staff = R.j(root, [-0.86, 0, 0.4]), kf = R.kit(staff);
  kf.add(G.cyl(0.03, 0.034, 2.2, 10), '#cfe0ff', { p: [0, 1.12, 0] }, 'metal'); kf.add(G.sph(0.045, 10, 7), SIL, { p: [0, 0.04, 0] }, 'metal'); kf.add(G.tube(Array.from({ length: 40 }, (_, i) => [sin(i * 0.55) * 0.036, 0.15 + i * 0.05, cos(i * 0.55) * 0.036]), 0.01, 90, 4), '#3f8dff', {}, 'soft');
  for (const [y, r] of [[2.12, 0.06], [1.75, 0.045], [2.22, 0.075]]) kf.add(G.sph(1, 12, 7), SIL, { p: [0, y, 0], s: [r, r * 0.6, r] }, 'metal');
  for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; kf.add(sweep([[0, 2.22, 0], [sin(a) * 0.11, 2.27, cos(a) * 0.11], [sin(a) * 0.15, 2.37, cos(a) * 0.15], [sin(a) * 0.1, 2.46, cos(a) * 0.1]], (t) => 0.018 * (1 - 0.7 * t), 5, 7), SIL, {}, 'metal'); kf.add(new THREE.OctahedronGeometry(1, 0), '#5cb8ff', { p: [sin(a + 0.5) * 0.09, 2.36, cos(a + 0.5) * 0.09], r: [cos(a + 0.5) * 0.4, 0, -sin(a + 0.5) * 0.4], s: [0.035, 0.1, 0.035] }, 'glow'); }
  kf.add(new THREE.OctahedronGeometry(1, 0), '#8fd6ff', { p: [0, 2.5, 0], s: [0.085, 0.22, 0.085] }, 'glow'); flake(kf, orient([0, 2.52, 0], [0, 0, 1], 0.22), '#a8dcff', 'glow', 0.05);
  R.finish({ y: 1.4, r: 2.1 });
  const grip = V(), lagB = [new Lag(b0, { k: 80, c: 7, gx: 0.12, gz: 0.4, max: 0.3 }), new Lag(b1, { k: 60, c: 5.5, gx: 0.3, gz: 0.7, max: 0.45 }), new Lag(b2, { k: 45, c: 4.5, gx: 0.45, gz: 0.9, max: 0.6 })];
  const update = npc({ root, spine, head, F, L: AL, R: AR, lags: lagB, seed: 1.3, hop: 0.12, restL: [-0.1, 0, 0.3, -0.55], restR: [0, 0, 0.3, -0.4], extra(dt, t, w) {
    staff.position.set(-0.86, w.cheer * (0.16 + 0.1 * sin(w.T * 2)), 0.4); staff.rotation.z = 0.03 + 0.05 * w.cheer * sin(w.T);
    grip.set(0, 1.28, 0).applyEuler(staff.rotation).add(staff.position); grip.sub(spine.position).applyQuaternion(spine.quaternion.clone().invert()); reach(AR.sh, AR.el, AR.L1, AR.L2 + 0.04, grip, 0.5); } });
  update(0.016, 0, {});
  return { group: g, update, height: 2.7, head, hands: [AL.hand, AR.hand], staff, portrait: { target: V(0, 1.98, 0.2), dist: 3.1 } };
}

// ═════════════════════════ SNEGUROCHKA ═════════════════════════
export function makeSnegurochka() {
  const R = new Rig(), g = R.group, SKY = '#2f9df0', SIL = '#eaf4ff', SK = '#ffd9c2', BLO = '#f7c763', BLO2 = '#e5a83f';
  const root = R.j(null), spine = R.j(root, [0, 0.82, 0], true), k = R.kit(root, { axis: 1, sgn: 1, js: [root, spine], s: [-1, 0.82], h: 0.3 });
  for (const s of [-1, 1]) k.add(G.sph(1, 12, 8), '#fff', { p: [s * 0.14, 0.075, 0.34], s: [0.095, 0.085, 0.16] }, 'soft');
  const c = rev([[0.1, 0.06], [0.5, 0.05], [0.535, 0.1], [0.46, 0.32], [0.35, 0.58], [0.255, 0.8], [0.238, 0.9], [0.262, 1.03], [0.25, 1.16], [0.17, 1.25], [0.07, 1.29]], { n: 54, m: 22, sz: 0.92, mod: (a, y) => 1 + 0.045 * cos(a * 9) * smooth(0.8, 0.1, y) });
  k.add(c.geo, gradY('#bfe6ff', SKY, 0.0, 0.75), {}, 'soft');
  fur(k, { p: [0, 0.11, 0], rx: 0.525, rz: 0.485, r: 0.085, n: 24, rows: 2, seed: 2, lod: 1 });
  k.add(c.band(0.235, 0.252, 0.01), SIL, {}, 'metal'); k.add(c.band(0.48, 0.494, 0.01), SIL, {}, 'metal');
  for (let i = 0; i < 9; i++) { const a = ((i + 0.5) / 9) * TAU; if (abs(a - PI) > 2.95) continue; flake(k, c.at(a, 0.365, 0.014, 0.09), '#ffffff', 'soft', 0.065); k.add(new THREE.OctahedronGeometry(1, 0), '#f4fbff', c.at((i / 9) * TAU + 0.001, 0.56, 0.008, [0.018, 0.03, 0.01]), 'metal'); }
  for (let y = 0.2; y < 1.18; y += 0.072) for (const s of [-1, 1]) k.add(LUMP[1], s > 0 ? FUR : FUR2, { p: c.pt(s * 0.1, y, 0.018).toArray(), r: [y * 9, s, 0], s: [0.047, 0.055, 0.045] }, 'soft');
  k.add(c.band(0.84, 0.905, 0.02), '#ffffff', {}, 'soft'); k.add(c.band(0.862, 0.884, 0.028), SIL, {}, 'metal'); within(k, c.at(0, 0.873, 0.06), () => { k.add(new THREE.OctahedronGeometry(1, 0), '#6fd0ff', { s: [0.06, 0.06, 0.035] }, 'ice'); k.add(G.tor(0.062, 0.011, 16, 5), SIL, {}, 'metal'); });
  flake(k, c.at(PI, 1.08, 0.01, 0.095), '#ffffff', 'soft', 0.07);
  const ks = R.kit(spine); fur(ks, { p: [0, 0.4, 0], rx: 0.185, rz: 0.165, r: 0.075, n: 13, rows: 2, seed: 4, lod: 1, y: (a) => -0.035 * cos(a) });
  const mk = (s) => arm(R, spine, s, { p: [0.225, 0.3, 0], L1: 0.23, L2: 0.27, r0: 0.078, r1: 0.108, col: SKY, cuff: 0.052, mitt: '#ffffff', mr: 0.078, trim: (q, y, r) => q.add(G.tor(r * 1.0, 0.008, 18, 5), SIL, { p: [0, y + 0.08, 0], r: [PI / 2, 0, 0] }, 'metal') });
  const AL = mk(1), AR = mk(-1); for (const A of [AL, AR]) { const s = A === AL ? 1 : -1; flake(A.km, orient([s * 0.062, -0.03, 0], [s, 0, 0], 0.038), SKY, 'soft', 0.12, false); }
  const head = R.j(spine, [0, 0.46, 0.01]), kh = R.kit(head), HC = { c: [0, 0.24, 0], r: [0.29, 0.285, 0.275], skin: SK, blush: '#ff7f86', bx: 0.6, by: -0.32 };
  headBall(kh, HC);
  const F = face(R, head, kh, { ...HC, ex: 0.112, ey: 0.215, ew: 0.05, eh: 0.072, iris: '#3aa0ff', my: 0.09, mw: 0.05, lash: true, brow: { col: '#d3963a', r: 0.0095, w: 0.045, y: 0.322 } });
  kh.add(G.sph(1, 10, 8), '#ffb09c', { p: [0, 0.155, F.S(0, 0.155) + 0.008], s: [0.026, 0.023, 0.026] }, 'soft');
  for (const s of [-1, 1]) { kh.add(lock([[0, 0.5, 0.15], [s * 0.1, 0.455, 0.22], [s * 0.22, 0.36, 0.2], [s * 0.288, 0.24, 0.11], [s * 0.29, 0.14, 0.04]], 0.066, 9, 12, 0.35), BLO, {}, 'soft'); kh.add(lock([[0, 0.51, 0.08], [s * 0.16, 0.46, 0.14], [s * 0.28, 0.33, 0.09], [s * 0.3, 0.16, 0.0]], 0.075, 9, 10, 0.35), BLO2, {}, 'soft'); kh.add(lock([[s * 0.285, 0.26, 0.1], [s * 0.315, 0.14, 0.11], [s * 0.29, 0.04, 0.13], [s * 0.315, -0.01, 0.15]], 0.026, 6, 7), BLO, {}, 'soft');
    kh.add(new THREE.OctahedronGeometry(1, 0), '#7fd8ff', { p: [s * 0.3, 0.09, 0.07], s: [0.018, 0.036, 0.018] }, 'ice'); }
  kh.add(G.sph(1, 22, 14), BLO2, { p: [0, 0.265, -0.045], s: [0.302, 0.292, 0.278] }, 'soft');
  // kokoshnik: a carved snow-drift crescent with pearls and ice gems
  within(kh, M4().makeRotationX(-0.2).setPosition(0, 0.26, 0.035), () => {
    const h = (f) => 0.075 + 0.3 * Math.pow(Math.max(0, cos(f * 0.92)), 1.5) + 0.018 * abs(cos(f * 4)), ri = 0.265, Q = (f, q, z) => { const x = sin(f) * q, y = cos(f) * q; return V(x, y, z - 0.75 * x * x); }, rg = (a, b, th, z) => { const L = []; for (let i = 0; i <= 44; i++) { const f = lerp(-1.75, 1.75, i / 44), r0 = ri + h(f) * a, r1 = ri + h(f) * b; L.push(Array.from({ length: 10 }, (_, j) => { const A = (j / 10) * TAU; return Q(f, lerp(r0, r1, 0.5 + 0.5 * Math.sign(cos(A)) * Math.pow(abs(cos(A)), 0.5)), z + sin(A) * th); })); } return gridGeo(L); };
    kh.add(rg(0, 1, 0.026, 0), '#ffffff', {}, 'soft'); kh.add(rg(0.14, 0.82, 0.03, 0), SKY, {}, 'soft'); kh.add(rg(0.24, 0.3, 0.036, 0), SIL, {}, 'metal');
    for (let i = 0; i <= 22; i++) { const f = lerp(-1.7, 1.7, i / 22), p = Q(f, ri + h(f) * 1.0, 0.0); kh.add(G.sph(1, 8, 6), '#ffffff', { p: p.toArray(), s: i % 2 ? 0.02 : 0.028 }, 'soft'); }
    flake(kh, orient(Q(0, ri + h(0) * 0.6, 0.036).toArray(), [0, 0, 1], 0.095), '#ffffff', 'soft', 0.09);
    for (const s of [-1, 1]) for (const [f, u, z] of [[0.42, 0.56, 0.036], [0.82, 0.56, 0.028], [1.2, 0.56, 0.02]]) kh.add(new THREE.OctahedronGeometry(1, 0), '#8fe0ff', { p: Q(s * f, ri + h(f) * u, 0.036).toArray(), r: [0, 0, -s * f], s: [z * 0.95, z * 1.5, 0.022] }, 'ice');
    kh.add(new THREE.OctahedronGeometry(1, 0), '#8fe0ff', { p: Q(0, ri + h(0) * 1.0 + 0.035, 0.0).toArray(), s: [0.034, 0.062, 0.03] }, 'ice'); });
  // braid over the left shoulder
  const nB = 7, sg = 0.105, tail = new Tail(R, nB, sg, { hit: null, drag: 5, stiff: 0.05, wind: 0.5, rest: [0, -1, 0] });
  tail.hit = cylHit((y) => (y > 1.2 ? 0.2 : c.r(clamp(y, 0.1, 1.2)) * 1.0 + 0.075));
  for (let i = 0; i < nB; i++) { const kk = R.kit(tail.J[i]), q = 1 - 0.05 * i; for (let u = 0; u < 2; u++) for (const s of [-1, 1]) kk.add(G.sph(1, 10, 7), (i + u) % 2 ? BLO : BLO2, { p: [s * 0.026 * q, -sg * (0.25 + u * 0.5) - (s > 0 ? 0.022 : 0), s * 0.006], r: [0, 0, s * 0.75], s: [0.042 * q, 0.06 * q, 0.045 * q] }, 'soft');
    if (i === nB - 1) { bow(kk, orient([0, -sg - 0.01, 0.03], [0, 0, 1]), '#ff5d8f', 0.07, 'soft'); for (const s of [-1, 0, 1]) kk.add(lock([[0, -sg, 0], [s * 0.03, -sg - 0.06, 0], [s * 0.025, -sg - 0.14, 0.01]], 0.028), BLO, {}, 'soft'); } }
  R.finish({ y: 1.05, r: 1.7 });
  const an = V(0.235, 0.2, 0.02), Mi = M4();
  const update = npc({ root, spine, head, F, L: AL, R: AR, seed: 4.1, hop: 0.16, restL: [-0.35, -0.5, 0.38, -1.05], restR: [-0.35, -0.5, 0.38, -1.05], extra(dt, t) { g.updateWorldMatrix(true, false); head.updateWorldMatrix(true, false); Mi.copy(g.matrixWorld).invert().multiply(head.matrixWorld); const a = an.clone().applyMatrix4(Mi); a.x = clamp(a.x, 0.17, 0.3); a.z += 0.1; tail.step(dt, t, a); } });
  update(0.016, 0, {});
  return { group: g, update, height: 2.1, head, hands: [AL.hand, AR.hand], portrait: { target: V(0, 1.56, 0.1), dist: 2.6 } };
}

// ═════════════════════════ SNOWMAN «Пломбир» ═════════════════════════
export function makeSnowman() {
  const X = { life: false }, g = new THREE.Group(), kit = () => new Kit(X), grp = (k, parent, p) => { const q = k.build(); if (p) q.position.set(...p); parent.add(q); return q; };
  const ball = (r, seed, a = 34, b = 24) => { const s = G.sph(1, a, b), P = s.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), n = sin(x * 5 + seed) * sin(y * 4.3 + seed * 2) * sin(z * 4.7 + seed) * 0.035 + sin(x * 11 + seed * 3) * sin(y * 10) * sin(z * 12.3) * 0.012; P.setXYZ(i, x * r * (1 + n), y * r * (1 + n) * 0.97, z * r * (1 + n)); } s.computeVertexNormals(); const N = s.attributes.normal; for (let j = 0; j <= b; j++) { const p = j * (a + 1), q = p + a, v = V().fromBufferAttribute(N, p).add(V().fromBufferAttribute(N, q)).normalize(); N.setXYZ(p, v.x, v.y, v.z); N.setXYZ(q, v.x, v.y, v.z); } return s; };
  const snowC = (x, y) => _c1.set('#cfdcfa').lerp(HIW, smooth(-0.8, 0.5, y)), HIW = new THREE.Color('#ffffff');
  // bottom
  const bottom = new THREE.Group(), kb = kit(); kb.add(ball(1.1, 1), (x, y) => snowC(x, y / 1.1), {}, 'snow'); for (let i = 0; i < 9; i++) { const a = i * 0.7 + 0.2; kb.add(ball(0.2 + 0.07 * (i % 3), i, 12, 8), '#e6eeff', { p: [sin(a) * 0.95, -0.86, cos(a) * 0.95], s: [1.2, 0.8, 1.2] }, 'snow'); } grp(kb, bottom);
  // middle: buttons, scarf, twig arms with mittens
  const middle = new THREE.Group(), km = kit(); km.add(ball(0.8, 2.3), (x, y) => snowC(x, y / 0.8), {}, 'snow');
  for (const [y, c] of [[0.3, '#ff3b4e'], [0.0, '#ffb928'], [-0.3, '#18b56f']]) { const z = Math.sqrt(0.64 - y * y); within(km, orient([0, y, z + 0.0], [0, y, z]), () => { km.add(G.sph(1, 14, 8), c, { s: [0.1, 0.1, 0.055] }, 'soft'); km.add(G.tor(0.092, 0.018, 16, 6), shade(c, 0.08).getStyle(), { p: [0, 0, 0.02] }, 'soft'); for (const a of [0, 1, 2, 3]) km.add(LUMP[1], '#2a1420', { p: [cos(a * PI / 2 + PI / 4) * 0.032, sin(a * PI / 2 + PI / 4) * 0.032, 0.048], s: 0.013 }, 'soft'); }); }
  grp(km, middle);
  const neck = new THREE.Group(); neck.position.set(0, 0.68, 0); middle.add(neck); const ks = kit(), st = ['#7a3df0', '#ffc23d'], sc = (u) => st[((Math.floor(u) % 2) + 2) % 2];
  paint(ks, G.tube(Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * TAU; return [sin(a) * 0.47, 0.0 + 0.025 * sin(a * 3) - 0.03 * cos(a), cos(a) * 0.47]; }), 0.125, 52, 10, true), (x, y, z) => sc((Math.atan2(x, z) / TAU + 0.5) * 18), {}, 'soft'); ks.add(G.sph(1, 14, 10), '#7a3df0', { p: [0.27, -0.03, 0.46], s: [0.15, 0.14, 0.12] }, 'soft'); grp(ks, neck);
  const tails = [0, 1].map((q) => { const tg = new THREE.Group(); tg.position.set(0.24 + q * 0.09, -0.08, 0.5); neck.add(tg); const kk = kit(), Ln = q ? 0.6 : 0.78, rg = []; for (let i = 0; i <= 12; i++) { const y = -(i / 12) * Ln; rg.push(Array.from({ length: 12 }, (_, j) => { const a = (j / 12) * TAU; return V(Math.sign(cos(a)) * Math.pow(abs(cos(a)), 0.5) * lerp(0.08, 0.135, i / 12) + 0.03 * sin(i * 0.5), y, sin(a) * 0.045 + 0.14 * sin((i / 12) * 1.7) + 0.02 * sin(i)); })); }
    paint(kk, gridGeo(rg), (x, y) => sc((-y / Ln) * 6 + q), {}, 'soft'); for (let i = 0; i < 5; i++) kk.add(G.cap(0.026, 0.08, 6), i % 2 ? st[0] : st[1], { p: [(i - 2) * 0.055 - 0.01, -Ln - 0.05, 0.135] }, 'soft'); grp(kk, tg); tg.rotation.z = q ? 0.16 : -0.1; return tg; });
  const arms = [1, -1].map((s) => { const a = new THREE.Group(); a.position.set(s * 0.7, 0.24, 0.05); middle.add(a); const k = kit(); k.add(sweep([[-s * 0.12, 0, 0], [s * 0.25, 0.05, 0.03], [s * 0.5, -0.02, 0.08], [s * 0.78, 0.06, 0.1]], (t) => 0.056 * (1 - 0.35 * t) * (1 + 0.1 * sin(t * 31)), 8, 14), '#7a4a2c', {}, 'soft'); k.add(sweep([[s * 0.42, 0, 0.06], [s * 0.52, 0.14, 0.05], [s * 0.56, 0.24, 0.06]], (t) => 0.03 * (1 - 0.6 * t), 6, 6), '#8a5836', {}, 'soft'); k.add(G.sph(1, 6, 5), '#3fbf5a', { p: [s * 0.57, 0.27, 0.07], r: [0, 0, -s * 0.5], s: [0.03, 0.07, 0.014] }, 'soft');
    k.add(G.sph(1, 16, 12), '#ff3348', { p: [s * 0.94, 0.09, 0.11], s: [0.18, 0.15, 0.13] }, 'soft'); k.add(G.sph(1, 10, 8), '#ff3348', { p: [s * 0.86, 0.23, 0.13], r: [0, 0, s * 0.35], s: [0.06, 0.11, 0.065] }, 'soft'); k.add(G.tor(0.105, 0.045, 16, 7), '#fff', { p: [s * 0.79, 0.063, 0.1], r: [0, PI / 2, 0] }, 'soft'); flake(k, orient([s * 0.96, 0.08, 0.235], [0, 0, 1], 0.075), '#fff', 'soft', 0.12, false); grp(k, a); return a; });
  // head
  const head = new THREE.Group(), kh = kit(), r = 0.58; kh.add(ball(r, 4.4), (x, y) => snowC(x, y / r), {}, 'snow');
  const S = (x, y) => Math.sqrt(Math.max(0.01, r * r * 1.0 - x * x - y * y));
  for (const s of [-1, 1]) kh.add(G.sph(1, 14, 10), '#ffaec0', { p: [s * 0.33, -0.12, S(0.33, 0.12) - 0.02], s: [0.105, 0.08, 0.05] }, 'soft');
  kh.add(sweep([[0, 0.0, 0.5], [0, 0.0, 0.68], [0.01, 0.025, 0.86], [0.02, 0.075, 1.04]], (t) => 0.098 * (1 - 0.86 * t) * (1 + 0.045 * sin(t * 40)), 12, 18), (x, y, z) => _c1.set(sin(z * 34) > 0.8 ? '#e85f10' : '#ff8420'), {}, 'soft');
  for (let i = 0; i < 9; i++) { const u = (i - 4) / 4, x = u * 0.3, y = -0.24 + 0.13 * u * u + (i % 2 ? 0.008 : -0.006); kh.add(new THREE.IcosahedronGeometry(1, 1), '#241a26', { p: [x, y, S(x, y) + 0.0], r: [i, i * 2, 0], s: 0.036 - 0.004 * abs(u) }, 'soft'); }
  // violet bucket-top hat
  within(kh, orient([0.05, 0.44, -0.03], [0.02, 0.1, 1], 1, -0.16), () => { const VI = '#6a2be0', b = rev([[0.02, 0], [0.62, -0.01], [0.66, 0.02], [0.62, 0.05], [0.37, 0.06], [0.345, 0.12], [0.36, 0.4], [0.41, 0.66], [0.4, 0.7], [0.36, 0.7], [0.33, 0.62], [0.02, 0.62]], { n: 36, sm: false }); kh.add(b.geo, gradY('#4d18b8', '#8a4bff', 0, 0.7), {}, 'soft');
    kh.add(rev([[0.34, 0.07], [0.375, 0.08], [0.385, 0.2], [0.345, 0.21]], { n: 32, sm: false }).geo, GOLD, {}, 'soft'); kh.add(G.tor(0.395, 0.026, 36, 6), GOLD, { p: [0, 0.695, 0], r: [PI / 2, 0, 0] }, 'soft');
    for (const [a, l] of [[-0.35, 0.16], [0, 0.2], [0.35, 0.16]]) kh.add(G.sph(1, 10, 6), '#1fae62', { p: [0.2 + sin(a) * 0.12, 0.16 + cos(a) * 0.12, 0.33 - abs(a) * 0.05], r: [0, 0.4, -a * 1.6], s: [0.05, l * 0.62, 0.022] }, 'soft'); for (const [x, y] of [[0.17, 0.13], [0.24, 0.14], [0.2, 0.19]]) kh.add(G.sph(0.038, 10, 7), '#ff2f45', { p: [x, y, 0.375 - x * 0.15] }, 'soft');
    for (const a of [-1.6, -0.9, 2.4, 3.3]) kh.add(G.star(0.06, 0.028, 0.015), '#ffd45a', b.at(a, 0.42, 0.01), 'soft'); });
  grp(kh, head);
  const eyes = new THREE.Group(); eyes.position.set(0, 0.13, 0); head.add(eyes); const ke = kit(); for (const s of [-1, 1]) { const x = s * 0.175; within(ke, orient([x, 0, S(x, 0.13) - 0.005], [x * 0.5, 0.05, 0.6]), () => { ke.add(G.sph(1, 20, 14), (X2, Y) => _c1.set('#08050a').lerp(new THREE.Color('#7a5cff'), 0.85 * smooth(0.0, -0.8, Y)), { s: [0.088, 0.118, 0.062] }, 'gloss'); ke.add(G.sph(1, 10, 8), hi, { p: [-0.028, 0.048, 0.048], s: [0.03, 0.032, 0.014] }, 'gloss'); ke.add(G.sph(1, 8, 6), hi, { p: [0.034, -0.045, 0.048], s: [0.014, 0.015, 0.01] }, 'gloss'); }); } grp(ke, eyes);
  const face2 = new THREE.Group(); head.add(face2); const kf = kit(); for (const s of [-1, 1]) kf.add(sweep([[s * 0.08, 0.305, S(0.08, 0.305) + 0.01], [s * 0.17, 0.34 + 0.02 * s, S(0.17, 0.35) + 0.015], [s * 0.27, 0.3 + 0.02 * s, S(0.27, 0.31) + 0.01]], (t) => 0.022 * (0.5 + 0.5 * sin(PI * t)), 6, 6), '#3a2632', {}, 'soft'); grp(kf, face2);
  const mouth = new THREE.Group(); mouth.position.set(0, -0.215, 0); head.add(mouth); const kw = kit(); { const m = G.sph(1, 18, 12), P = m.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i) * 0.2, Y = P.getY(i), y = (Y > 0 ? 0.02 : 0.17) * Y + 1.45 * x * x; P.setXYZ(i, x, y, S(x, -0.215 + y * 0.8) + P.getZ(i) * 0.03); } m.computeVertexNormals(); kw.add(m, '#5a1026', {}, 'gloss'); kw.add(G.sph(1, 10, 7), '#ff7d8a', { p: [0, -0.11, S(0, -0.32) + 0.012], s: [0.1, 0.05, 0.025] }, 'gloss'); } grp(kw, mouth);
  g.add(bottom, middle, head);
  const Y0 = [1.0, 2.48, 3.55], side = V(1.75, 0.5, 0.55), sideR = new THREE.Euler(0.12, -0.35, -0.62); let k = 3, wt = 0, wc = 0, op = 0; const sp = arms.map(() => new Spring(110, 8)), ts = [new Spring(60, 5), new Spring(50, 4.5)], hop = [new Spring(200, 11), new Spring(200, 11)];
  function setAssembled(v) { if (v === 3 && k < 3) { hop[1].v = -4; } if (v === 2 && k < 2) hop[0].v = -4; k = v; bottom.visible = v >= 1; middle.visible = v >= 2; place(); }
  function place() { bottom.position.set(0, Y0[0], 0); middle.position.set(0, Y0[1], 0); if (k >= 3) { head.position.set(0, Y0[2], 0); head.rotation.set(0, 0, 0); } else { head.position.copy(side); head.rotation.copy(sideR); } }
  function update(dt, t, s = {}) {
    dt = Math.min(dt, 0.1); wt = damp(wt, s.talk ? 1 : 0, 7, dt); wc = damp(wc, s.cheer ? 1 : 0, 6, dt); op = damp(op, Math.max(s.talk ? chat(t) : 0, wc * 0.9), 22, dt); const T = t * 5.6, H = (d) => Math.pow(abs(sin(T - d)), 0.9) * wc, sx = sin(T);
    const h0 = H(0) * 0.22, h1 = H(0.35) * 0.2, h2 = H(0.7) * 0.24, br = sin(t * 1.7) * 0.008, sq0 = wc * (0.07 * abs(sin(T)) - 0.05) + br, a1 = hop[0].step(0, dt), a2 = hop[1].step(0, dt);
    if (bottom.parent === g) { bottom.position.set(0, Y0[0] + h0 + sq0, 0); bottom.scale.set(1 - sq0 * 0.6, 1 + sq0, 1 - sq0 * 0.6); bottom.rotation.y = wc * 0.25 * sx; }
    if (middle.parent === g) { middle.position.set(0.12 * sx * wc + 0.012 * sin(t), Y0[1] + h0 + h1 + br * 2 + a1 * 0.5, 0); middle.rotation.set(0, wt * 0.08 * sin(t * 1.5) + wc * 0.35 * sin(T * 0.5), 0.02 * sin(t * 0.9) - 0.09 * sx * wc); middle.scale.set(1 - sq0 * 0.4, 1 + sq0 * 0.8, 1 - sq0 * 0.4); }
    const [ly, lx] = lookAt(t, 6.6), id = 1 - Math.max(wt, wc);
    if (head.parent === g) { if (k >= 3) { head.position.set(0.05 * sx * wc + 0.015 * sin(t), Y0[2] + h0 + h1 + h2 + br * 3 + a2 * 0.4, 0); head.rotation.set(0.07 * lx * id + wt * 0.05 * sin(t * 4.4) - wc * 0.08, 0.4 * ly * id + wt * 0.12 * sin(t * 1.6) + wc * 0.4 * sin(T * 0.5), 0.05 * sin(t * 0.8) + 0.07 * wt * sin(t * 2.2) + 0.16 * sx * wc); }
      else { head.position.copy(side); head.position.y += abs(sin(t * 6)) * 0.05 * wt + H(0) * 0.15; head.rotation.set(sideR.x + 0.04 * sin(t * 1.1) + 0.05 * wt * sin(t * 5), sideR.y + 0.15 * ly * id, sideR.z + 0.05 * sin(t * 1.7) + 0.09 * wt * sin(t * 6)); } }
    eyes.scale.y = Math.max(0.07, blinkAt(t, 5.5) * (1 - 0.35 * wc)); mouth.scale.y = Math.max(0.001, op); mouth.visible = op > 0.03; face2.position.y = 0.025 * (wc + op * 0.6);
    arms.forEach((a, i) => { const d = i ? -1 : 1, q = wt * smooth(-0.2, 0.7, sin(t * 1.4 + i * 2.2)); a.rotation.z = d * sp[i].step(-0.35 + 0.05 * sin(t * 1.6 + i) + q * (0.75 + 0.2 * sin(t * 6)) + wc * (1.15 + 0.4 * sin(T * 2 + i)), dt); a.rotation.y = -d * (0.25 + 0.35 * q); });
    tails.forEach((a, i) => { a.rotation.x = 0.0 - clamp(ts[i].step(-(cos(T) * Math.sign(sx)) * wc * 0.6 + 0.04 * sin(t * 1.3 + i), dt), -0.1, 1); });
  }
  place(); update(0.016, 0, {});
  return { group: g, update, height: 4.75, parts: { bottom, middle, head }, setAssembled, head, hands: arms, radii: { bottom: 1.1, middle: 0.8, head: 0.58 }, get portrait() { return k >= 3 ? { target: V(0, 3.6, 0.3), dist: 4.6 } : { target: side.clone(), dist: 3.4 }; } };
}

// ═════════════════════════ «Мастер Винтик» ═════════════════════════
export function makeMaster() {
  const R = new Rig(), g = R.group, VI = '#7a3ddc', LEA = '#9a5426', LEA2 = '#6f3716', GIN = '#ff7a1a', GIN2 = '#e25a0c', BR = '#ffb63a', SK = '#ffc09a';
  const root = R.j(null), spine = R.j(root, [0, 0.62, 0], true), k = R.kit(root, { axis: 1, sgn: 1, js: [root, spine], s: [-1, 0.62], h: 0.2 });
  for (const s of [-1, 1]) { k.add(G.cyl(0.13, 0.125, 0.36, 14), '#3a4c8f', { p: [s * 0.17, 0.32, 0] }, 'soft'); k.add(G.sph(1, 16, 11), '#5a2e18', { p: [s * 0.19, 0.115, 0.075], s: [0.135, 0.115, 0.215] }, 'soft'); k.add(G.sph(1, 14, 9), BR, { p: [s * 0.19, 0.11, 0.17], s: [0.122, 0.095, 0.13] }, 'metal'); k.add(G.box(0.25, 0.05, 0.42, 0.02), '#2e1810', { p: [s * 0.19, 0.027, 0.075] }, 'soft'); k.add(G.tor(0.132, 0.036, 16, 7), '#7d4524', { p: [s * 0.18, 0.24, 0], r: [PI / 2, 0, 0] }, 'soft'); }
  const c = rev([[0.05, 0.34], [0.33, 0.36], [0.405, 0.48], [0.415, 0.63], [0.375, 0.8], [0.31, 0.95], [0.22, 1.05], [0.1, 1.09]], { n: 40, m: 18, sz: 0.95 });
  paint(k, c.geo, (x, y, z) => (y < 0.5 ? '#3a4c8f' : VI), {}, 'soft');
  // apron: a curved leather shell with stitching, pocket and tools
  const ap = (y0, y1, wf, off, col) => { const rows = []; for (let i = 0; i <= 12; i++) { const y = lerp(y0, y1, i / 12), w = wf(i / 12), a = [], b = []; for (let j = 0; j <= 14; j++) { const f = lerp(-w, w, j / 14), q = c.pt(f, y).lerp(c.pt(f, y, off), 1); const e = j === 0 || j === 14 || i === 0 || i === 12 ? 0.55 : 1; a.push(c.pt(f, y, off * e)); b.push(c.pt(f, y, -0.02)); } rows.push(a.concat(b.reverse())); } k.add(gridGeo(rows), col, {}, 'soft'); };
  ap(0.34, 0.99, (t) => (t < 0.62 ? 1.35 - t * 0.35 : lerp(1.13, 0.72, smooth(0.62, 0.8, t))), 0.036, LEA); ap(0.5, 0.67, () => 0.42, 0.058, LEA2);
  for (let i = 0; i < 15; i++) { const f = lerp(-0.38, 0.38, i / 14); k.add(LUMP[1], '#ffdca0', c.at(f, 0.52, 0.058, 0.008), 'soft'); }
  for (const s of [-1, 1]) { for (let i = 0; i < 12; i++) k.add(LUMP[1], '#ffdca0', c.at(s * 1.17, lerp(0.38, 0.72, i / 11), 0.034, 0.008), 'soft'); k.add(G.sph(1, 10, 7), BR, c.at(s * 0.56, 0.94, 0.045, [0.034, 0.034, 0.02]), 'metal'); k.add(sweep([c.pt(s * 0.56, 0.94, 0.03), c.pt(s * 0.75, 1.0, 0.04), c.pt(s * 1.3, 1.04, 0.045), c.pt(s * 2.3, 0.98, 0.03), c.pt(s * 2.8, 0.75, 0.025)].map((p) => p.toArray()), () => 0.03, 7, 16), LEA2, {}, 'soft'); }
  for (const [f, h, col] of [[-0.24, 0.16, '#e02f3e'], [-0.1, 0.12, '#17b36b'], [0.06, 0.15, '#ffc23d']]) { k.add(G.cap(0.018, h * 0.6, 8), col, { p: c.pt(f, 0.7, 0.035).toArray() }, 'soft'); k.add(G.sph(0.025, 8, 6), BR, { p: c.pt(f, 0.7 + h * 0.45, 0.035).toArray() }, 'metal'); }
  within(k, c.at(0.02, 0.83, 0.045), () => gear(k, 0.075, 0.03, 8, BR));
  k.add(c.band(0.5, 0.545, 0.028), LEA2, {}, 'soft');
  const ks = R.kit(spine); ks.add(G.tor(0.2, 0.062, 24, 8), '#ffcf4a', { p: [0, 0.42, 0.0], r: [PI / 2 + 0.12, 0, 0] }, 'soft');
  const mk = (s) => arm(R, spine, s, { p: [0.33, 0.29, 0], L1: 0.23, L2: 0.25, r0: 0.112, r1: 0.105, col: VI, mitt: '#d98a45', mr: 0.105, trim: (q, y, r) => { q.add(G.tor(r * 0.98, 0.034, 18, 7), '#5d28b5', { p: [0, y + 0.03, 0], r: [PI / 2, 0, 0] }, 'soft'); q.add(G.cyl(r * 1.02, r * 0.95, 0.05, 14), '#a8632d', { p: [0, y - 0.035, 0] }, 'soft'); } });
  const AL = mk(1), AR = mk(-1);
  // wrench in the right hand
  within(AR.km, orient([0, -0.05, 0.02], [0, 0, 1]).multiply(M4().makeRotationX(PI / 2 - 0.25)), () => { const q = AR.km; q.add(G.cap(0.03, 0.42, 10), '#cfd8ea', { p: [0, 0.1, 0] }, 'metal'); q.add(G.tor(0.075, 0.032, 18, 8, TAU * 0.74), '#cfd8ea', { p: [0, 0.4, 0], r: [0, 0, PI * 0.5 + TAU * 0.13] }, 'metal'); q.add(G.tor(0.045, 0.02, 14, 6), BR, { p: [0, -0.16, 0] }, 'metal'); q.add(G.cyl(0.036, 0.036, 0.18, 10), '#e02f3e', { p: [0, 0.0, 0] }, 'soft'); });
  const head = R.j(spine, [0, 0.44, 0.02]), kh = R.kit(head), HC = { c: [0, 0.235, 0], r: [0.325, 0.3, 0.295], skin: SK, blush: '#ff6a50', by: -0.15 };
  headBall(kh, HC);
  const F = face(R, head, kh, { ...HC, ex: 0.112, ey: 0.245, ew: 0.047, eh: 0.066, iris: '#20a874', my: 0.045, mw: 0.075, smile: false, brow: { col: GIN2, r: 0.032, w: 0.075, y: 0.345, bushy: true } });
  kh.add(G.sph(1, 16, 12), '#ff8f6e', { p: [0, 0.165, 0.335], s: [0.088, 0.078, 0.082] }, 'soft');
  for (const s of [-1, 1]) { kh.add(G.sph(1, 12, 9), SK, { p: [s * 0.33, 0.21, -0.01], s: [0.05, 0.085, 0.065] }, 'soft'); kh.add(G.sph(1, 8, 6), '#ff9276', { p: [s * 0.36, 0.21, 0.02], s: [0.022, 0.05, 0.036] }, 'soft'); for (let i = 0; i < 4; i++) kh.add(lock([[s * 0.3, 0.36 - i * 0.05, 0.1 - i * 0.07], [s * 0.36, 0.28 - i * 0.05, 0.09 - i * 0.08], [s * 0.385, 0.19 - i * 0.04, 0.09 - i * 0.09], [s * 0.42, 0.16 - i * 0.03, 0.1 - i * 0.1]], 0.052), i % 2 ? GIN : GIN2, {}, 'soft'); }
  for (let i = 0; i < 8; i++) { const a = PI + (i - 3.5) * 0.3; kh.add(lock([[sin(a) * 0.28, 0.36, cos(a) * 0.26], [sin(a) * 0.335, 0.2, cos(a) * 0.31], [sin(a) * 0.3, 0.06, cos(a) * 0.3], [sin(a) * 0.36, 0.02, cos(a) * 0.36]], 0.06), i % 2 ? GIN : GIN2, {}, 'soft'); }
  // cap + goggles
  within(kh, orient([0, 0.4, -0.015], [0, 0.12, 1]), () => {
    const cp = rev([[0.28, -0.03], [0.325, 0.0], [0.33, 0.08], [0.27, 0.17], [0.15, 0.225], [0.01, 0.24]], { n: 32, m: 12, sz: 0.93 }); kh.add(cp.geo, LEA, {}, 'soft'); for (let q = 0; q < 6; q++) for (let i = 0; i < 5; i++) kh.add(LUMP[1], '#ffdca0', cp.at((q / 6) * TAU + 0.26, 0.09 + i * 0.028, 0.004, 0.0075), 'soft');
    kh.add(cp.band(-0.005, 0.05, 0.016), LEA2, {}, 'soft'); for (const s of [-1, 1]) within(kh, orient([s * 0.128, 0.035, 0.292], [s * 0.3, 0.12, 1]), () => { kh.add(G.cyl(0.108, 0.115, 0.075, 20), BR, { r: [PI / 2, 0, 0] }, 'metal'); kh.add(G.tor(0.1, 0.021, 20, 7), '#ffd06a', { p: [0, 0, 0.04] }, 'metal'); kh.add(G.sph(1, 16, 8), (x, y) => _c1.set('#1c7fd0').lerp(new THREE.Color('#9ff0ff'), smooth(-0.6, 0.9, y + x * 0.4)), { p: [0, 0, 0.026], s: [0.088, 0.088, 0.038] }, 'gloss'); kh.add(G.sph(1, 8, 6), hi, { p: [-0.032, 0.038, 0.054], s: [0.022, 0.014, 0.006] }, 'gloss'); for (let i = 0; i < 6; i++) kh.add(LUMP[1], '#a86a10', { p: [cos(i * 1.047) * 0.118, sin(i * 1.047) * 0.118, 0.01], s: 0.012 }, 'metal'); });
    kh.add(G.cap(0.02, 0.05, 8), BR, { p: [0, 0.035, 0.325], r: [0, 0, PI / 2] }, 'metal'); });
  // springy antenna with a gear on top
  const a0 = R.j(head, [-0.1, 0.62, -0.03]), a1 = R.j(a0, [0, 0.12, 0], true), ka = R.kit(a0, { axis: 1, sgn: 1, js: [a0, a1], s: [-1, 0.12], h: 0.1 });
  ka.add(G.cyl(0.05, 0.07, 0.05, 14), BR, { p: [0, 0.0, 0] }, 'metal'); ka.add(G.tube(Array.from({ length: 41 }, (_, i) => [sin(i * 0.9) * 0.034, i * 0.0058, cos(i * 0.9) * 0.034]), 0.009, 90, 4), '#dfe7f7', {}, 'metal'); within(ka, orient([0, 0.315, 0], [0, 0, 1]), () => gear(ka, 0.095, 0.035, 9, BR, '#ff5a3c')); a0.rotation.set(-0.1, 0, 0.18);
  // moustache!
  const mu = R.j(head, [0, 0.1, 0.27]), kmu = R.kit(mu); for (const s of [-1, 1]) { kmu.add(lock([[s * 0.0, 0.015, 0.05], [s * 0.1, 0.02, 0.085], [s * 0.23, -0.045, 0.045], [s * 0.36, -0.03, -0.03], [s * 0.43, 0.065, -0.06], [s * 0.385, 0.13, -0.045]], 0.085, 10, 16, 0.2), GIN, {}, 'soft'); kmu.add(lock([[s * 0.0, -0.01, 0.05], [s * 0.09, -0.035, 0.08], [s * 0.2, -0.115, 0.05], [s * 0.3, -0.12, -0.01], [s * 0.35, -0.07, -0.03]], 0.062, 9, 12), GIN2, {}, 'soft'); kmu.add(lock([[s * 0.02, 0.05, 0.06], [s * 0.1, 0.07, 0.085], [s * 0.21, 0.02, 0.06], [s * 0.31, 0.01, 0.0]], 0.034, 6, 8), '#ff9a3d', {}, 'soft'); }
  R.finish({ y: 1.0, r: 1.5 });
  const update = npc({ root, spine, head, F, L: AL, R: AR, seed: 7.7, hop: 0.16, restL: [0.25, -0.5, 0.5, -1.15], restR: [-0.35, 0, 0.3, -0.85], lags: [new Lag(a0, { k: 150, c: 5, gx: -0.9, gz: 1.6, max: 0.45 }), new Lag(a1, { k: 110, c: 3.6, gx: -1.4, gz: 2.4, max: 0.7 })], extra(dt, t, w) { mu.rotation.set(0.12 * w.open, 0, 0.05 * sin(t * 13) * w.open + 0.02 * sin(t * 1.9)); mu.position.y = 0.1 + 0.018 * w.open; mu.scale.set(1 + 0.05 * w.open, 1, 1); } });
  update(0.016, 0, {});
  return { group: g, update, height: 1.95, head, hands: [AL.hand, AR.hand], portrait: { target: V(0, 1.32, 0.15), dist: 2.7 } };
}
function gear(k, r, d, n, col, hub = '#8a4a12') { k.add(G.cyl(r * 0.8, r * 0.8, d, n * 2), col, { r: [PI / 2, 0, 0] }, 'metal'); for (let i = 0; i < n; i++) { const a = (i / n) * TAU; k.add(G.cyl(r * 0.13, r * 0.2, r * 0.36, 4), col, { p: [-sin(a) * r * 0.9, cos(a) * r * 0.9, 0], r: [0, 0, a], s: [1, 1, d / (r * 0.4)] }, 'metal'); } k.add(G.tor(r * 0.5, r * 0.09, 14, 5), shade(col, 0.1).getStyle(), { p: [0, 0, d / 2] }, 'metal'); k.add(G.sph(1, 10, 6), hub, { p: [0, 0, 0], s: [r * 0.26, r * 0.26, d * 0.8] }, 'metal'); }

// ═════════════════════════ REINDEER ═════════════════════════
export function makeReindeer({ nose = '#ff4a5e', seed = 1, scarf = '#d3142c' } = {}) {
  const R = new Rig(), g = R.group, B1 = '#a8683c', B2 = '#7a4526', CR = '#ffe6c8', ANT = '#e8c596';
  const root = R.j(null), body = R.j(root, [0, 1.02, 0]), k = R.kit(body);
  k.add(sweep([[0, 0.06, -0.72], [0, 0.03, -0.5], [0, -0.01, -0.15], [0, 0.02, 0.25], [0, 0.07, 0.52], [0, 0.1, 0.68]], (t) => 0.31 * Math.pow(sin(PI * (0.1 + 0.8 * t)), 0.55) * (1 + 0.06 * cos(t * 9)), 18, 18), (x, y, z, nx, ny) => _c1.set(B1).lerp(new THREE.Color(CR), 0.85 * smooth(-0.1, -0.27, y)).lerp(new THREE.Color(B2), 0.55 * smooth(0.2, 0.33, y)), {}, 'soft');
  fluff(k, { p: [0, -0.02, 0.56], r: [0.17, 0.24, 0.15], n: 26, s: 0.085, col: CR, col2: '#f2cfa4', cond: (x, y, z) => z > -0.2 }); fluff(k, { p: [0, 0.14, -0.74], r: [0.06, 0.07, 0.06], n: 10, s: 0.065, col: '#fff', col2: CR });
  for (let i = 0; i < 9; i++) { const a = noise(i, seed) * 2.4 - 1.2, z = -0.5 + noise(i, seed + 3) * 0.65; k.add(G.sph(1, 8, 5), CR, orient([sin(a) * 0.3, 0.02 + cos(a) * 0.3, z], [sin(a), cos(a), 0], [0.035, 0.028, 0.01]), 'soft'); }
  // harness: red saddle cloth, gold straps with bells
  k.add(sweep([[0, 0.02, -0.16], [0, 0.02, 0.02], [0, 0.02, 0.2]], () => 0.325, 22, 6), (x, y) => _c1.set(scarf), {}, 'soft');
  for (const z of [-0.165, 0.205]) k.add(G.tor(0.326, 0.024, 26, 7), GOLD, { p: [0, 0.018, z] }, 'soft'); k.add(G.tor(0.29, 0.03, 26, 7), scarf, { p: [0, 0.03, 0.44], r: [-0.3, 0, 0] }, 'soft');
  for (const s of [-1, 1]) { flake(k, orient([s * 0.325, 0.03, 0.02], [s, 0.05, 0], 0.1), '#ffe9b8', 'soft', 0.09); k.add(G.tube([[s * 0.3, 0.0, 0.42], [s * 0.36, -0.02, 0.05], [s * 0.34, 0.0, -0.4], [s * 0.2, 0.04, -0.72]], 0.02, 18, 6), '#7a2a16', {}, 'soft'); }
  for (let i = 0; i < 7; i++) { const a = PI + (i - 3) * 0.42; bell(k, [sin(a) * 0.32, 0.0 + cos(a) * 0.31, 0.5 + abs(cos(a)) * 0.075], 0.042); }
  const legs = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([s, f]) => { const h = R.j(body, [s * 0.165, -0.1, f > 0 ? 0.42 : -0.46]), kn = R.j(h, [0, -0.43, 0], true), kl = R.kit(h, { axis: 1, sgn: -1, js: [h, kn], s: [-1, 0.43], h: 0.09 });
    kl.add(sweep([[0, 0.1, 0], [0, -0.12, 0], [0, -0.42, f > 0 ? 0.01 : -0.03], [0, -0.66, 0], [0, -0.8, 0.01]], (t) => (t < 0.1 ? 0.1 : lerp(0.125, 0.058, smooth(0.08, 0.5, t))) + 0.012 * smooth(0.75, 1, t), 10, 14), gradY(B2, B1, -0.7, -0.2), {}, 'soft');
    fur(kl, { p: [0, -0.72, 0.005], rx: 0.055, r: 0.033, n: 7, rows: 1, col: CR, lod: 1, seed: 3 }); kl.add(G.sph(1, 10, 7), '#3c2018', { p: [0, -0.862, 0.03], s: [0.078, 0.06, 0.1] }, 'soft'); return { h, kn, f, s }; });
  // neck + head
  const neck = R.j(body, [0, 0.12, 0.5]), kn = R.kit(neck); kn.add(sweep([[0, -0.1, -0.06], [0, 0.12, 0.05], [0, 0.34, 0.14], [0, 0.52, 0.18]], (t) => lerp(0.2, 0.128, t), 14, 10), B1, {}, 'soft'); fluff(kn, { p: [0, 0.1, 0.1], r: [0.13, 0.2, 0.12], n: 18, s: 0.07, col: CR, col2: '#f2cfa4', cond: (x, y, z) => z > 0 });
  kn.add(G.tor(0.158, 0.04, 22, 8), scarf, { p: [0, 0.3, 0.13], r: [PI / 2 - 0.35, 0, 0] }, 'soft'); bell(kn, [0, 0.21, 0.31], 0.066);
  const head = R.j(neck, [0, 0.54, 0.17]), kh = R.kit(head), HC = { c: [0, 0.1, 0.06], r: [0.215, 0.205, 0.225] };
  kh.add(G.sph(1, 22, 16), B1, { p: HC.c, s: HC.r }, 'soft'); kh.add(G.sph(1, 18, 13), CR, { p: [0, 0.015, 0.265], s: [0.145, 0.115, 0.165] }, 'soft'); kh.add(G.sph(1, 14, 10), nose, { p: [0, 0.075, 0.405], s: [0.07, 0.055, 0.05] }, 'gloss'); kh.add(G.sph(1, 6, 5), hi, { p: [-0.022, 0.1, 0.446], s: [0.015, 0.011, 0.006] }, 'gloss');
  kh.add(G.tube([[-0.075, 0.005, 0.385], [-0.035, -0.035, 0.413], [0, -0.028, 0.424], [0.035, -0.035, 0.413], [0.075, 0.005, 0.385]], 0.008, 12, 5), '#6a3420', {}, 'soft'); for (const s of [-1, 1]) kh.add(G.sph(1, 10, 7), '#ff9a86', { p: [s * 0.145, 0.03, 0.205], s: [0.045, 0.034, 0.03] }, 'soft');
  fluff(kh, { p: [0, 0.27, 0.12], r: [0.06, 0.05, 0.07], n: 9, s: 0.055, col: CR, col2: '#e8bd8a' });
  const F = face(R, head, kh, { ...HC, ex: 0.112, ey: 0.135, ew: 0.044, eh: 0.062, iris: '#6a3a14', lash: true });
  for (const s of [-1, 1]) { // antlers with ornaments
    kh.add(sweep([[s * 0.075, 0.27, 0.03], [s * 0.15, 0.4, -0.02], [s * 0.29, 0.5, -0.04], [s * 0.36, 0.64, 0.02], [s * 0.34, 0.76, 0.08]], (t) => 0.038 * (1 - 0.55 * t), 8, 16), ANT, {}, 'soft'); for (const p of [[[0.13, 0.37, 0], [0.13, 0.45, 0.1], [0.12, 0.53, 0.15]], [[0.26, 0.48, -0.04], [0.23, 0.6, -0.05], [0.23, 0.7, -0.02]], [[0.35, 0.6, 0.0], [0.44, 0.65, -0.02], [0.48, 0.73, 0]]]) kh.add(sweep(p.map((q) => [s * q[0], q[1], q[2]]), (t) => 0.026 * (1 - 0.5 * t), 7, 7), ANT, {}, 'soft');
    for (const [x, y, z, c] of [[0.3, 0.42, -0.03, '#ff3348'], [0.45, 0.57, -0.02, '#22c07a'], [0.13, 0.36, 0.09, '#ffc23d']]) { kh.add(G.sph(0.04, 10, 8), c, { p: [s * x, y, z] }, 'gloss'); kh.add(G.cyl(0.012, 0.014, 0.022, 6), GOLD, { p: [s * x, y + 0.043, z] }, 'metal'); } }
  const ears = [-1, 1].map((s) => { const e = R.j(head, [s * 0.18, 0.18, 0.0]), q = R.kit(e); q.add(sweep([[0, 0, 0], [s * 0.1, 0.02, -0.01], [s * 0.22, -0.02, -0.02]], (t) => 0.055 * Math.pow(sin(PI * (0.15 + 0.82 * t)), 0.7), 9, 8), B1, M4().makeScale(1, 1, 0.7), 'soft'); q.add(G.sph(1, 8, 6), '#ffb6a0', { p: [s * 0.115, 0.012, 0.025], s: [0.065, 0.028, 0.014] }, 'soft'); return e; });
  R.finish({ y: 1.2, r: 1.9 });
  let ph = seed * 1.7, A = 0, fl = 0; const lg = ears.map((e, i) => new Lag(e, { k: 120, c: 6, gx: 1, gz: i ? -1 : 1, max: 0.6 }));
  function update(dt, t, st = {}) {
    dt = Math.min(dt, 0.1); const v = st.speed || 0; A = damp(A, smooth(0.05, 5, v), 6, dt); fl = damp(fl, st.fly ? 1 : 0, 4, dt); ph += dt * TAU * Math.min(2.3, 0.95 + v * 0.1) * (v > 0.05 ? 1 : 0) * (1 - fl * 0.35); const s = sin(ph), id = 1 - A;
    legs.forEach((L) => { const p = ph + (L.f > 0 ? 0 : PI * 0.95) + (L.s > 0 ? 0.55 : 0), S = sin(p), C = cos(p); L.h.rotation.x = -S * lerp(0.75, 0.6, fl) * A - (L.f > 0 ? 0.12 : -0.12) * A; L.kn.rotation.x = (Math.max(0, C) * 1.25 + 0.1) * A + (L.f < 0 ? 0 : 0) + fl * 0.35; });
    if (id > 0.01) { const paw = smooth(0.75, 1, sin(t * 0.9 + seed * 2)) * id; legs[0].h.rotation.x -= paw * (0.35 + 0.15 * sin(t * 7)); legs[0].kn.rotation.x += paw * 0.9; }
    body.position.y = 1.02 + A * (0.07 * sin(ph * 1 + 1.1) + 0.02) + 0.006 * sin(t * 2 + seed); body.rotation.x = A * 0.1 * sin(ph + 0.3) - fl * 0.05; body.scale.z = 1 + A * 0.03 * s; root.position.y = fl * 0.06 * sin(t * 2.3 + seed);
    const [ly, lx] = lookAt(t, seed + 9); neck.rotation.set(A * (0.22 - 0.13 * sin(ph - 0.5)) + id * 0.05 * lx, id * 0.22 * ly, 0); head.rotation.set(-A * (0.16 - 0.1 * sin(ph - 0.9)) + id * 0.08 * lx + 0.02 * sin(t * 1.7), id * 0.32 * ly, 0.05 * sin(t * 1.1 + seed)); setFace(F, t, seed + 2, 0, 0); lg.forEach((l, i) => l.step(dt, A * 0.35 * cos(ph) + 0.1 * A, 0.3 * A * s + 0.25 * smooth(0.93, 1, sin(t * 2.1 + i + seed)) * sin(t * 30)));
  }
  update(0.016, 0, {});
  return { group: g, update, height: 2.35, head, portrait: { target: V(0, 1.8, 0.8), dist: 3.2 }, hitch: V(0, 1.02, -0.4) };
}

// ═════════════════════════ SLEIGH ═════════════════════════
const spiral = (c, r0, r1, a0, a1, n = 14) => Array.from({ length: n }, (_, i) => { const t = i / (n - 1), a = lerp(a0, a1, t), r = lerp(r0, r1, t); return [c[0], c[1] + sin(a) * r, c[2] + cos(a) * r]; });
export function makeSleigh() {
  const X = { life: false }, g = new THREE.Group(), body = new THREE.Group(), k = new Kit(X); g.add(body); const RED = '#d0142c', RD = '#8f0a20', GO = '#ffb52e';
  // tub: closed thick shell made of U-shaped sections along z
  const Z = (s) => lerp(-1.32, 1.18, s), H = (s) => 0.98 + 0.42 * Math.pow(smooth(0.42, 0, s), 1.2) - 0.16 * Math.exp(-(((s - 0.56) / 0.14) ** 2)) + 0.28 * smooth(0.7, 1, s), FL = (s) => 0.4 + 0.75 * Math.pow(smooth(0.72, 1, s), 1.7) + 0.5 * Math.pow(smooth(0.2, 0, s), 1.8), WD = (s) => 0.62 * (0.72 + 0.28 * Math.pow(sin(PI * clamp(0.12 + s * 0.8)), 0.6)), ZB = (s, y) => Z(s) + 0.22 * smooth(0.65, 1, s) * (y - 0.5) - 0.22 * smooth(0.35, 0, s) * (y - 0.5);
  const U0 = (s, u, off) => { const a = u * PI / 2, h = H(s), f = Math.min(FL(s), h - 0.12) + off, w = WD(s) - off, C = Math.pow(abs(cos(a)), 0.5), S = Math.sign(u) * Math.pow(abs(sin(a)), 0.5), y = h - (h - f) * C; return V(S * w * (0.86 + 0.14 * smooth(0.4, 1.1, y)), y, ZB(s, y)); };
  const rg = []; for (let i = 0; i <= 30; i++) { const s = i / 30, r = []; for (let j = 0; j <= 18; j++) r.push(U0(s, -1 + j / 9, 0)); for (let j = 18; j >= 0; j--) r.push(U0(s, -1 + j / 9, 0.055)); rg.push(r); } k.add(gridGeo(rg), (x, y) => _c1.set(RD).lerp(new THREE.Color('#ec1f38'), smooth(0.4, 1.15, y)), {}, 'gloss');
  for (const u of [-1, 1]) k.add(G.tube(Array.from({ length: 22 }, (_, i) => U0(i / 21, u, 0.027)), 0.042, 60, 8), GO, {}, 'metal'); for (const s of [0, 1]) k.add(G.tube(Array.from({ length: 19 }, (_, j) => U0(s, -1 + j / 9, 0.027)), 0.042, 40, 8), GO, {}, 'metal');
  for (const d of [-1, 1]) { // side scrollwork
    const side = (s, u, o = 0.02) => { const p = U0(s, d * u, 0); p.x += d * o; return p.toArray(); }; k.add(G.tube(Array.from({ length: 16 }, (_, i) => side(lerp(0.06, 0.94, i / 15), 0.42)), 0.018, 40, 6), GO, {}, 'metal');
    for (const [s, dir, r] of [[0.2, 1, 0.17], [0.46, -1, 0.13], [0.72, 1, 0.12], [0.36, 1, 0.1]]) { const c = U0(s, d * 0.72, 0), w = (p) => { const q = [0, p[1], p[2]]; q[0] = d * (WD(s) * (0.86 + 0.14 * smooth(0.4, 1.1, p[1])) + 0.012); return q; }; k.add(sweep(spiral([0, c.y, c.z], r, 0.02, dir > 0 ? 0.3 : PI - 0.3, dir * (TAU * 1.35) + 0.3, 18).map(w), (t) => 0.024 * (1 - 0.45 * t), 6, 32), GO, {}, 'metal'); k.add(G.sph(0.034, 10, 7), GO, { p: w([0, c.y, c.z]) }, 'metal'); }
    flake(k, orient([d * (WD(0.58) + 0.0), 0.68, Z(0.58)], [d, -0.05, 0], 0.13), '#fff0cc', 'soft', 0.09);
    for (let i = 0; i < 9; i++) k.add(LUMP[1], '#fff3d8', { p: side(lerp(0.12, 0.9, i / 8), 0.3, 0.012), s: 0.02 }, 'soft');
    // runner: long gold ski ending in a scroll
    const x = d * 0.5; k.add(sweep([[x, 0.2, -1.5], [x, 0.075, -1.36], [x, 0.045, -1.0], [x, 0.045, 0], [x, 0.045, 0.95], [x, 0.1, 1.25], [x, 0.28, 1.5], [x, 0.5, 1.56], [x, 0.66, 1.44], [x, 0.66, 1.27], [x, 0.55, 1.22], [x, 0.5, 1.31], [x, 0.55, 1.36]], (t) => 0.045 * (1 - 0.35 * smooth(0.75, 1, t)), 9, 64), GO, {}, 'metal');
    for (const z of [-0.85, -0.05, 0.72]) { k.add(sweep([[x, 0.06, z], [x * 1.08, 0.22, z + 0.05], [x * 0.92, 0.36, z - 0.02], [x * 0.8, 0.46, z]], (t) => 0.036 - 0.01 * sin(PI * t), 7, 10), GO, {}, 'metal'); k.add(G.sph(0.052, 10, 7), RED, { p: [x * 1.05, 0.22, z + 0.05] }, 'gloss'); } k.add(G.tube([[x, 0.2, -1.0], [x, 0.24, -0.4], [x, 0.2, 0.3], [x, 0.24, 0.8]], 0.016, 20, 5), GO, {}, 'metal'); }
  k.add(G.cyl(0.026, 0.026, 1.0, 8), GO, { p: [0, 0.22, 0.72], r: [0, 0, PI / 2] }, 'metal'); k.add(G.cyl(0.026, 0.026, 1.0, 8), GO, { p: [0, 0.22, -0.85], r: [0, 0, PI / 2] }, 'metal');
  // tufted seat
  k.add(G.box(1.02, 0.2, 0.5, 0.08), '#5c22b8', { p: [0, 0.68, 0.0] }, 'soft'); k.add(G.box(1.02, 0.16, 0.12, 0.05), '#4a189c', { p: [0, 0.55, 0.22] }, 'soft'); k.add(G.box(1.06, 0.62, 0.16, 0.08), '#6a2bd0', { p: [0, 0.98, -0.31], r: [-0.12, 0, 0] }, 'soft'); for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) k.add(G.sph(0.022, 8, 6), GO, { p: [(i - 2) * 0.2 + (j ? 0 : 0), 0.9 + j * 0.2, -0.225 - j * 0.022] }, 'metal'); fur(k, { p: [0, 1.28, -0.35], rx: 0.54, rz: 0.02, a0: -PI / 2, a1: PI / 2, r: 0.07, n: 15, rows: 2, lod: 1, seed: 6 });
  // sack & gifts
  const sk = rev([[0.1, 0.5], [0.42, 0.52], [0.5, 0.74], [0.5, 1.0], [0.44, 1.26], [0.3, 1.47], [0.16, 1.56], [0.13, 1.62], [0.2, 1.72], [0.23, 1.78], [0.1, 1.72]], { n: 36, m: 22, sz: 0.76, mod: (a, y) => 1 + 0.03 * cos(a * 7 + y * 3) + 0.05 * smooth(1.35, 1.6, y) * cos(a * 12) }); within(k, M4().makeTranslation(0, 0, -0.84), () => { k.add(sk.geo, gradY('#0a6b45', '#19c07c', 0.5, 1.6), {}, 'soft'); k.add(G.tor(0.15, 0.03, 18, 7), GO, { p: [0, 1.6, 0], r: [PI / 2, 0, 0], s: [1, 0.8, 1] }, 'soft'); bow(k, orient([0, 1.58, 0.14], [0, 0.2, 1]), GO, 0.11, 'soft'); for (const [a, y] of [[0, 1.02], [2.2, 1.1], [-2.2, 1.1], [PI, 1.02], [1.2, 1.2], [-1.2, 1.2]]) k.add(G.star(0.085, 0.04, 0.012), '#ffd45a', sk.at(a, y, 0.006), 'soft'); const p = sk.pt(0.5, 0.86); });
  gift(k, [0.42, 1.22, -0.98], [0.15, 0.5, -0.25], [0.3, 0.3, 0.3], '#2f8fff', '#ffffff', 'soft'); gift(k, [-0.42, 1.24, -0.92], [0.1, -0.4, 0.3], [0.28, 0.36, 0.28], '#ff4f8a', '#ffd45a', 'soft'); gift(k, [-0.36, 0.56, 0.62], [0, 0.5, 0], [0.24, 0.2, 0.24], '#ffb52e', '#d3142c', 'soft');
  // candy cane
  k.add(sweep([[0.22, 1.2, -1.12], [0.26, 1.66, -1.16], [0.3, 1.88, -1.14], [0.38, 1.94, -1.12], [0.46, 1.86, -1.1]], () => 0.035, 8, 24), (x, y) => _c1.set(sin(y * 48 + x * 30) > 0 ? '#ff2f45' : '#ffffff'), {}, 'gloss');
  // lantern on a curled pole at the front
  k.add(sweep([[0.42, 1.02, 0.98], [0.44, 1.35, 1.12], [0.44, 1.62, 1.2], [0.44, 1.74, 1.36], [0.44, 1.66, 1.48]], (t) => 0.024, 7, 18), GO, {}, 'metal'); body.add(k.build());
  const lan = new THREE.Group(); lan.position.set(0.44, 1.66, 1.48); body.add(lan); const kl = new Kit(X); kl.add(G.tor(0.028, 0.008, 10, 5), GO, { p: [0, -0.02, 0] }, 'metal'); kl.add(G.cone(0.1, 0.09, 8), GO, { p: [0, -0.08, 0] }, 'metal'); kl.add(G.cyl(0.085, 0.07, 0.035, 8), GO, { p: [0, -0.31, 0] }, 'metal'); for (let i = 0; i < 4; i++) kl.add(G.cyl(0.008, 0.008, 0.19, 5), GO, { p: [cos(i * PI / 2 + PI / 4) * 0.075, -0.21, sin(i * PI / 2 + PI / 4) * 0.075] }, 'metal'); kl.add(G.sph(1, 12, 10), '#ffa838', { p: [0, -0.21, 0], s: [0.058, 0.082, 0.058] }, 'glow'); lan.add(kl.build());
  let ls = new Spring(40, 2.2); const seat = V(0, 0.8, 0.02);
  function update(dt, t, st = {}) { const v = st.speed || 0, f = st.fly ? 1 : 0, a = smooth(0, 5, v); body.position.y = a * 0.012 * abs(sin(t * 13)) * (1 - f) + f * 0.05 * sin(t * 1.9); body.rotation.set(a * 0.008 * sin(t * 11) + f * -0.04 + f * 0.02 * sin(t * 1.6), 0, a * 0.008 * sin(t * 7.3) + f * 0.03 * sin(t * 1.3)); lan.rotation.set(ls.step(0.35 * a + 0.12 * sin(t * 2.4) * (0.3 + a), dt), 0, 0.08 * sin(t * 1.9)); }
  update(0.016, 0, {});
  return { group: g, update, height: 1.95, seat, body, lantern: lan };
}
export function makeSleighTeam(nPairs = 2) {
  const g = new THREE.Group(), S = makeSleigh(), noses = ['#ff5a6a', '#4a2a24', '#ff9a3d', '#5a2f3a', '#e85aa0', '#3f2620'], cl = ['#d3142c', '#0f9d63', '#6a2bd0', '#2f7fe0']; g.add(S.group); const deer = [], k = new Kit({ life: false }), z0 = 3.35, gap = 2.45;
  for (let i = 0; i < nPairs; i++) for (const s of [-1, 1]) { const n = deer.length, D = makeReindeer({ nose: noses[n % 6], seed: n * 2.3 + 1, scarf: cl[n % 4] }); D.group.position.set(s * 0.62, 0, z0 + i * gap); g.add(D.group); deer.push(D); }
  const zE = z0 + (nPairs - 1) * gap; k.add(G.tube([[0, 0.3, 1.0], [0, 0.55, 1.7], [0, 0.78, 2.4], [0, 0.82, zE + 0.2]], 0.035, 30, 7), '#a5672f', {}, 'soft'); k.add(G.sph(0.07, 12, 8), GOLD, { p: [0, 0.82, zE + 0.24] }, 'metal');
  for (let i = 0; i < nPairs; i++) { const z = z0 + i * gap; k.add(sweep([[-0.62, 0.9, z - 0.72], [-0.25, 0.8, z - 0.8], [0, 0.78, z - 0.82], [0.25, 0.8, z - 0.8], [0.62, 0.9, z - 0.72]], () => 0.03, 7, 16), GOLD, {}, 'metal'); k.add(G.tor(0.05, 0.016, 12, 6), GOLD, { p: [0, 0.79, z - 0.82] }, 'metal'); }
  for (const s of [-1, 1]) { const pts = [[s * 0.16, 1.18, 0.55], [s * 0.3, 1.12, 1.35]]; for (let i = 0; i < nPairs; i++) { const z = z0 + i * gap; pts.push([s * 0.26, 0.98, z - 1.1], [s * 0.22, 1.18, z - 0.2], [s * 0.3, 1.3, z + 0.42]); } k.add(G.tube(pts, 0.016, 60, 5), '#8a2a18', {}, 'soft'); const cv = new THREE.CatmullRomCurve3(pts.map((p) => V(...p))); for (let i = 2; i < 6 + nPairs * 6; i++) { const p = cv.getPoint(i / (6 + nPairs * 6)); p.y -= 0.035; if (i % 2) k.add(G.sph(0.03, 8, 6), ['#ffcf5a', '#ff5a6a', '#5ad0ff', '#7dff9a'][i % 4], { p: p.toArray() }, 'twinkle'); else bell(k, p.toArray(), 0.034); } }
  const reins = k.build(); g.add(reins); const all = { group: g, seat: S.seat, sleigh: S, deer, height: 2.35, length: zE + 1.15 + 1.5 };
  all.update = (dt, t, st = {}) => { S.update(dt, t, st); deer.forEach((d) => d.update(dt, t, st)); reins.position.y = 0.012 * sin(t * 9) * smooth(0, 5, st.speed || 0); if (st.fly) deer.forEach((d, i) => { d.group.position.y = 0.05 * sin(t * 1.7 + i); }); };
  all.update(0.016, 0, {}); return all;
}

// ═════════════════════════ PENGUIN ═════════════════════════
export function makePenguin({ scarf = '#ff3b4e', seed = 1 } = {}) {
  const R = new Rig({ life: true }), g = R.group, NA = '#24397a', NA2 = '#3f63b8', WH = '#ffffff', OR = '#ff9a1f';
  const root = R.j(null), body = R.j(root, [0, 0.08, 0]), k = R.kit(body), c = rev([[0.05, 0.0], [0.24, 0.02], [0.32, 0.14], [0.325, 0.28], [0.275, 0.44], [0.21, 0.55], [0.12, 0.62]], { n: 40, m: 18, sz: 0.95 });
  k.add(c.geo, (x, y, z) => { const a = Math.atan2(x, z), e = smooth(1.02, 0.92, abs(a) * (1 + 0.6 * Math.pow(abs(y - 0.24) * 2.6, 2.2))); return _c1.set(NA).lerp(new THREE.Color(WH), z > 0 ? e : 0); }, {}, 'soft');
  k.add(sweep([[0, 0.1, -0.24], [0, 0.07, -0.36], [0, 0.09, -0.46]], (t) => 0.1 * (1 - 0.8 * t), 8, 6), NA, M4().makeScale(1, 0.8, 1), 'soft');
  const feet = [-1, 1].map((s) => { const f = R.j(root, [s * 0.13, 0.09, 0.05]), q = R.kit(f); q.add(G.sph(1, 12, 8), OR, { p: [0, -0.055, 0.09], s: [0.095, 0.035, 0.12] }, 'soft'); for (const d of [-1, 0, 1]) q.add(G.sph(1, 8, 6), '#ffb04a', { p: [d * 0.055, -0.056, 0.185 - abs(d) * 0.02], s: [0.036, 0.034, 0.05] }, 'soft'); q.add(G.cyl(0.045, 0.05, 0.09, 8), OR, { p: [0, -0.01, 0.0] }, 'soft'); return f; });
  const wings = [-1, 1].map((s) => { const w = R.j(body, [s * 0.235, 0.45, 0]), q = R.kit(w); q.add(sweep([[0, 0.02, 0], [s * 0.05, -0.12, 0.01], [s * 0.07, -0.26, 0.03], [s * 0.05, -0.37, 0.07]], (t) => 0.1 * Math.pow(sin(PI * (0.16 + 0.78 * t)), 0.7), 10, 10), (x, y) => _c1.set(NA2).lerp(new THREE.Color(NA), smooth(-0.35, -0.05, y)), M4().makeScale(0.55, 1, 1), 'soft'); return w; });
  const head = R.j(body, [0, 0.56, 0]), kh = R.kit(head), HC = { c: [0, 0.16, 0.01], r: [0.265, 0.24, 0.245] };
  kh.add(G.sph(1, 34, 26), (x, y, z) => { const d = Math.min(Math.hypot((abs(x) - 0.36) * 1.15, y - 0.06), Math.hypot(x * 0.75, y + 0.42)); return _c1.set(NA).lerp(new THREE.Color(WH), z > 0 ? smooth(0.56, 0.49, d) : 0).lerp(new THREE.Color('#ff8f9c'), z > 0 ? 0.75 * smooth(0.24, 0.05, Math.hypot(abs(x) - 0.66, y + 0.26)) : 0); }, { p: HC.c, s: HC.r }, 'soft');
  const F = face(R, head, kh, { ...HC, ex: 0.102, ey: 0.185, ew: 0.042, eh: 0.058, iris: '#3a6cff' });
  kh.add(sweep([[0, 0.125, 0.2], [0, 0.125, 0.29], [0, 0.105, 0.355]], (t) => 0.06 * Math.pow(1 - t * 0.92, 0.8), 10, 8), OR, M4().makeScale(1.25, 1, 1), 'soft'); const jaw = R.j(head, [0, 0.1, 0.22]), kj = R.kit(jaw); kj.add(G.sph(1, 10, 7), '#f07a10', { p: [0, -0.012, 0.055], s: [0.052, 0.018, 0.065] }, 'soft');
  for (const [a, h] of [[-0.45, 0.1], [0, 0.14], [0.45, 0.1]]) kh.add(lock([[a * 0.05, 0.38, 0.0], [a * 0.12, 0.38 + h * 0.6, -0.01], [a * 0.24, 0.38 + h, 0.03]], 0.026), NA2, {}, 'soft');
  // knitted scarf
  const ks = R.kit(body), sc2 = shade(scarf, 0.22).getStyle(); paint(ks, G.tube(Array.from({ length: 20 }, (_, i) => { const a = (i / 20) * TAU; return [sin(a) * 0.205, 0.535 - 0.02 * cos(a), cos(a) * 0.195]; }), 0.056, 40, 9, true), (x, y, z) => (Math.floor((Math.atan2(x, z) / TAU + 0.5) * 20) % 4 === 0 ? sc2 : scarf), {}, 'soft'); ks.add(G.sph(1, 10, 8), scarf, { p: [0.13, 0.5, 0.18], s: [0.06, 0.055, 0.05] }, 'soft');
  const s0 = R.j(body, [0.14, 0.48, 0.21]), s1 = R.j(s0, [0, -0.11, 0], true), kq = R.kit(s0, { axis: 1, sgn: -1, js: [s0, s1], s: [-1, 0.11], h: 0.07 }), rg = []; for (let i = 0; i <= 9; i++) rg.push(Array.from({ length: 10 }, (_, j) => { const a = (j / 10) * TAU; return V(Math.sign(cos(a)) * Math.pow(abs(cos(a)), 0.5) * lerp(0.036, 0.055, i / 9), -i * 0.026, sin(a) * 0.02 + 0.018 * i / 9 + 0.03 * sin(i * 0.35)); })); paint(kq, gridGeo(rg), (x, y) => (Math.floor(-y / 0.026) % 4 === 2 ? sc2 : scarf), {}, 'soft'); for (let i = 0; i < 4; i++) kq.add(G.cap(0.01, 0.03, 5), i % 2 ? sc2 : scarf, { p: [(i - 1.5) * 0.026, -0.255, 0.035] }, 'soft');
  R.finish({ y: 0.5, r: 0.95 });
  let ph = seed, sl = 0, A = 0; const lg = [new Lag(s0, { k: 80, c: 6, gx: 1, gz: 0.8, max: 0.7 }), new Lag(s1, { k: 60, c: 5, gx: 1, gz: 1, max: 0.8 })];
  function update(dt, t, st = {}) {
    dt = Math.min(dt, 0.1); const v = st.speed || 0; sl = damp(sl, typeof st.slide === 'number' ? st.slide : st.slide ? 1 : 0, 7, dt); A = damp(A, smooth(0, 0.8, v), 8, dt); const w = A * (1 - sl), id = (1 - A) * (1 - sl); ph += dt * TAU * (1.1 + v * 0.35) * (v > 0.02 ? 1 : 0); const s = sin(ph), [ly, lx] = lookAt(t, seed + 3), hop = id * Math.max(0, sin(t * 7)) * smooth(0.7, 0.8, sin(t * 0.6 + seed)) * 0.09;
    root.rotation.set(sl * (PI / 2 - 0.08) , 0, s * 0.2 * w + sl * 0.06 * sin(t * 3)); root.position.set(0, sl * 0.29 + hop + abs(cos(ph)) * 0.03 * w, -sl * 0.35); const q = 0.012 * sin(t * 2.6 + seed) * id - 0.05 * sl; root.scale.set(1 - q * 0.5, 1 + q + 0.03 * abs(cos(ph)) * w, 1 - q * 0.5);
    body.rotation.set(0.05 * w, s * 0.16 * w, 0); feet.forEach((f, i) => { const d = i ? 1 : -1, l = Math.max(0, d * s) * w; f.position.y = 0.09 + l * 0.07; f.position.z = 0.05 + d * cos(ph) * 0.07 * w - 0.04 * sl; f.rotation.set(-l * 0.5 + sl * (1.35 + 0.25 * sin(t * 9 + i * 2)), d * 0.2, 0); f.position.y += sl * 0.0; });
    wings.forEach((o, i) => { const d = i ? 1 : -1; o.rotation.set(sl * 0.9, 0, d * (0.16 + 0.05 * sin(t * 2.6) + w * (0.65 + 0.2 * sin(ph * 2)) + sl * (0.55 + 0.12 * sin(t * 6)) + (hop > 0.001 ? 0.9 : 0))); }); head.rotation.set(-sl * 1.12 + id * 0.12 * lx - 0.05 * w, id * 0.5 * ly - s * 0.1 * w, -s * 0.12 * w + 0.05 * sin(t + seed)); jaw.rotation.x = 0.35 * Math.max(sl, hop * 9, 0.6 * smooth(0.96, 1, sin(t * 1.3 + seed)));
    setFace(F, t, seed, sl > 0.6 ? 1 : 0, 0); lg.forEach((l) => l.step(dt, 0.45 * w + 0.1 * sin(ph * 2) * w - hop * 5 - sl * 0.4, s * 0.35 * w)); }
  update(0.016, 0, {});
  return { group: g, update, height: 1.02, head, portrait: { target: V(0, 0.78, 0.1), dist: 1.8 } };
}

// ═════════════════════════ GOAT ═════════════════════════
export function makeGoat() {
  const R = new Rig(), g = R.group, W1 = '#fffaf2', W2 = '#e6e2f2', PK = '#ffb3ae';
  const root = R.j(null), body = R.j(root, [0, 0.36, 0]), k = R.kit(body); k.add(G.sph(1, 20, 14), W2, { p: [0, 0.04, -0.06], s: [0.21, 0.195, 0.28] }, 'soft'); fluff(k, { p: [0, 0.045, -0.06], r: [0.185, 0.165, 0.255], n: 80, s: 0.066, col: W1, col2: W2, seed: 2 });
  k.add(lock([[0, 0.14, -0.31], [0, 0.22, -0.37], [0, 0.29, -0.35]], 0.052), W1, {}, 'soft');
  const legs = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([s, f]) => { const h = R.j(body, [s * 0.115, -0.08, f > 0 ? 0.09 : -0.21]), q = R.kit(h); q.add(sweep([[0, 0.05, 0], [0, -0.1, 0], [0, -0.21, 0]], (t) => lerp(0.066, 0.045, t), 10, 8), W1, {}, 'soft'); q.add(G.cyl(0.048, 0.06, 0.07, 10), '#5a3a4a', { p: [0, -0.244, 0.005] }, 'soft'); fur(q, { p: [0, -0.19, 0], rx: 0.036, r: 0.028, n: 7, rows: 1, lod: 1 }); return { h, s, f }; });
  const neck = R.j(body, [0, 0.12, 0.16]), kn = R.kit(neck); kn.add(sweep([[0, -0.08, -0.04], [0, 0.04, 0.02], [0, 0.14, 0.05]], () => 0.105, 10, 6), W1, {}, 'soft'); const RED = '#e3202f';
  for (const [y, r] of [[0.045, 0.125], [0.095, 0.115]]) paint(kn, G.tube(Array.from({ length: 18 }, (_, i) => { const a = (i / 18) * TAU; return [sin(a) * r, y - 0.018 * cos(a), 0.03 + cos(a) * r]; }), 0.04, 36, 8, true), (x, Y, z) => (Math.floor((Math.atan2(x, z - 0.03) / TAU + 0.5) * 18) % 3 === 0 ? '#fff0dc' : RED), {}, 'soft'); kn.add(G.sph(1, 10, 8), RED, { p: [0.075, 0.03, 0.15], s: [0.05, 0.045, 0.04] }, 'soft');
  const s0 = R.j(neck, [0.085, 0.01, 0.17]), s1 = R.j(s0, [0, -0.1, 0], true), kq = R.kit(s0, { axis: 1, sgn: -1, js: [s0, s1], s: [-1, 0.1], h: 0.06 }), rg = []; for (let i = 0; i <= 9; i++) rg.push(Array.from({ length: 10 }, (_, j) => { const a = (j / 10) * TAU; return V(Math.sign(cos(a)) * Math.pow(abs(cos(a)), 0.5) * lerp(0.032, 0.05, i / 9), -i * 0.023, sin(a) * 0.017 + 0.01 * sin(i * 0.6)); })); paint(kq, gridGeo(rg), (x, y) => (Math.floor(-y / 0.023) % 3 === 1 ? '#fff0dc' : RED), {}, 'soft'); for (let i = 0; i < 4; i++) kq.add(G.cap(0.009, 0.026, 5), i % 2 ? '#fff0dc' : RED, { p: [(i - 1.5) * 0.024, -0.225, 0] }, 'soft');
  // big head
  const head = R.j(neck, [0, 0.13, 0.06]), kh = R.kit(head), HC = { c: [0, 0.13, 0.03], r: [0.185, 0.175, 0.18] }; kh.add(G.sph(1, 24, 18), W1, { p: HC.c, s: HC.r }, 'soft'); kh.add(G.sph(1, 18, 13), '#ffe6dc', { p: [0, 0.075, 0.185], s: [0.118, 0.088, 0.1] }, 'soft'); kh.add(G.sph(1, 12, 9), PK, { p: [0, 0.128, 0.268], s: [0.046, 0.03, 0.026] }, 'soft'); for (const s of [-1, 1]) { kh.add(LUMP[1], '#b8545c', { p: [s * 0.02, 0.122, 0.29], s: [0.0085, 0.012, 0.006] }, 'soft'); kh.add(G.sph(1, 10, 7), '#ff9aa0', { p: [s * 0.125, 0.07, 0.145], s: [0.036, 0.028, 0.025] }, 'soft'); }
  kh.add(G.tube([[-0.055, 0.07, 0.266], [0, 0.05, 0.284], [0.055, 0.07, 0.266]], 0.0055, 8, 4), '#9a4a50', {}, 'soft');
  const F = face(R, head, kh, { ...HC, ex: 0.095, ey: 0.17, ew: 0.036, eh: 0.05, iris: '#d9901c', brow: { col: '#d8cfe6', r: 0.012, w: 0.034, y: 0.25 } });
  fluff(kh, { p: [0, 0.29, 0.07], r: [0.075, 0.045, 0.07], n: 16, s: 0.05, col: W1, col2: W2 });
  for (const s of [-1, 1]) { kh.add(sweep([[s * 0.08, 0.27, 0.03], [s * 0.115, 0.38, 0.0], [s * 0.19, 0.45, -0.07], [s * 0.27, 0.43, -0.1], [s * 0.3, 0.36, -0.07]], (t) => 0.036 * (1 - 0.78 * t) * (1 + 0.1 * sin(t * 52)), 9, 26), GOLD, {}, 'metal'); }
  // wreath with baubles round the horns
  const wy = (a) => 0.292 - 0.02 * cos(a); fur(kh, { p: [0, 0, 0.02], rx: 0.13, rz: 0.115, r: 0.03, n: 15, rows: 2, lod: 1, col: '#1aa75c', col2: '#0b7a46', y: wy, seed: 4 }); const bc = ['#ff3348', '#ffc23d', '#3a8dff', '#b04dff']; for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU + 0.35; kh.add(G.sph(0.025, 10, 7), bc[i % 4], { p: [sin(a) * 0.158, wy(a) + 0.008, 0.02 + cos(a) * 0.143] }, 'gloss'); } bow(kh, orient([0, 0.27, 0.165], [0, 0, 1]), RED, 0.042, 'soft', false);
  const jaw = R.j(head, [0, 0.045, 0.14]), kj = R.kit(jaw); kj.add(G.sph(1, 14, 10), '#ffe6dc', { p: [0, -0.012, 0.045], s: [0.085, 0.045, 0.085] }, 'soft'); for (const [x, l] of [[-0.028, 0.085], [0.028, 0.085], [0, 0.125]]) kj.add(lock([[x, -0.035, 0.07], [x * 1.1, -0.05 - l * 0.5, 0.09], [x * 0.7, -0.05 - l, 0.1]], 0.03), x ? W2 : W1, {}, 'soft');
  // hay straw in the mouth
  kj.add(G.tube([[0.03, 0.03, 0.12], [0.1, 0.045, 0.15], [0.17, 0.03, 0.15]], 0.007, 8, 5), '#ffd45a', {}, 'soft'); kj.add(G.sph(1, 7, 5), '#ffe27a', { p: [0.185, 0.026, 0.15], s: [0.03, 0.016, 0.014] }, 'soft');
  const ears = [1, -1].map((s) => { const e = R.j(head, [s * 0.165, 0.19, 0.0]), q = R.kit(e); q.add(sweep([[0, 0, 0], [s * 0.08, -0.015, 0.0], [s * 0.17, -0.075, 0.01]], (t) => 0.046 * Math.pow(sin(PI * (0.16 + 0.8 * t)), 0.7), 9, 8), W1, {}, 'soft'); q.add(G.sph(1, 8, 6), PK, { p: [s * 0.095, -0.022, 0.03], r: [0, 0, -s * 0.4], s: [0.055, 0.024, 0.014] }, 'soft'); return e; });
  R.finish({ y: 0.55, r: 1 });
  let wt = 0, wc = 0, op = 0; const lg = ears.map((e, i) => new Lag(e, { k: 110, c: 5, gx: 0.3, gz: i ? -1 : 1, max: 0.9 })), ls = [new Lag(s0, { k: 80, c: 6, max: 0.7 }), new Lag(s1, { k: 60, c: 5, max: 0.8 })];
  function update(dt, t, st = {}) { dt = Math.min(dt, 0.1); wt = damp(wt, st.talk ? 1 : 0, 7, dt); wc = damp(wc, st.cheer ? 1 : 0, 6, dt); op = damp(op, Math.max(st.talk ? chat(t + 3) : 0, wc * 0.8), 22, dt);
    const iw = (1 - wt) * (1 - wc), ih = iw * smooth(0.72, 0.8, sin(t * 0.7 + 1)), T = t * 6.4, w = Math.max(wc, ih * 0.6), h = abs(sin(T)) * 0.26 * w, v = cos(T) * Math.sign(sin(T)) * w, sq = w * (0.1 * abs(sin(T)) - 0.07) + 0.01 * sin(t * 2.4); root.position.y = h; root.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5); root.rotation.set(-v * 0.16, wc * 0.7 * sin(T * 0.25), sin(T) * 0.06 * wc);
    legs.forEach((L) => { L.h.rotation.x = -L.f * abs(sin(T)) * 0.6 * w; L.h.rotation.z = 0; }); if (iw > 0.5) { legs[1].h.rotation.x -= 0.5 * smooth(0.8, 0.95, sin(t * 0.53 + 4)) * abs(sin(t * 6)); }
    const [ly, lx] = lookAt(t, 12); neck.rotation.set(-0.05 * v + 0.05 * wt * sin(t * 4.2), 0.2 * ly * iw, 0); head.rotation.set(-0.08 + 0.1 * lx * iw + wt * 0.07 * sin(t * 5.1) - 0.15 * wc, 0.35 * ly * iw + wt * 0.15 * sin(t * 1.9), 0.09 * sin(t * 0.9) * (1 - wc) + 0.2 * wc * sin(T * 0.5) + 0.06 * wt * sin(t * 2.6));
    const cw = iw * smooth(-0.35, 0.0, sin(t * 0.45)); jaw.position.set(0.02 * sin(t * 8.5) * cw, 0.045 - 0.012 * abs(cos(t * 8.5)) * cw, 0.14); jaw.rotation.set(op * 0.42, 0, 0.12 * sin(t * 8.5) * cw); setFace(F, t, 9.4, wc, op); lg.forEach((l, i) => l.step(dt, 0, -v * 1.1 + 0.4 * smooth(0.95, 1, sin(t * 1.7 + i * 2)) * sin(t * 28) - 0.1 * op)); ls.forEach((l) => l.step(dt, v * 0.8 + 0.04 * sin(t * 1.5), 0.2 * sin(T * 0.5) * wc)); }
  update(0.016, 0, {});
  return { group: g, update, height: 1.05, head, portrait: { target: V(0, 0.8, 0.3), dist: 1.7 } };
}

// ═════════════════════════ TOY SOLDIER ═════════════════════════
export function makeToySoldier({ coat = '#2563e0' } = {}) {
  const R = new Rig({ life: true }), g = R.group, SK = '#ffcfa8', RED = '#e3202f', WH = '#fff8ee'; const root = R.j(null), body = R.j(root, [0, 0.58, 0]), k = R.kit(body);
  const c = rev([[0.05, -0.06], [0.265, -0.06], [0.275, -0.02], [0.23, 0.12], [0.235, 0.28], [0.262, 0.42], [0.235, 0.52], [0.1, 0.56]], { n: 32, m: 16, sz: 0.86 }); k.add(c.geo, coat, {}, 'gloss'); k.add(c.band(-0.055, -0.03, 0.01), GOLD, {}, 'metal'); k.add(c.band(0.1, 0.155, 0.016), WH, {}, 'soft'); within(k, c.at(0, 0.128, 0.022), () => { k.add(G.box(0.085, 0.07, 0.022, 0.015), GOLD, {}, 'metal'); });
  for (const y of [0.22, 0.29, 0.36, 0.43]) { const w = 0.3 + (y - 0.2) * 1.0; k.add(G.tube([-1, -0.5, 0, 0.5, 1].map((u) => c.pt(u * w, y + 0.012 * abs(u), 0.008)), 0.012, 14, 5), GOLD, {}, 'metal'); for (const u of [-1, 0, 1]) k.add(G.sph(0.021, 9, 7), GOLD, { p: c.pt(u * w, y + 0.012 * abs(u), 0.012).toArray() }, 'metal'); }
  for (const s of [-1, 1]) { k.add(G.sph(1, 14, 8), GOLD, { p: [s * 0.27, 0.485, 0], s: [0.105, 0.045, 0.1] }, 'metal'); for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; k.add(G.cap(0.014, 0.035, 5), '#ffd873', { p: [s * 0.285 + cos(a) * 0.082, 0.45, sin(a) * 0.082] }, 'soft'); } }
  const key = R.j(body, [0, 0.29, -0.2]), kk = R.kit(key); kk.add(G.cyl(0.018, 0.018, 0.12, 8), GOLD, { p: [0, 0, -0.05], r: [PI / 2, 0, 0] }, 'metal'); for (const s of [-1, 1]) kk.add(G.tor(0.055, 0.02, 14, 7), GOLD, { p: [s * 0.062, 0, -0.12] }, 'metal');
  const legs = [-1, 1].map((s) => { const h = R.j(body, [s * 0.115, -0.05, 0]), kn = R.j(h, [0, -0.24, 0]), a = R.kit(h), b = R.kit(kn); a.add(G.cap(0.088, 0.13, 14), WH, { p: [0, -0.11, 0] }, 'gloss'); a.add(G.box(0.012, 0.22, 0.06, 0.005), GOLD, { p: [s * 0.088, -0.11, 0] }, 'soft'); b.add(G.cyl(0.086, 0.08, 0.22, 16), '#1b1626', { p: [0, -0.11, 0] }, 'gloss'); b.add(G.tor(0.086, 0.014, 18, 6), GOLD, { p: [0, 0.0, 0], r: [PI / 2, 0, 0] }, 'metal'); b.add(G.sph(1, 14, 10), '#1b1626', { p: [0, -0.23, 0.045], s: [0.09, 0.062, 0.14] }, 'gloss'); b.add(G.box(0.16, 0.03, 0.24, 0.012), '#5a2c1c', { p: [0, -0.275, 0.035] }, 'soft'); return { h, kn }; });
  const arms = [1, -1].map((s) => { const A = arm(R, body, s, { p: [0.3, 0.43, 0], L1: 0.17, L2: 0.19, r0: 0.078, r1: 0.074, col: coat, key: 'gloss', mitt: WH, mr: 0.076, trim: (q, y, r) => { q.add(G.cyl(r * 1.16, r * 1.1, 0.06, 14), RED, { p: [0, y + 0.02, 0] }, 'gloss'); q.add(G.tor(r * 1.14, 0.009, 16, 5), GOLD, { p: [0, y + 0.05, 0], r: [PI / 2, 0, 0] }, 'metal'); } }); return A; });
  const head = R.j(body, [0, 0.55, 0]), kh = R.kit(head), HC = { c: [0, 0.2, 0], r: [0.215, 0.22, 0.205] }; kh.add(rev([[0.03, 0.0], [0.15, 0.005], [0.2, 0.06], [0.215, 0.18], [0.21, 0.32], [0.17, 0.38], [0.02, 0.4]], { n: 32, m: 14, sz: 0.95 }).geo, SK, {}, 'gloss'); kh.add(G.cyl(0.11, 0.12, 0.05, 16), GOLD, { p: [0, 0, 0] }, 'metal');
  const F = face(R, head, kh, { ...HC, ex: 0.083, ey: 0.225, ew: 0.031, eh: 0.045, iris: '#2a62c8', brow: { col: '#4a2716', r: 0.014, w: 0.045, y: 0.3 } });
  for (const s of [-1, 1]) { kh.add(G.sph(1, 14, 8), '#ff5a5f', { p: [s * 0.13, 0.135, 0.158], r: [0, s * 0.65, 0], s: [0.042, 0.042, 0.014] }, 'gloss'); kh.add(lock([[0, 0.125, 0.215], [s * 0.05, 0.128, 0.225], [s * 0.11, 0.1, 0.2], [s * 0.155, 0.13, 0.17]], 0.027, 8, 9), '#4a2716', {}, 'soft'); kh.add(G.sph(1, 10, 7), '#4a2716', { p: [s * 0.2, 0.2, -0.03], s: [0.03, 0.1, 0.07] }, 'soft'); } kh.add(G.sph(1, 12, 9), '#ffab88', { p: [0, 0.17, 0.215], s: [0.034, 0.03, 0.036] }, 'gloss');
  const jaw = R.j(head, [0, 0.085, 0.06]), kj = R.kit(jaw); kj.add(G.box(0.12, 0.085, 0.08, 0.02), SK, { p: [0, -0.035, 0.125] }, 'gloss'); kj.add(G.box(0.095, 0.028, 0.03, 0.006), '#fff', { p: [0, 0.002, 0.155] }, 'gloss'); fluff(kj, { p: [0, -0.08, 0.14], r: [0.04, 0.045, 0.025], n: 12, s: 0.032, col: '#fff', col2: '#dfe6f7' });
  within(kh, orient([0, 0.32, -0.005], [0, 0.05, 1]), () => { const h = rev([[0.2, 0], [0.225, 0.01], [0.222, 0.08], [0.23, 0.22], [0.262, 0.38], [0.258, 0.41], [0.05, 0.415]], { n: 32, sm: false }); kh.add(h.geo, RED, {}, 'gloss'); kh.add(h.band(0.02, 0.075, 0.012), '#1b1626', {}, 'gloss'); kh.add(h.band(0.345, 0.375, 0.012), GOLD, {}, 'metal'); kh.add(G.sph(1, 16, 6), '#1b1626', { p: [0, 0.015, 0.2], r: [0.25, 0, 0], s: [0.17, 0.02, 0.12] }, 'gloss'); kh.add(G.star(0.075, 0.036, 0.02), GOLD, h.at(0, 0.2, 0.014), 'metal'); for (const s of [-1, 1]) kh.add(G.tube([h.pt(s * 1.2, 0.33, 0.015), h.pt(s * 0.75, 0.16, 0.025), h.pt(s * 0.3, 0.12, 0.03)], 0.011, 12, 5), GOLD, {}, 'metal'); });
  const pl = R.j(head, [0, 0.7, 0.2]), kp = R.kit(pl); kp.add(G.sph(0.03, 8, 6), GOLD, {}, 'metal'); fluff(kp, { p: [0, 0.08, 0], r: [0.024, 0.07, 0.024], n: 16, s: 0.036, col: '#fff', col2: '#ffd9e0' });
  R.finish({ y: 0.98, r: 1.5 }); let ph = 0, A = 0, sa = 1; const lp = new Lag(pl, { k: 140, c: 5, max: 0.5 });
  function update(dt, t, st = {}) { dt = Math.min(dt, 0.1); const v = st.speed || 0; A = damp(A, smooth(0, 0.6, v), 8, dt); sa = damp(sa, v > 0.05 ? 0 : st.salute === false ? 0 : smooth(-0.25, 0, sin(t * 0.8)), 9, dt); ph += dt * TAU * (0.8 + v * 0.18) * (v > 0.02 ? 1 : 0); const s = sin(ph), q = Math.sign(s) * Math.pow(abs(s), 0.6);
    legs.forEach((L, i) => { const d = i ? 1 : -1, f = Math.max(0, d * q) * A, b = Math.max(0, -d * q) * A; L.h.rotation.x = -f * 1.05 + b * 0.35; L.kn.rotation.x = f * 0.75 + b * 0.1; }); body.position.y = 0.58 + 0.02 * abs(q) * A + 0.004 * sin(t * 2); body.rotation.set(0, q * 0.1 * A, 0.03 * q * A + 0.012 * sin(t * 1.3)); 
    arms.forEach((a, i) => { const d = i ? -1 : 1; setA(a, d * q * 0.95 * A, 0, d * 0.14, -0.12 - 0.35 * A); }); if (sa > 0.01) reach(arms[1].sh, arms[1].el, arms[1].L1, arms[1].L2, V(-0.215, 0.78, 0.16), -0.9, sa); head.rotation.set(-0.03 * A, 0.12 * sin(t * 0.7) * (1 - A) - q * 0.06 * A, 0); jaw.rotation.x = 0.3 * smooth(0.6, 1, sin(t * 3)) * smooth(0.2, 0.6, sin(t * 0.8)); key.rotation.z = t * 1.6; setFace(F, t, 3.3, 0, 0); lp.step(dt, 0.4 * cos(ph * 2) * A, 0.1 * sin(t * 2)); }
  update(0.016, 0, {});
  return { group: g, update, height: 1.95, head, portrait: { target: V(0, 1.4, 0.1), dist: 2.4 } };
}

// ═════════════════════════ BEAR ═════════════════════════
export function makeBear({ bowCol = '#12a56a' } = {}) {
  const R = new Rig({ life: true }), g = R.group, C1 = '#c67a3a', C2 = '#a85f28', CR = '#ffe0b0', ST = '#6a3412'; const root = R.j(null), body = R.j(root, [0, 0.26, 0]), k = R.kit(body);
  const c = rev([[0.05, -0.1], [0.24, -0.07], [0.315, 0.06], [0.305, 0.22], [0.235, 0.36], [0.12, 0.43]], { n: 32, m: 16, sz: 0.93 }); k.add(c.geo, C1, {}, 'soft'); k.add(G.sph(1, 20, 14), CR, { p: [0, 0.12, 0.085], s: [0.225, 0.215, 0.225] }, 'soft');
  const stitch = (kk, P, n, w = 0.018) => { for (let i = 0; i < n; i++) { const [p, nn, roll] = P(i / (n - 1)); kk.add(G.cap(0.0055, w, 5), ST, orient(p, nn, 1, roll), 'soft'); } }; const bs = (x, y) => { const q = 1 - (x / 0.225) ** 2 - ((y - 0.12) / 0.215) ** 2; return 0.085 + 0.225 * Math.sqrt(Math.max(0, q)); };
  stitch(k, (u) => { const y = lerp(-0.05, 0.29, u); return [[0, y, bs(0, y) + 0.003], [0, (y - 0.12) * 3, 1], PI / 2]; }, 9, 0.022);
  within(k, orient([0.12, 0.05, bs(0.12, 0.05) + 0.003], [0.55, -0.15, 1], 1, 0.2), () => { k.add(G.box(0.12, 0.12, 0.018, 0.02), '#3a8dff', {}, 'soft'); flake(k, orient([0, 0, 0.012], [0, 0, 1], 0.035), '#fff', 'soft', 0.12, false); for (let e = 0; e < 4; e++) for (let i = -1; i <= 1; i++) { const a = e * PI / 2; k.add(G.cap(0.005, 0.018, 5), '#fff3d8', { p: [cos(a) * 0.058 - sin(a) * i * 0.036, sin(a) * 0.058 + cos(a) * i * 0.036, 0.008], r: [0, 0, a + PI / 2] }, 'soft'); } }); k.add(G.sph(0.06, 10, 8), C2, { p: [0, 0.02, -0.29] }, 'soft');
  const legs = [-1, 1].map((s) => { const h = R.j(body, [s * 0.155, -0.02, 0.0]), q = R.kit(h); q.add(sweep([[0, 0.05, 0], [0, -0.08, 0.01], [0, -0.15, 0.02]], (t) => 0.118 - 0.012 * t, 12, 8), C1, {}, 'soft'); q.add(G.sph(1, 16, 11), C1, { p: [0, -0.15, 0.075], s: [0.12, 0.09, 0.165] }, 'soft'); q.add(G.sph(1, 14, 9), CR, { p: [0, -0.135, 0.17], s: [0.095, 0.072, 0.085] }, 'soft'); return h; });
  const arms = [1, -1].map((s) => { const A = arm(R, body, s, { p: [0.235, 0.29, 0.02], L1: 0.15, L2: 0.16, r0: 0.082, r1: 0.09, col: C1, mitt: C1, mr: 0.098 }); A.km.add(G.sph(1, 12, 9), CR, { p: [-s * 0.045, -0.05, 0.035], s: [0.05, 0.072, 0.065] }, 'soft'); return A; });
  const head = R.j(body, [0, 0.4, 0.01]), kh = R.kit(head), HC = { c: [0, 0.255, 0], r: [0.32, 0.285, 0.275] }; kh.add(G.sph(1, 26, 18), (x, y, z) => _c1.set(C1).lerp(new THREE.Color('#ff7a5a'), z > 0 ? 0.55 * smooth(0.3, 0.05, Math.hypot(abs(x) - 0.68, y + 0.22)) : 0), { p: HC.c, s: HC.r }, 'soft'); for (const s of [-1, 1]) { kh.add(G.sph(1, 16, 11), C1, { p: [s * 0.235, 0.47, -0.02], s: [0.112, 0.112, 0.07] }, 'soft'); kh.add(G.sph(1, 12, 9), '#ffb48a', { p: [s * 0.235, 0.465, 0.032], s: [0.07, 0.07, 0.03] }, 'soft'); }
  kh.add(G.sph(1, 18, 13), CR, { p: [0, 0.175, 0.215], s: [0.145, 0.112, 0.115] }, 'soft'); kh.add(G.sph(1, 14, 10), '#3a1a14', { p: [0, 0.232, 0.318], s: [0.05, 0.036, 0.032] }, 'gloss'); kh.add(G.sph(1, 6, 5), hi, { p: [-0.014, 0.25, 0.344], s: [0.012, 0.008, 0.005] }, 'gloss'); kh.add(G.tube([[-0.07, 0.15, 0.3], [-0.035, 0.125, 0.318], [0, 0.145, 0.328], [0.035, 0.125, 0.318], [0.07, 0.15, 0.3]], 0.0075, 14, 5), ST, {}, 'soft'); kh.add(G.cyl(0.006, 0.006, 0.06, 5), ST, { p: [0, 0.178, 0.329] }, 'soft');
  const F = face(R, head, kh, { ...HC, ex: 0.128, ey: 0.27, ew: 0.045, eh: 0.058, iris: '#7a3a10', brow: { col: C2, r: 0.014, w: 0.04, y: 0.372 } }); stitch(kh, (u) => { const y = lerp(0.36, 0.53, u); return [[0, y, F.S(0, y) + 0.003], [0, (y - 0.25) * 3, 1], PI / 2]; }, 6, 0.02);
  within(kh, orient([-0.2, 0.4, F.S(-0.2, 0.4) + 0.004], [-0.65, 0.6, 0.9], 1, 0.3), () => { k; kh.add(G.box(0.085, 0.085, 0.016, 0.015), '#ff4f6a', {}, 'soft'); for (let e = 0; e < 4; e++) for (let i = -1; i <= 1; i += 2) { const a = e * PI / 2; kh.add(G.cap(0.0045, 0.015, 5), '#fff3d8', { p: [cos(a) * 0.041 - sin(a) * i * 0.02, sin(a) * 0.041 + cos(a) * i * 0.02, 0.007], r: [0, 0, a + PI / 2] }, 'soft'); } });
  const bj = R.j(body, [0, 0.385, 0.2]), kb = R.kit(bj); bow(kb, orient([0, 0, 0.05], [0, -0.1, 1]), bowCol, 0.105, 'soft', false); for (const [x, y] of [[-0.1, 0.035], [-0.13, -0.015], [-0.075, -0.012], [0.1, 0.035], [0.13, -0.015], [0.075, -0.012]]) kb.add(LUMP[1], '#ffd45a', { p: [x, y, 0.088 - abs(abs(x) - 0.1) * 0.25], s: 0.0115 }, 'soft');
  R.finish({ y: 0.65, r: 1.1 }); let wc = 0, wv = 0; const lb = new Lag(bj, { k: 160, c: 7, max: 0.4 });
  function update(dt, t, st = {}) { dt = Math.min(dt, 0.1); wc = damp(wc, st.cheer ? 1 : 0, 6, dt); wv = damp(wv, smooth(-0.2, 0.1, sin(t * 0.7)), 5, dt); const T = t * 5.8, b = abs(sin(T)), v = cos(T) * Math.sign(sin(T)) * wc, sq = wc * (0.12 * b - 0.08) + 0.009 * sin(t * 2.1); root.position.y = b * 0.2 * wc; root.scale.set(1 - sq * 0.55, 1 + sq, 1 - sq * 0.55); body.rotation.set(0, 0.25 * sin(T * 0.5) * wc, 0.045 * sin(t * 1.4) + 0.1 * sin(T) * wc);
    legs.forEach((h, i) => h.rotation.set(-0.5 * b * wc * (i ? 1 : 0.6), (i ? 1 : -1) * 0.18, (i ? 1 : -1) * 0.25 * b * wc)); const [ly, lx] = lookAt(t, 15); head.rotation.set(0.08 * lx - wc * 0.1, 0.3 * ly * (1 - wc), 0.08 * sin(t * 1.4 + 0.8) + 0.12 * sin(T) * wc); arms.forEach((A, i) => { const d = i ? -1 : 1; setA(A, 0.05, 0, d * (0.5 + 0.04 * sin(t * 2.1)), -0.3); if (i) mixA(A, wv * (1 - wc), -0.2, 0, d * (2.35 + 0.35 * sin(t * 7)), -0.3); mixA(A, wc, -0.2, 0, d * (2.4 + 0.3 * sin(T * 2 + i)), -0.3); }); setFace(F, t, 6.1, wc, 0); lb.step(dt, v * 0.5, 0.2 * sin(T) * wc + 0.04 * sin(t * 1.4)); }
  update(0.016, 0, {});
  return { group: g, update, height: 1.3, head, portrait: { target: V(0, 0.9, 0.15), dist: 2.1 } };
}

// ═════════════════════════ BALLOON ═════════════════════════
export function makeBalloon() {
  const g = new THREE.Group(), sway = new THREE.Group(); g.add(sway); const top = new THREE.Group(), k = new Kit(), cols = ['#e3202f', '#ffc02e', '#0fa968', '#7a3de8'], N = 16;
  const pf = new THREE.CatmullRomCurve3([[0.42, 2.75], [0.62, 3.05], [1.35, 4.1], [2.05, 5.3], [2.3, 6.4], [2.05, 7.5], [1.3, 8.35], [0.45, 8.75], [0.02, 8.82]].map(([r, y]) => V(r, y)), false, 'centripetal').getPoints(34), rad = (i, f) => pf[i].x * (1 + 0.055 * Math.pow(sin(PI * f), 0.7) * smooth(2.7, 4, pf[i].y));
  for (let q = 0; q < N; q++) { const P = [], I = [], m = 6; for (let i = 0; i < pf.length; i++) for (let j = 0; j <= m; j++) { const a = ((q + j / m) / N) * TAU, r = rad(i, j / m); P.push(sin(a) * r, pf[i].y, cos(a) * r); } for (let i = 0; i < pf.length - 1; i++) for (let j = 0; j < m; j++) { const a = i * (m + 1) + j; I.push(a, a + 1, a + m + 1, a + 1, a + m + 2, a + m + 1); } const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); ge.setIndex(I); ge.computeVertexNormals(); k.add(ge, gradY(shade(cols[q % 4], -0.06).getStyle(), shade(cols[q % 4], 0.03).getStyle(), 3, 6), {}, 'soft');
    const seam = pf.filter((_, i) => i % 3 === 0).map((p) => [sin((q / N) * TAU) * (p.x + 0.005), p.y, cos((q / N) * TAU) * (p.x + 0.005)]); k.add(G.tube(seam, 0.022, 22, 5), '#ffe2a0', {}, 'soft'); }
  const eq = rev(pf.map((p) => [p.x, p.y]), { n: 64, sm: false, mod: (a) => 1 + 0.055 * Math.pow(abs(sin(a * N / 2)), 0.7) }); k.add(eq.band(5.05, 5.5, 0.04), '#fff4dc', {}, 'soft'); for (const y of [5.05, 5.5]) k.add(eq.band(y - 0.035, y + 0.035, 0.07), GOLD, {}, 'metal'); for (let i = 0; i < 16; i++) i % 2 ? flake(k, eq.at(((i + 0.5) / 16) * TAU, 5.275, 0.055, 0.17), '#2f7fe8', 'soft', 0.09) : k.add(G.star(0.17, 0.08, 0.03), '#e3202f', eq.at(((i + 0.5) / 16) * TAU, 5.275, 0.05), 'soft');
  // garlands: swags of bulbs, bows between them
  const bc = ['#ffcf4a', '#ff4a5e', '#4ad0ff', '#6dff9a', '#c98aff']; const swag = (y, n, d, bulbs, s) => { for (let q = 0; q < n; q++) { const pts = []; for (let i = 0; i <= bulbs; i++) { const u = i / bulbs, a = ((q + u) / n) * TAU, Y = y - d * 4 * u * (1 - u); pts.push(eq.pt(a, Y, 0.07)); if (i < bulbs) k.add(G.sph(1, 9, 7), bc[(i + q) % 5], { p: eq.pt(a, Y - 0.05, 0.1).toArray(), s: [s, s * 1.25, s] }, 'twinkle'); } k.add(G.tube(pts, 0.018, bulbs * 2, 4), '#0b6b45', {}, 'soft'); bow(k, eq.at((q / n) * TAU, y, 0.12), '#ffc23d', 0.14, 'soft'); } }; swag(4.95, 8, 0.42, 7, 0.058); swag(7.35, 8, 0.38, 6, 0.058);
  k.add(G.tor(0.62, 0.05, 30, 8), GOLD, { p: [0, 3.02, 0], r: [PI / 2, 0, 0] }, 'metal'); k.add(G.sph(0.14, 14, 10), GOLD, { p: [0, 8.88, 0] }, 'metal'); k.add(G.star(0.3, 0.14, 0.08), '#ffb52e', { p: [0, 9.25, 0] }, 'glow'); top.add(k.build()); sway.add(top);
  // basket
  const b = new Kit(), bk = new THREE.Group(); const W = 0.72, wv = rev([[0.05, 0.06], [0.62, 0.06], [0.68, 0.12], [W, 0.5], [0.76, 0.96], [0.7, 0.98], [0.64, 0.5], [0.6, 0.2], [0.05, 0.18]], { n: 48, sm: false }); b.add(wv.geo, '#a4642e', {}, 'matte');
  const wO = (y) => lerp(0.68, 0.765, (y - 0.12) / 0.84); for (let r = 0; r < 9; r++) { const y = 0.14 + r * 0.095, pts = Array.from({ length: 48 }, (_, i) => { const a = (i / 48) * TAU, q = wO(y) + 0.02 * (((i >> 1) + r) % 2 ? 1 : -0.4); return [sin(a) * q, y, cos(a) * q]; }); b.add(G.tube(pts, 0.043, 72, 5, true), r % 2 ? '#d99a52' : '#c4803e', {}, 'matte'); } b.add(G.tor(0.77, 0.062, 40, 9), '#e3202f', { p: [0, 0.99, 0], r: [PI / 2, 0, 0] }, 'soft'); b.add(G.tor(0.7, 0.05, 36, 8), '#7a4520', { p: [0, 0.08, 0], r: [PI / 2, 0, 0] }, 'soft');
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.2; b.add(G.tube([[sin(a) * 0.76, 0.98, cos(a) * 0.76], [sin(a) * 0.68, 2.0, cos(a) * 0.68], [sin(a) * 0.62, 3.0, cos(a) * 0.62]], 0.018, 6, 5), '#ffe2a0', {}, 'soft'); }
  for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + 0.5, p = [sin(a) * 0.85, 0.5, cos(a) * 0.85]; b.add(G.cap(0.075, 0.14, 10), i % 2 ? '#7a3de8' : '#0fa968', { p }, 'soft'); b.add(G.tor(0.05, 0.02, 10, 6), GOLD, { p: [p[0], 0.65, p[2]], r: [PI / 2, 0, 0] }, 'metal'); } for (let q = 0; q < 6; q++) for (let i = 0; i < 6; i++) { const u = i / 6, a = ((q + u) / 6) * TAU, r = 0.86; b.add(G.sph(0.034, 8, 6), bc[(i + q) % 5], { p: [sin(a) * r, 0.94 - 0.2 * 4 * u * (1 - u) * 0.9, cos(a) * r] }, 'twinkle'); }
  gift(b, [0.3, 1.02, 0.25], [0.1, 0.4, 0.15], [0.42, 0.42, 0.42], '#e3202f', '#ffd45a', 'soft'); gift(b, [-0.3, 1.06, 0.22], [0.05, -0.3, -0.12], [0.36, 0.52, 0.36], '#2f8fff', '#ffffff', 'soft'); gift(b, [0.02, 1.05, -0.32], [0, 0.2, 0], [0.5, 0.46, 0.38], '#0fa968', '#ff4a5e', 'soft'); gift(b, [0.02, 1.36, 0.1], [0.1, 0.9, 0.08], [0.28, 0.26, 0.28], '#ffb52e', '#7a3de8', 'soft');
  b.add(G.cyl(0.16, 0.12, 0.2, 14), GOLD, { p: [0, 2.4, 0] }, 'metal'); b.add(G.tor(0.17, 0.025, 18, 6), GOLD, { p: [0, 2.5, 0], r: [PI / 2, 0, 0] }, 'metal'); for (let i = 0; i < 4; i++) { const a = i * PI / 2 + 0.6; b.add(G.tube([[sin(a) * 0.12, 2.36, cos(a) * 0.12], [sin(a) * 0.4, 2.3, cos(a) * 0.4], [sin(a) * 0.66, 2.3, cos(a) * 0.66]], 0.016, 6, 5), GOLD, {}, 'metal'); } bk.add(b.build()); sway.add(bk);
  const fl = new THREE.Group(); fl.position.set(0, 2.5, 0); const f = new Kit(); f.add(rev([[0.02, 0], [0.09, 0.05], [0.1, 0.16], [0.05, 0.34], [0.005, 0.48]], { n: 14, m: 10 }).geo, '#ff8a1c', {}, 'glow'); f.add(rev([[0.01, 0.02], [0.05, 0.07], [0.05, 0.16], [0.005, 0.3]], { n: 10, m: 6 }).geo, '#ffe07a', {}, 'glow'); fl.add(f.build()); sway.add(fl);
  function update(dt, t) { sway.position.y = 0.18 * sin(t * 0.6) + 0.18; sway.rotation.set(0.028 * sin(t * 0.5 + 1), 0.12 * sin(t * 0.17), 0.035 * sin(t * 0.42)); bk.rotation.set(0.018 * sin(t * 0.9), 0, 0.02 * sin(t * 0.77)); const q = 1 + 0.008 * sin(t * 1.3); top.scale.set(q, 1, q); const F = 0.85 + 0.12 * sin(t * 17) + 0.1 * sin(t * 29.3); fl.scale.set(0.9 + 0.1 * sin(t * 23), F, 0.95); }
  update(0, 0); return { group: g, update, height: 9.5, basketY: 0.99 };
}
