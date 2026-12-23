// Новогодняя фабрика чудес: the game loop, hero, camera, dialogue and shared services. Quests live in quests.js.
import { THREE, U, Kit, G, MATS, mat, makeEnv, clamp, lerp, smooth, damp, rng, TAU } from './lib.js?v=4cd1fdff';
import { gsap } from './vendor/three.js?v=4cd1fdff';
import { makeWorld, SPOT, groundY, WALK_R } from './world.js?v=4cd1fdff';
import { Particles, makeSnow, makeSky, makeGlobe, makePost, GLOBE } from './fx.js?v=4cd1fdff';
import * as CH from './characters.js?v=4cd1fdff';
import { audio } from './audio.js?v=4cd1fdff';
import { CLIPS } from './voice/index.js?v=4cd1fdff';
import { QUESTS, finale, FORTUNES, CHATTER, HITS, makeTV, makeHat } from './quests.js?v=4cd1fdff';

export const $ = (id) => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TEST = location.hash.includes('test');
const touch = matchMedia('(pointer: coarse)').matches || location.hash.includes('touch');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const wantLow = location.hash.includes('low') || (store.get('nf-q') ? store.get('nf-q') === 'low' : touch);
export const Q = { low: wantLow, reflect: !wantLow, msaa: wantLow ? 2 : 4, dpr: Math.min(devicePixelRatio || 1, wantLow ? 1.35 : 1.75), shadow: wantLow ? 1024 : 2048 };
if (TEST) { Q.dpr = 1; Q.msaa = location.hash.includes('msaa') ? 4 : 0; }

export const g = {
  mode: 'load', done: [0, 0, 0, 0, 0, 0], st: { miss: 0, bug: 0, note: 0, meme: 0, memes: 0, perfect: 0 }, stars: 0, flakes: 0, gifts: 0, busy: false, t: 0, playTime: 0, input: V(), jumpQ: 0, hero: { p: V(...[SPOT.spawn[0], 0, SPOT.spawn[1]]), v: V(), yaw: Math.PI, ground: true, state: { speed: 0, grounded: true, vy: 0, slide: 0, carry: false, cheer: false, push: false, talk: false } },
  cam: { mode: 'cine', yaw: 0, pitch: 0.36, dist: 9.5, pos: V(0, 78, 300), tgt: V(0, 6, 0), goalP: V(), goalT: V(), k: 5, shift: [0, 0], shake: 0, fov: 50, idle: 9 },
  ticks: new Set(), region: null, onTap: null, onKey: null, uiHide: false,
};
gsap.ticker.remove(gsap.updateRoot); // the game clock drives every tween
let gt = 0;
export const wait = (s) => new Promise((r) => gsap.delayedCall(s, r));
export const tween = (o, v) => new Promise((r) => gsap.to(o, { ...v, onComplete: () => { v.onComplete?.(); r(); } }));
export const onTick = (f) => { g.ticks.add(f); return () => g.ticks.delete(f); };
export const sfx = (n, o) => { try { audio.sfx(n, o); } catch (e) { console.warn(e); } };

// ================= renderer & scene =================
let renderer, post; const canvas = $('view');
export const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 0.3, 3200);
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); } catch { $('loadText').textContent = 'Этому устройству не хватает волшебства: включи аппаратное ускорение в браузере и открой страницу ещё раз.'; throw new Error('no webgl'); }
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; if (Q.low) renderer.shadowMap.autoUpdate = false; if (touch) document.body.classList.add('touch');
const hemi = new THREE.HemisphereLight('#7f9cff', '#6a3f96', 0.75), sun = new THREE.DirectionalLight('#ffd9b0', 2.7), sunDir = V(-30, 48, 36);
sun.castShadow = true; sun.shadow.mapSize.setScalar(Q.shadow); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05; scene.add(hemi, sun, sun.target);
const points = [[42, 4, -5, '#ff9a3c', 24, 2], [0, 9, -46, '#8fb4ff', 70, 3], [26, 4, 38, '#ffb050', 50, 4], [0, 7, 13, '#ffb45a', 26, 5]].map(([x, y, z, c, i, w]) => { const l = new THREE.PointLight(c, 0, 26, 1.7); l.position.set(x, y, z); l.userData = { i, w }; scene.add(l); return l; });
export let W, fx, snow, sky, globe, actors = {}, faces = {};
const fogIn = new THREE.Fog('#352c86', 60, 270);

function resize() {
  const w = innerWidth, h = innerHeight; g.cam.fov = camera.fov = h > w ? 62 : 50; renderer.setPixelRatio(Q.dpr); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  if (post) { post.setPixelRatio(Q.dpr); post.setSize(w, h); post.bloom.setSize((w * Q.dpr) / 2, (h * Q.dpr) / 2); post.u.uAsp.value = w / h; }
  const s = (h * Q.dpr) / (2 * Math.tan((camera.fov * Math.PI) / 360)); if (fx) fx.u.uS.value = s; if (snow) snow.u.uS.value = s; applyShift();
}
function applyShift() { const [x, y] = g.cam.shift, w = innerWidth, h = innerHeight; if (Math.abs(x) + Math.abs(y) < 0.002) camera.clearViewOffset(); else camera.setViewOffset(w, h, x * w, y * h, w, h); }
export const portrait = () => innerHeight > innerWidth;

// 0 = outside on the table, 1 = inside the globe
export function setInside(k) {
  g.inside = k; sky.u.uIn.value = k; globe.night.u.uK.value = 1 - smooth(0.3, 0.9, k); globe.night.visible = k < 0.9; globe.table.visible = globe.pedestal.visible = k < 0.5; globe.outer.material.uniforms.uK.value = 1 - 0.5 * k; scene.fog = k > 0.5 ? fogIn : null;
  hemi.color.set('#ffb27a').lerp(new THREE.Color('#7f9cff'), k); hemi.groundColor.set('#401018').lerp(new THREE.Color('#6a3f96'), k);
  const s = snow.u; if (k > 0.5) { s.uB.value.set(70, 40, 70); s.uBig.value = 1; } else { s.uB.value.set(186, 116, 186); s.uC.value.set(0, 44, 0); s.uBig.value = 6; }
}

// ================= hero =================
function heroUpdate(dt) {
  const h = g.hero, s = h.state, inp = g.input; let ix = inp.x, iz = inp.z, m = Math.hypot(ix, iz); if (m > 1) { ix /= m; iz /= m; m = 1; }
  const S = W.solids, ox = h.p.x, oz = h.p.z;
  if (h.on?.move && !h.ride && Math.hypot(h.p.x - h.at[0], h.p.y - h.at[1], h.p.z - h.at[2]) < 0.02) { const [x, z] = S.toWorld(h.on, h.at[3], h.at[4]), dr = h.on.ry - h.at[5]; h.p.set(x, h.on.top, z); const tw = Math.atan2(Math.sin(dr), Math.cos(dr)); h.yaw += tw; g.cam.yaw += tw; }
  const frozen = g.busy || g.mode !== 'play'; if (frozen) ix = iz = m = 0;
  const cy = g.cam.yawNow ?? g.cam.yaw, sx = Math.sin(cy), cz = Math.cos(cy); let wx = ix * cz + iz * sx, wz = -ix * sx + iz * cz;
  if (g.hold && !frozen) { const p = groundPick(g.hold.x, g.hold.y); if (p) g.go = { x: p.x, z: p.z }; }
  if (m > 0.05 || frozen) g.go = null;
  if (g.go) { const T = g.go; let dx = T.x - h.p.x, dz = T.z - h.p.z; const d = Math.hypot(dx, dz); if (d < (T.r || 0.45)) g.go = null; else { dx /= d; dz /= d;
    // walk around whatever stands in the way
    let best = 1e9, sx2 = 0, sz2 = 0; for (const c of W.colliders) { if (c.dyn) continue; const ex = c.x - h.p.x, ez = c.z - h.p.z, al = ex * dx + ez * dz, R = c.r + 0.8; if (al < 0 || al > R + 3.2 || al > d + R * 0.3 || h.p.y > groundY(c.x, c.z) + c.h) continue; const sd = ex * dz - ez * dx; if (Math.abs(sd) < R && al < best) { best = al; const w = 1.5 * (1 - Math.abs(sd) / R) + 0.5, k = sd > 0 ? -1 : 1; sx2 = dz * k * w; sz2 = -dx * k * w; } }
    if ((T.slow = Math.min(h.real ?? 9, Math.hypot(h.v.x, h.v.z)) < 1.5 ? (T.slow || 0) + dt : 0) > 0.45) { T.slow = 0; T.det = 0.8; T.side = -(T.side || 1); T.tries = (T.tries || 0) + 1; if (T.tries > 3 && !T.r) { g.go = null; return heroUpdate(dt); } } if (T.det > 0) { T.det -= dt; sx2 = dz * T.side * 1.6; sz2 = -dx * T.side * 1.6; }
    dx += sx2; dz += sz2; const l = Math.hypot(dx, dz) || 1, q = Math.min(1, d / 1.2 + 0.25); wx = (dx / l) * q; wz = (dz / l) * q; m = 1; } }
  const onIce = Math.hypot(h.p.x - SPOT.pond[0], h.p.z - SPOT.pond[1]) < W.pondR && h.p.y < 0.3; const sp = g.region ? 11.5 : 10, acc = onIce ? 1.5 : h.ground ? 11 : 5;
  h.v.x = damp(h.v.x, wx * sp * (onIce ? 1.35 : 1), acc, dt); h.v.z = damp(h.v.z, wz * sp * (onIce ? 1.35 : 1), acc, dt);
  if (h.stun > 0) { h.stun -= dt; h.v.x *= 0.9; h.v.z *= 0.9; }
  let wall = null; const sub = Math.ceil((Math.hypot(h.v.x, h.v.z) * dt) / 0.25) || 1; for (let i = 0; i < sub; i++) { h.p.x += (h.v.x * dt) / sub; h.p.z += (h.v.z * dt) / sub; const b = collide(h.p, 0.45, h.p.y); if (b) wall = b; }
  // a run by click hops over low things by itself
  if (g.go && wall && h.ground && wall.y0 !== undefined && wall.top - h.p.y < 1.7) g.jumpQ = 0.1;
  if (g.region) { const [a, b, c, d] = g.region; h.p.x = clamp(h.p.x, a, b); h.p.z = clamp(h.p.z, c, d); }
  const r = Math.hypot(h.p.x, h.p.z); if (r > WALK_R) { h.p.x *= WALK_R / r; h.p.z *= WALK_R / r; }
  g.jumpQ -= dt;
  if (g.jumpQ > 0 && !frozen && !h.ride) {
    if (h.ground) { h.v.y = 9.4; h.ground = false; h.on = null; h.air = 1; g.jumpQ = 0; sfx('jump'); puff(h.p, 8); }
    else if (h.air > 0) { h.air = 0; h.v.y = 9.6; g.jumpQ = 0; sfx('jump', { pitch: 1.35 }); fx.burst({ p: V(h.p.x, h.p.y + 0.2, h.p.z), n: 26, sp: 3.4, colors: ['#ffe08a', '#ffffff', '#7cc8ff'], life: 0.7, size: 0.4, g: 3 }); }
  }
  const fl = S.floor(h.p.x, h.p.z, h.p.y), gy = fl.y; h.v.y -= 25 * dt; h.p.y += h.v.y * dt;
  if (h.v.y <= 0 && (h.p.y <= gy || (h.ground && h.p.y - gy < 0.5))) {
    if (fl.on?.bounce) { h.p.y = gy; h.v.y = 11; h.air = 1; h.ground = false; h.on = null; bounceOff(fl.on.bounce); }
    else { if (!h.ground) { if (h.v.y < -6) { sfx('land'); puff(h.p, 10); } h.ground = true; } h.air = 1; h.p.y = gy; h.v.y = 0; if (h.on !== fl.on) { h.on = fl.on; if (fl.on) landedOn(fl.on); } }
  } else { h.ground = false; h.on = null; }
  if (h.on?.belt && !frozen) h.p.x -= dt * (W.factoryOn ? 1.2 : h.on.belt);
  if (h.on?.move) { const [lx, lz] = S.toLocal(h.on, h.p.x, h.p.z); h.at = [h.p.x, h.p.y, h.p.z, lx, lz, h.on.ry]; }
  h.real = dt > 0 ? Math.hypot(h.p.x - ox, h.p.z - oz) / dt : 0; for (const l of W.lifts) l.rider = h.on === l.box && !h.ride;
  const v = Math.hypot(h.v.x, h.v.z); if (m > 0.05 && v > 0.3) { let d = Math.atan2(h.v.x, h.v.z) - h.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); h.yaw += d * (1 - Math.exp(-12 * dt)); }
  if (h.face !== undefined) { let d = h.face - h.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); h.yaw += d * (1 - Math.exp(-7 * dt)); if (m > 0.1) h.face = undefined; }
  s.speed = v; s.grounded = h.ground; s.vy = h.v.y; s.slide = damp(s.slide, onIce && m < 0.3 && v > 1.5 ? 1 : onIce ? 0.35 : 0, 6, dt); s.push = !!h.pushing; h.pushing = false;
  if (!h.ride) { actors.hero.group.position.copy(h.p); actors.hero.group.rotation.y = h.yaw; }
  if (h.ground && v > 1) { h.step = (h.step || 0) + v * dt; if (h.step > (onIce ? 3 : 1.15)) { h.step = 0; h.foot = !h.foot; sfx(onIce ? 'slide' : 'step', { v: onIce ? 0.25 : 0.6 }); if (!onIce && !h.on) footprint(h); } }
  // life blooms around the hero
  if (g.inside > 0.5) { const w = U.uWaves.value[0]; w.x = h.p.x; w.y = h.p.z; }
}
const pickV = V(), pickD = V();
function groundPick(x, y) { pickD.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2, 0.5).unproject(camera).sub(camera.position).normalize(); pickV.copy(camera.position); for (let i = 0; i < 150; i++) { pickV.addScaledVector(pickD, 0.6); if (pickV.y < groundY(pickV.x, pickV.z)) return pickV; const s = pickV.y < g.hero.p.y + 2 && W.solids.inside(pickV.x, pickV.y, pickV.z); if (s && s.top < g.hero.p.y + 3.4) return pickV; } const l = Math.hypot(pickD.x, pickD.z) || 1; return pickV.set(g.hero.p.x + (pickD.x / l) * 25, 0, g.hero.p.z + (pickD.z / l) * 25); }
export const collide = (p, r, y = 0) => W.solids.collide(p, r, y);
// ================= climbing: roofs, the train, flying gifts =================
const TRAIN = ['Поезд «Оливье экспресс»! Билеты не нужны', 'Безбилетник с ёлочкой! Едем!', 'Следующая станция: мандариновая'], ROOF = ['На крыше! Соседи думают, что это Дед Мороз', 'Отсюда видно весь оливье', 'Крыша выдержала. И настроение тоже'], TAXI = ['Подарок-такси! Ремни из ленточки', 'Полетели! Багаж: хорошее настроение', 'Выше нас только цены на икру'];
const nth = {}, line = (k, L) => { if ((nth[k + 't'] || -99) > g.t - 7) return; nth[k + 't'] = g.t; nth[k] = (nth[k] ?? -1) + 1; combo(L[nth[k] % L.length]); };
function landedOn(s) { if (g.mode !== 'play' || g.busy || g.quest) return; if (s.train) { line('train', TRAIN); sfx('bells', { v: 0.6 }); } else if (s.roof) line('roof', ROOF); else if (W.lifts.some((l) => l.box === s)) { line('taxi', TAXI); sfx('star', { v: 0.7 }); cheerFor(1); } }
function bounceOff(n) { const a = actors[n]; sfx('snapin', { pitch: 1.5 }); gsap.fromTo(a.group.scale, { x: 1.3, y: 0.6, z: 1.3 }, { x: 1, y: 1, z: 1, duration: 0.8, ease: 'elastic.out(1.2,.3)', overwrite: true }); bubbleOver = { o: a.group, h: (a.height || 1.7) + 0.4, s: ['Я не батут!', 'Ой, шапка!', 'Оп-ля! Ещё разок?', 'Осторожно, тут голова!'][(Math.random() * 4) | 0], t: g.t + 2 }; }
function peelUpdate() { if (g.mode !== 'play' || g.busy || g.hero.ride) return; const h = g.hero.p; for (const p of W.peel) { if (!p.on || Math.abs(p.m.position.x - h.x) > 1.5 || Math.abs(p.m.position.z - h.z) > 1.5 || Math.abs(p.m.position.y - h.y - 0.8) > 1.6) continue; p.on = p.m.visible = false; g.peel = (g.peel || 0) + 1; sfx('gold'); fx.burst({ p: p.m.position, n: 50, sp: 6, colors: ['#ff9a2e', '#ffd76a', '#5fe08a'], life: 1.1, size: 0.45, g: 5 }); cheerFor(1); g.peel === W.peel.length ? card('Все мандарины с крыш собраны!', 'Соседи в шоке, витамина С хватит до марта. Официально: главный по мандаринам!') : combo(`Мандаринка с крыши! ${g.peel} из ${W.peel.length}`); } }
const DROPS = ['Внутри были мандарины. Два кило!', 'Банка икры! Маленькая, но гордая', 'Тазик оливье. Не разбился!', 'Носки. С оленями. Как у всех!', 'Шарф ручной вязки, 4 метра', 'Билет в баню на 31 декабря', 'Метла «Нимбус». Немного б/у', 'Удлинитель! Мечта взрослого человека'];
function dropped(m) { const p = m.position; sfx('giftopen'); fx.burst({ p: V(p.x, p.y + 0.4, p.z), n: 90, sp: 8, up: true, colors: ['#ffd76a', '#ff5a76', '#5fe0a8', '#7cc8ff', '#ff9a2e'], life: 1.5, size: 0.5, g: 6, drag: 1.2 }); g.shot = (g.shot || 0) + 1; combo(g.shot === 5 ? 'Пять подарков! ПВО Деда Мороза в восторге' : DROPS[(g.shot - 1) % DROPS.length]); }
export const puff = (p, n = 8) => fx.burst({ p: V(p.x, p.y + 0.15, p.z), n, sp: 1.8, colors: ['#dfe8ff', '#b9c8f5'], gain: 0.9, life: 0.7, size: 0.7, kind: 2, g: -0.4, up: true });
let prints, pi = 0;
function footprint(h) { const o = footprint.o ||= new THREE.Object3D(), s = h.foot ? 0.2 : -0.2, x = h.p.x + Math.cos(h.yaw) * s, z = h.p.z - Math.sin(h.yaw) * s; o.position.set(x, groundY(x, z) + 0.035, z); o.rotation.set(0, h.yaw, 0); o.updateMatrix(); prints.setMatrixAt(pi = (pi + 1) % 110, o.matrix); prints.instanceMatrix.needsUpdate = true; }

// ================= camera =================
const tmp = V(), tmp2 = V();
function camUpdate(dt) {
  const c = g.cam, h = g.hero;
  if (c.mode === 'follow') {
    c.idle += dt; const v = Math.hypot(h.v.x, h.v.z); if (c.idle > 0.7 && v > 2 && !g.busy) { if (g.go) { let e = Math.atan2(-h.v.x, -h.v.z) - c.yaw; e = Math.atan2(Math.sin(e), Math.cos(e)); c.yaw += e * (1 - Math.exp(-(Math.abs(e) > 2.3 ? 0.5 : 1.3) * dt)); } else c.yaw -= g.input.x * 1.9 * dt; c.pitch = damp(c.pitch, 0.34, 0.7, dt); }
    const cp = Math.cos(c.pitch), dir = tmp.set(Math.sin(c.yaw) * cp, Math.sin(c.pitch), Math.cos(c.yaw) * cp); let d = c.dist * (portrait() ? 1.25 : 1); const ox = h.p.x, oy = h.p.y + 1.6, oz = h.p.z;
    const over = (k) => h.p.y > groundY(k.x, k.z) + 2.4 && Math.hypot(k.x - ox, k.z - oz) < k.r + 3.4;
    for (const k of W.colliders) { if (k.r < 1.9 || k.h < 2.5 || over(k)) continue; const dx = k.x - ox, dz = k.z - oz; if (dx * dx + dz * dz > 420) continue; for (let q = 1.5; q < d; q += 0.6) { const x = ox + dir.x * q, z = oz + dir.z * q; if (Math.hypot(x - k.x, z - k.z) < k.r + 0.5 && oy + dir.y * q < groundY(k.x, k.z) + k.h + 1) { d = Math.max(2.6, q - 0.4); break; } } }
    c.d = c.d ? (d < c.d ? damp(c.d, d, 14, dt) : damp(c.d, d, 2.5, dt)) : d;
    c.goalP.set(ox, oy, oz).addScaledVector(dir, c.d); c.goalP.y = Math.max(c.goalP.y, groundY(c.goalP.x, c.goalP.z) + 0.9); c.goalT.set(ox, oy + 0.55, oz); c.yawNow = c.yaw;
    c.lag = Math.min(1, (c.lag ?? 1) + dt * 0.7); const k = lerp(2.2, 13, c.lag * c.lag); c.pos.lerp(c.goalP, 1 - Math.exp(-k * dt)); c.tgt.lerp(c.goalT, 1 - Math.exp(-k * dt));
  } else if (c.mode === 'fixed') { c.pos.lerp(c.goalP, 1 - Math.exp(-c.k * dt)); c.tgt.lerp(c.goalT, 1 - Math.exp(-c.k * dt)); c.yawNow = Math.atan2(c.goalP.x - c.goalT.x, c.goalP.z - c.goalT.z); }
  if (c.mode === 'follow') for (const k of W.colliders) { if (k.r < 1.9 || k.h < 2.5 || (h.p.y > groundY(k.x, k.z) + 2.4 && Math.hypot(k.x - h.p.x, k.z - h.p.z) < k.r + 3.4)) continue; const dx = c.pos.x - k.x, dz = c.pos.z - k.z, d = Math.hypot(dx, dz) || 0.01, m = k.r + 0.55; if (d < m && c.pos.y < groundY(k.x, k.z) + k.h + 0.6) { c.pos.x = k.x + (dx / d) * m; c.pos.z = k.z + (dz / d) * m; } }
  camera.position.copy(c.pos); c.shake = Math.max(0, c.shake - dt * 1.4 * (c.shake + 0.2)); if (c.shake > 0 && !calm) { const s = c.shake * c.pos.distanceTo(c.tgt) * 0.02; camera.position.x += Math.sin(g.t * 47) * s; camera.position.y += Math.sin(g.t * 61 + 1) * s; }
  camera.lookAt(c.tgt); if (camera.fov !== c.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); } if (c.shift[0] !== c.sx || c.shift[1] !== c.sy) { [c.sx, c.sy] = c.shift; applyShift(); }
}
export const follow = (yaw) => { const c = g.cam; c.mode = 'follow'; c.lag = 0; c.d = 0; c.idle = 0; if (yaw !== undefined) c.yaw = yaw; else c.yaw = Math.atan2(c.pos.x - g.hero.p.x, c.pos.z - g.hero.p.z); c.pitch = 0.34; };
export const fixed = (p, t, k = 3) => { const c = g.cam; c.mode = 'fixed'; c.goalP.set(...p); c.goalT.set(...t); c.k = k; };
// cinematic move: positions as arrays
export const cine = (p, t, dur = 2, ease = 'power2.inOut') => { const c = g.cam; c.mode = 'cine'; return Promise.all([tween(c.pos, { x: p[0], y: p[1], z: p[2], duration: dur, ease }), tween(c.tgt, { x: t[0], y: t[1], z: t[2], duration: dur, ease })]); };

// ================= UI =================
export const ICON = {
  meme: '<rect x="3" y="9" width="34" height="24" rx="5" fill="#7a3fd0"/><rect x="7" y="13" width="20" height="16" rx="3" fill="#ffe08a"/><circle cx="32" cy="17" r="2" fill="#fff"/><circle cx="32" cy="24" r="2" fill="#fff"/><path d="m13 2 7 7 7-7" fill="none" stroke="#7a3fd0" stroke-width="3"/><path d="M11 19h3m6 0h3M12 23c3 4 7 4 10 0" stroke="#c9183a" stroke-width="2.4" fill="none" stroke-linecap="round"/>',
  star: '<path d="M0-44 13-15 44-12 20 9 28 40 0 23-28 40-20 9-44-12-13-15z"/>',
  snowman: '<circle cx="20" cy="28" r="10" fill="#dbe9ff" stroke="#4660b8" stroke-width="2"/><circle cx="20" cy="13" r="7.5" fill="#fff" stroke="#4660b8" stroke-width="2"/><path d="m20 13 9 2-9 1z" fill="#ff8a1f"/><path d="M13 7h14M15 7V1h10v6" fill="#7a3fd0" stroke="#7a3fd0" stroke-width="2"/>',
  gift: '<path d="M5 17h30v18H5z" fill="#e22a45"/><path d="M3 10h34v8H3z" fill="#ff4a62"/><path d="M17 10h6v25h-6z" fill="#ffd663"/><path d="M20 10C8 9 9-1 15 2c4 2 5 8 5 8s1-6 5-8c6-3 7 7-5 8z" fill="none" stroke="#e8940f" stroke-width="3"/>',
  crystal: '<path d="M20 2 30 14v14L20 38 10 28V14z" fill="#8a5cff"/><path d="M20 2v36L10 28V14z" fill="#b99bff"/><path d="m30 14-10 4-10-4" fill="none" stroke="#fff" stroke-width="2"/>',
  sleigh: '<path d="M4 8c4 0 4 12 9 12h12c5 0 6-6 9-6 0 8-4 14-11 14H13C6 28 4 18 4 8z" fill="#e22a45"/><path d="M3 35h28c4 0 6-3 6-6M12 28v7m13-7v7" fill="none" stroke="#c77b16" stroke-width="3" stroke-linecap="round"/>',
  tree: '<path d="M20 1 31 16h-6l9 12H6l9-12H9z" fill="#12996a"/><path d="M17 28h6v9h-6z" fill="#8a4a22"/><circle cx="17" cy="14" r="2.4" fill="#ffcf57"/><circle cx="24" cy="21" r="2.4" fill="#ff4a62"/><circle cx="14" cy="24" r="2.4" fill="#4fc0ff"/>',
};
const svgStar = `<svg viewBox="-50 -50 100 100">${ICON.star}</svg>`;
$('stars').innerHTML = '<svg width="0" height="0" style="position:absolute"><linearGradient id="sg" x2="0" y2="1"><stop stop-color="#fff2a8"/><stop offset="1" stop-color="#ffa51f"/></linearGradient></svg>' + Array(6).fill(`<span>${svgStar}</span>`).join('');
const starSpans = [...$('stars').querySelectorAll('span')];
export const goal = (s) => { const el = $('goal'); if (s) { $('goalText').textContent = s; el.classList.remove('off'); } else el.classList.add('off'); };
const bump = (el) => { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); };
const flash = (el, s) => { el.textContent = s; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); };
export const big = (s) => flash($('big'), s);
export const combo = (s) => flash($('combo'), s);
export const meter = (now, max, time) => { const m = $('meter'); if (now === null) { m.hidden = true; return; } m.hidden = false; const b = $('mNow'); if (b.textContent !== String(now)) { b.textContent = now; bump(b); } $('mMax').textContent = ' из ' + max; m.querySelector('.time').hidden = time === undefined; if (time !== undefined) { $('mTime').style.width = time * 100 + '%'; m.querySelector('.time').classList.toggle('low', time < 0.22); } };
let cardT;
export const card = (h, t, s = 5.5) => { $('cardH').textContent = h; $('cardT').textContent = t; const c = $('card'); c.hidden = true; void c.offsetWidth; c.hidden = false; cardT?.kill(); cardT = gsap.delayedCall(s, () => (c.hidden = true)); };
export const showKeys = (html, s = 9) => { const k = $('keys'); k.innerHTML = html; k.hidden = false; showKeys.t?.kill(); if (s) showKeys.t = gsap.delayedCall(s, () => (k.hidden = true)); };
export const hideKeys = () => ($('keys').hidden = true);

// dialogue: lines = [[who, text], ...]; answers = [[label, value], ...]
const NAMES = { ded: 'Дед Мороз', sneg: 'Снегурочка', snowman: 'Снеговик Пломбир', master: 'Мастер Винтик', goat: 'Коза Искорка', hero: 'Это ты', hat: 'Волшебная ушанка' };
// every spoken line has a recording named after the hash of its text
export const voiceId = (who, t) => { let h = 2166136261; for (const c of who + '|' + t) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return h.toString(36); };
const clip = (who, t) => { const id = voiceId(who, t); return CLIPS.has(id) ? `./voice/${id}.mp3` : null; };
const speak = (who, t) => { const u = clip(who, t); u ? audio.speak(u) : audio.hush(); };
let dlg = null;
export async function say(lines, answers) {
  g.busy = true; const prev = g.uiHide; g.uiHide = true; const d = $('dialog'); let last;
  for (let i = 0; i < lines.length; i++) {
    const [who, text] = lines[i]; if (who !== last) { d.hidden = true; void d.offsetWidth; } last = who; d.hidden = false; $('who').textContent = who === 'hero' && g.name ? g.name : NAMES[who]; speak(who, lines[i][2] || text); if (lines[i + 1]) { const u = clip(lines[i + 1][0], lines[i + 1][2] || lines[i + 1][1]); if (u) audio.preload(u); } $('face').src = faces[who] || ''; $('hud').classList.add('talk'); $('opts').innerHTML = ''; $('next').className = 'off'; const a = actors[who]; if (a) a.st.talk = true;
    const isLast = i === lines.length - 1; const res = await new Promise((r) => { dlg = { text, n: 0, who, r, opts: isLast && answers }; }); dlg = null; if (a) a.st.talk = false;
    if (isLast) { audio.hush(); d.hidden = true; $('hud').classList.remove('talk'); g.busy = false; g.uiHide = prev; g.jumpQ = 0; return res; }
  }
}
function dlgUpdate(dt) { if (!dlg || dlg.full) return; const b = dlg.n | 0; dlg.n += dt * 46; const n = Math.min(dlg.text.length, dlg.n | 0); if (n !== b) { $('say').textContent = dlg.text.slice(0, n); } if (n >= dlg.text.length) dlgFull(); }
function dlgFull() { dlg.full = true; $('say').textContent = dlg.text; if (dlg.opts) { dlg.opts.forEach(([t, v], i) => { const b = document.createElement('button'); b.className = 'btn' + (i || dlg.opts.length > 2 ? ' ghost' : ''); b.textContent = t; b.onclick = (e) => { e.stopPropagation(); sfx('click'); dlg?.r(v); }; $('opts').append(b); }); $('opts').className = dlg.opts.length > 2 ? 'quiz' : ''; if (!touch && dlg.opts.length < 3) $('opts').firstChild.focus({ preventScroll: true }); } else $('next').className = ''; }
function dlgNext() { if (!dlg) return false; if (!dlg.full) dlgFull(); else if (!dlg.opts) { sfx('click'); dlg.r(); } return true; }
$('dialog').addEventListener('click', dlgNext);

// quest markers projected to the screen
let marks = []; const CMD = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
const runTo = (i) => { const q = QUESTS[i]; if (!q || g.mode !== 'play' || g.busy || g.quest) return; q.armed = true; g.hold = null; g.go = { x: q.at[0], z: q.at[1], r: 1 }; sfx('click'); };
function marksInit() { $('marks').innerHTML = ''; marks = QUESTS.map((q, i) => { const e = document.createElement('div'); e.className = 'mk'; e.innerHTML = `<svg viewBox="0 0 40 40">${ICON[q.icon]}</svg><b></b><kbd>${CMD}</kbd>`; e.onclick = () => runTo(i); $('marks').append(e); return { e, b: e.querySelector('b'), q, i }; }); }
export const project = (v, out = {}) => { tmp2.copy(v).project(camera); out.x = (tmp2.x * 0.5 + 0.5) * innerWidth; out.y = (-tmp2.y * 0.5 + 0.5) * innerHeight; out.behind = tmp2.z > 1; return out; };
export const questOpen = (i) => !g.done[i] && (i < 5 || g.done.slice(0, 5).every(Boolean));
function marksUpdate() {
  let near = -1, nd = 1e9; const show = g.mode === 'play' && !g.busy && !g.quest && !g.uiHide; for (const m of marks) { const [x, z] = m.q.at; m.d = Math.hypot(x - g.hero.p.x, z - g.hero.p.z); if (questOpen(m.i) && m.d < nd) { nd = m.d; near = m.i; } }
  // the target: the quest closest to where the player looks, otherwise the nearest one
  let tb = 1e9; g.target = near; const pt = {}; for (const m of marks) { if (!show || !questOpen(m.i)) continue; const [x, z] = m.q.at; project(tmp.set(x, groundY(x, z) + 3, z), pt); if (pt.behind || pt.x < 0 || pt.x > innerWidth) continue; const s = Math.abs(pt.x / innerWidth - 0.5) * 60 + m.d * 0.35; if (Math.abs(pt.x / innerWidth - 0.5) < 0.3 && s < tb) { tb = s; g.target = m.i; } }
  const placed = []; for (const m of marks) { if (!show || !questOpen(m.i)) { m.e.style.display = 'none'; continue; } const [x, z] = m.q.at, p = project(tmp.set(x, groundY(x, z) + (m.q.markH || 4.6), z)); let { x: px, y: py } = p; const mx = 44, top = portrait() ? 190 : 110, off = p.behind || px < mx || px > innerWidth - mx || py < top || py > innerHeight - 90; if (off && m.i !== near && m.i !== g.target) { m.e.style.display = 'none'; continue; }
    if (p.behind) { px = innerWidth - px; py = innerHeight - 90; if (px > mx && px < innerWidth - mx) px = px < innerWidth / 2 ? mx : innerWidth - mx; } px = clamp(px, mx, innerWidth - mx); py = clamp(py, top, innerHeight - (touch ? 170 : 90)); for (let k = 0; k < 4; k++) for (const o of placed) if (Math.abs(o[0] - px) < 62 && Math.abs(o[1] - py) < 74) py = o[1] + 76; placed.push([px, py]); m.e.style.display = ''; m.e.className = 'mk' + (off ? ' far' : '') + (m.i === g.target ? ' tgt' : ''); m.e.style.transform = `translate(${px.toFixed(1)}px,${py.toFixed(1)}px)`; const s = Math.round(m.d) + ' м'; if (m.b.textContent !== s) m.b.textContent = s; }
}

// ================= collectibles, surprises, chatter =================
let flakesM; const flakes = [], boxes = [], chat = []; const spin = new THREE.Object3D();
function free(x, z, r) { const p = V(x, 0, z); for (let i = 0; i < 6; i++) if (!collide(p, r)) break; return p; }
function makeFlakes() {
  const k = new Kit(); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, c = Math.cos(a), s = Math.sin(a); k.add(G.box(0.09, 0.5, 0.09, 0.02), '#7fdcff', { p: [-s * 0.27, c * 0.27, 0], r: [0, 0, a] }); for (const b of [-0.75, 0.75]) k.add(G.box(0.07, 0.2, 0.07), '#c9f3ff', { p: [-s * 0.38 - Math.sin(a + b) * 0.09, c * 0.38 + Math.cos(a + b) * 0.09, 0], r: [0, 0, a + b] }); }
  const L = [], line = (a, b, n) => { for (let i = 0; i < n; i++) { const t = i / (n - 1); L.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]); } };
  line([0, 34], [0, 17], 5); line([-17, 5], [-33, 9], 5); line([19, -1], [30, -4], 4); line([0, -18], [0, -34], 5); line([13, 16], [21, 31], 4); line([-6, 36], [-19, 40], 4); line([-14, -13], [-22, -20], 3); for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; L.push([SPOT.pond[0] + Math.cos(a) * 8, SPOT.pond[1] + Math.sin(a) * 8]); } line([7, -43], [17, -46], 3); line([-50, 2], [-57, -5], 3); line([32, 14], [38, 24], 3); line([-52, 24], [-40, 34], 3); for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU + 0.2; L.push([Math.cos(a) * 11.5, Math.sin(a) * 11.5]); }
  flakesM = new THREE.InstancedMesh(k.geometry(), mat({ glow: 0.75, life: false, rough: 0.3, rim: 0.5 }), L.length); flakesM.frustumCulled = false; scene.add(flakesM); for (const [x, z] of L) { const p = free(x, z, 0.8); p.y = groundY(p.x, p.z) + 1; flakes.push({ p, on: true, s: 1 }); } g.flakeMax = L.length;
}
function flakesUpdate(dt) { flakesM.visible = g.mode !== 'finale'; const h = g.hero, can = g.mode === 'play' && !h.ride; for (let i = 0; i < flakes.length; i++) { const f = flakes[i]; if (f.on && can && Math.hypot(f.p.x - h.p.x, f.p.z - h.p.z) < 1.25 && Math.abs(f.p.y - h.p.y - 0.7) < 1.7) { f.on = false; g.flakes++; $('flakeN').textContent = g.flakes; bump($('flakes')); g.chain = g.t - (g.lastF || 0) < 2.2 ? Math.min(12, (g.chain || 0) + 1) : 0; g.lastF = g.t; sfx('flake', { pitch: Math.pow(2, [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28][g.chain] / 12) }); fx.burst({ p: f.p, n: 14, sp: 3, colors: ['#9fe8ff', '#ffffff', '#ffe08a'], life: 0.7, size: 0.4 }); if (g.flakes === flakes.length) card('Все снежинки собраны!', 'Ни одна не спряталась. Глаз-алмаз!'); } f.s = damp(f.s, f.on ? 1 : 0, 14, dt); spin.position.copy(f.p); spin.position.y += Math.sin(g.t * 2 + i) * 0.14; spin.rotation.set(0, g.t * 1.8 + i, 0); spin.scale.setScalar(f.s + 0.0001); spin.updateMatrix(); flakesM.setMatrixAt(i, spin.matrix); } flakesM.instanceMatrix.needsUpdate = true; }
function makeBoxes() {
  const cs = [['#e4263f', '#ffe08a'], ['#1fa866', '#fff'], ['#9b55ea', '#ffe08a'], ['#ffb92e', '#e4263f'], ['#3b9cf2', '#fff'], ['#ff6fa3', '#fff3c0'], ['#17a2a0', '#ffd663']];
  [[-19, 31], [SPOT.pond[0], SPOT.pond[1]], [50, 9], [32, 50], [-52, 27], [14, -52], [-31, 21]].forEach(([x, z], i) => { const p = free(x, z, 1), gr = new THREE.Group(), a = new Kit({ life: false }), b = new Kit({ life: false }), [c, r] = cs[i]; a.add(G.box(1.1, 0.8, 1.1), c, { p: [0, 0.4, 0] }, 'gloss'); a.add(G.box(0.24, 0.82, 1.14), r, { p: [0, 0.4, 0] }, 'gloss'); a.add(G.box(1.14, 0.82, 0.24), r, { p: [0, 0.4, 0] }, 'gloss'); b.add(G.box(1.24, 0.28, 1.24), c, { p: [0, 0.12, 0] }, 'gloss'); b.add(G.box(0.26, 0.3, 1.28), r, { p: [0, 0.12, 0] }, 'gloss'); b.add(G.box(1.28, 0.3, 0.26), r, { p: [0, 0.12, 0] }, 'gloss'); for (const q of [0.5, -0.5, 2.6, -2.6]) b.add(G.tor(0.2, 0.065, 14, 7), r, { p: [Math.sin(q) * 0.24, 0.42, Math.cos(q) * 0.16], r: [0.3, q, 0.4] }, 'gloss'); const lid = b.build(); lid.position.y = 0.76; gr.add(a.build(), lid); gr.position.set(p.x, groundY(p.x, p.z), p.z); gr.scale.setScalar(0.95); scene.add(gr); W.solids.box(p.x, p.z, 0, 1.1, 1.1, gr.position.y - 1, gr.position.y + 0.8); boxes.push({ gr, lid, on: true, i }); });
  g.boxMax = boxes.length;
}
function boxesUpdate(dt) { for (const b of boxes) { if (!b.on) continue; const k = Math.max(0, Math.sin(g.t * 2.2 + b.i * 2)); b.gr.rotation.z = Math.sin(g.t * 30) * 0.05 * (k > 0.93 ? 1 : 0); b.lid.position.y = 0.76 + (k > 0.93 ? Math.abs(Math.sin(g.t * 15)) * 0.1 : 0); if (Math.random() < dt * 2.5) fx.one(b.gr.position.x + Math.random() - 0.5, b.gr.position.y + 1, b.gr.position.z + Math.random() - 0.5, 0, 0.9, 0, GOLD, 1.2, 0.34, 0.5, 0, 1); if (g.mode === 'play' && !g.busy && !g.quest && b.gr.position.distanceTo(g.hero.p) < 1.9) openBox(b); } }
const GOLD = new THREE.Color(3, 2, 0.7);
function openBox(b) { b.on = false; g.gifts++; $('boxN').textContent = g.gifts + ' из ' + g.boxMax; bump($('boxes')); sfx('giftopen'); const p = b.gr.position.clone().setY(b.gr.position.y + 1); fx.burst({ p, n: 70, sp: 7, up: true, colors: ['#ffd76a', '#ff5a76', '#5fe0a8', '#7cc8ff'], life: 1.5, size: 0.5, g: 5, drag: 1.4 }); gsap.to(b.lid.position, { y: 4, x: 1.4, duration: 0.7, ease: 'power2.out' }); gsap.to(b.lid.rotation, { x: 5, z: 4, duration: 1 }); gsap.to(b.lid.scale, { x: 0, y: 0, z: 0, duration: 0.4, delay: 0.7 }); gsap.fromTo(b.gr.scale, { y: 0.6 }, { y: 0.95, duration: 0.6, ease: 'elastic.out(1.2,.4)' }); cheerFor(1.2); card('Предсказание из подарка', FORTUNES[b.i]); if (g.gifts === g.boxMax) gsap.delayedCall(6, () => card('Все сюрпризы найдены!', 'Семь из семи. Даже мамины тайники с конфетами теперь в опасности!')); }
export const cheerFor = (s) => { g.hero.state.cheer = true; cheerFor.t?.kill(); cheerFor.t = gsap.delayedCall(s, () => (g.hero.state.cheer = false)); };
function chatUpdate() { const el = $('bubble'); if (bubbleOver) { if (g.t > bubbleOver.t || g.busy || g.mode !== 'play') { bubbleOver = null; el.classList.remove('on'); return; } if (el.textContent !== bubbleOver.s) el.textContent = bubbleOver.s; const p = project(tmp.copy(bubbleOver.o.position).setY(bubbleOver.o.position.y + bubbleOver.h)); el.classList.toggle('on', !p.behind); el.style.transform = `translate(${clamp(p.x, 10, innerWidth - 240)}px,${clamp(p.y - 50, 120, innerHeight)}px)`; chatUpdate.c = null; return; } let best = null, bd = 6; if (g.mode === 'play' && !g.busy && !g.quest) for (const c of chat) { const d = c.o.position.distanceTo(g.hero.p); if (d < bd) { bd = d; best = c; } } if (best) { if (chatUpdate.c !== best) { chatUpdate.c = best; best.n = ((best.n ?? -1) + 1) % best.l.length; el.textContent = best.l[best.n]; speak(best.who, best.l[best.n]); sfx('pop', { v: 0.4, pitch: 1.4 }); if (best.st) { best.st.cheer = true; if (best.st !== actors.goat.st) gsap.delayedCall(2, () => (best.st.cheer = false)); } } const p = project(tmp.copy(best.o.position).setY(best.o.position.y + best.h)); el.classList.toggle('on', !p.behind); el.style.transform = `translate(${clamp(p.x, 10, innerWidth - 240)}px,${clamp(p.y - 50, 120, innerHeight)}px)`; } else { el.classList.remove('on'); chatUpdate.c = null; } }

// ================= cast =================
function makeActors() {
  const put = (name, o, x, z, face) => { o.group.position.set(x, groundY(x, z), z); o.group.rotation.y = face === undefined ? Math.atan2(-x, -z) : face; scene.add(o.group); o.st = { talk: false, cheer: false, speed: 0 }; actors[name] = o; o.name = name; return o; };
  const h = CH.makeHero(); scene.add(h.group); actors.hero = h; h.st = g.hero.state;
  const hat = makeHat(); put('hat', hat, 0, 0, 0); hat.group.visible = false;
  const near = (x, z, r, n, h = 3) => W.colliders.push(n ? { x, z, r, h, top: 1, bounce: n } : { x, z, r, h });
  put('ded', CH.makeDedMoroz(), ...SPOT.ded, 0.25); near(...SPOT.ded, 1, 'ded', 2.7); put('sneg', CH.makeSnegurochka(), 5.2, -36.5, 0.2); near(5.2, -36.5, 0.7, 'sneg', 2.1); put('master', CH.makeMaster(), 34.5, 0.4, -Math.PI / 2 - 0.3); near(34.5, 0.4, 0.7, 'master', 1.9);
  const sm = put('snowman', CH.makeSnowman(), ...SPOT.snowman, 1.2); sm.setAssembled(0); g.smCol = { x: SPOT.snowman[0], z: SPOT.snowman[1], r: 0.7, h: 3 }; W.colliders.push(g.smCol);
  const goat = put('goat', CH.makeGoat(), ...SPOT.goat, 0.7); near(...SPOT.goat, 0.6, 'goat', 1.9); g.tv = makeTV(); g.tv.group.position.set(-21.4, groundY(-21.4, -20.4), -20.4); g.tv.group.rotation.y = Math.PI / 4; scene.add(g.tv.group); near(-21.4, -20.4, 1.7); goat.st.cheer = true;
  const team = CH.makeSleighTeam(Q.low ? 1 : 2); team.group.position.set(SPOT.pad[0], groundY(...SPOT.pad), SPOT.pad[1]); team.group.rotation.y = -2.5; scene.add(team.group); team.st = { speed: 0, fly: 0 }; actors.team = team; near(SPOT.pad[0], SPOT.pad[1], 1.8); for (const d of [3, 6]) near(SPOT.pad[0] + Math.sin(-2.5) * d, SPOT.pad[1] + Math.cos(-2.5) * d, 1.4);
  const say1 = (o, l, hh) => chat.push({ o: o.group, l, h: hh, st: o.st, who: o.name.replace(/\d$/, '') });
  for (let i = 0; i < 3; i++) { const p = put('peng' + i, CH.makePenguin({ scarf: ['#e4263f', '#ffb92e', '#9b55ea'][i] }), 0, 0); p.move = (dt, t) => { const a = t * (0.32 + i * 0.05) + i * 2.1, r = 6.4 - i * 1.7, x = SPOT.pond[0] + Math.cos(a) * r, z = SPOT.pond[1] + Math.sin(a) * r; p.group.position.set(x, 0, z); p.group.rotation.y = -a; p.st.slide = Math.sin(t * 0.5 + i * 2) > 0.3 ? 1 : 0; p.st.speed = 2.4; }; say1(p, CHATTER.penguin, 1.6); }
  for (let i = 0; i < 2; i++) { const s = put('sold' + i, CH.makeToySoldier(), 0, 0); s.move = (dt, t) => { const u = (t * 0.045 + i * 0.5) % 1, a = u * TAU; s.group.position.set(Math.cos(a) * 25.5, 0, Math.sin(a) * 25.5); s.group.position.y = groundY(s.group.position.x, s.group.position.z); s.group.rotation.y = -a; s.st.speed = 1.6; }; say1(s, CHATTER.soldier, 2.5); }
  const b1 = put('bear', CH.makeBear(), 8.5, -23, 0.4); near(8.5, -23, 0.6, 'bear', 1.8); say1(b1, CHATTER.bear, 1.9); const b2 = put('bear2', CH.makeBear(), 19.5, 27, -2.2); near(19.5, 27, 0.6, 'bear2', 1.8); say1(b2, CHATTER.bear2, 1.9);
  const bal = CH.makeBalloon(); scene.add(bal.group); actors.balloon = bal; bal.st = {}; bal.move = (dt, t) => { const a = t * 0.02 + 2.2; bal.group.position.set(Math.cos(a) * 44, 23 + Math.sin(t * 0.3) * 2, Math.sin(a) * 44); };
  say1(actors.goat, CHATTER.goat, 1.6);
  for (const n of ['peng0', 'peng1', 'peng2', 'sold0', 'sold1']) { const a = actors[n], c = { x: 0, z: 0, r: 0.42, h: a.height * 0.95, top: 1, dyn: 1, bounce: n }, mv = a.move; W.colliders.push(c); a.move = (dt, t) => { mv(dt, t); c.x = a.group.position.x; c.z = a.group.position.z; }; }
  W.onDrop = dropped;
}
function portraits(list = ['ded', 'sneg', 'master', 'snowman', 'goat', 'hero', 'hat']) {
  const s = new THREE.Scene(), c = new THREE.PerspectiveCamera(30, 1, 0.1, 50); s.environment = scene.environment; s.environmentIntensity = 0.7; s.add(new THREE.HemisphereLight('#bcd0ff', '#8a5a9a', 1.3)); const d = new THREE.DirectionalLight('#ffe0b8', 2.6); d.position.set(-3, 4, 5); s.add(d);
  renderer.setPixelRatio(1); renderer.setSize(256, 256, false); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.setClearColor('#5a48c0', 1); const w0 = U.uWaves.value[0].clone(); U.uWaves.value[0].set(0, 0, 500, 0);
  for (const n of list) { const a = actors[n]; if (!a?.portrait) continue; const o = a.group, p = o.position.clone(), r = o.rotation.y; if (n === 'snowman') a.setAssembled(3); const vis = o.visible; o.visible = true; s.add(o); o.position.set(0, 0, 0); o.rotation.y = 0; a.update(0.016, 1, a.st); const t = a.portrait.target, D = a.portrait.dist * 1.05; c.position.set(t.x + D * 0.28, t.y + D * 0.06, t.z + D); c.lookAt(t); renderer.render(s, c); faces[n] = canvas.toDataURL('image/jpeg', 0.9); scene.add(o); o.position.copy(p); o.rotation.y = r; o.visible = vis; if (n === 'snowman') a.setAssembled(0); }
  U.uWaves.value[0].copy(w0); renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor('#000', 1);
}

// quest beacons: a beam of light and a turning star
const beacons = [];
function makeBeacons() { QUESTS.forEach((q, i) => { const gr = new THREE.Group(), [x, z] = q.at; const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.9, 22, 28, 1, true), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: U.uTime }, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec2 v; uniform float uTime; void main(){ float s=.6+.4*sin(v.x*44.+uTime*1.5+sin(v.y*8.-uTime*2.)); gl_FragColor=vec4(vec3(1.,.72,.25)*pow(1.-v.y,1.8)*s*.42,1.); }' })); beam.position.y = 11; const k = new Kit({ life: false }); k.add(G.tor(1.75, 0.09, 40, 8), '#ffcf57', { r: [Math.PI / 2, 0, 0], p: [0, 0.12, 0] }, 'glow'); const s = new Kit({ life: false }); s.add(G.star(0.62, 0.3, 0.2), '#ffbf2e', {}, 'glow'); const st = s.build(); st.position.y = q.markH ? q.markH - 1.3 : 3.6; gr.add(beam, k.build({ cast: false }), st); gr.position.set(x, groundY(x, z), z); scene.add(gr); beacons.push({ gr, st, i, k: 0 }); }); }
function beaconsUpdate(dt) { for (const b of beacons) { const on = g.mode === 'play' && !g.quest && questOpen(b.i); b.k = damp(b.k, on ? 1 : 0, 4, dt); b.gr.visible = b.k > 0.02; b.gr.scale.set(b.k, b.k, b.k); b.st.rotation.y = g.t * 2; }
  if (g.mode === 'play' && !g.busy && !g.quest) QUESTS.forEach((q, i) => { const d = Math.hypot(q.at[0] - g.hero.p.x, q.at[1] - g.hero.p.z); if (d > 6.5) q.armed = true; if (questOpen(i) && q.armed && d < (q.r || 2.9) && Math.abs(g.hero.p.y - groundY(...q.at)) < 2.5) { q.armed = false; runQuest(i); } }); }
async function runQuest(i) { g.quest = QUESTS[i]; run.last = PLACE[QUESTS[i].icon]; goal(null); $('card').hidden = true; try { await QUESTS[i].run(); } catch (e) { console.error(e); g.busy = false; g.region = null; follow(); } g.quest = null; g.uiHide = false; if (g.mode === 'play') nextGoal(); }
export function nextGoal() { const left = 5 - g.done.slice(0, 5).filter(Boolean).length; goal(g.done[5] ? 'Гуляй сколько хочешь: городок снова живой!' : left === 5 ? 'Нажми сюда или на значок: герой добежит сам' : left > 0 ? `Осталось звёзд: ${left}. Ищи золотые лучи!` : 'Все звёзды собраны! Беги к большой ёлке'); audio.music('explore'); audio.layers(g.stars); }

// a star returns: it rises, the camera pulls back, a wave of colour runs over the world
export async function giveStar(i, at, r, center) {
  g.busy = true; g.uiHide = true; meter(null); goal(null); hideKeys(); const h = g.hero, p = V(...at), k = new Kit({ life: false }); k.add(G.star(0.9, 0.42, 0.28), '#ffbf2e', {}, 'glow'); const st = k.build(); st.position.copy(p); st.scale.setScalar(0.01); scene.add(st); sfx('star'); cheerFor(3);
  const spinT = onTick((dt) => { st.rotation.y += dt * 4; if (Math.random() < dt * 40) fx.one(st.position.x + (Math.random() - 0.5) * 1.5, st.position.y + (Math.random() - 0.5) * 1.5, st.position.z + (Math.random() - 0.5) * 1.5, 0, -1, 0, GOLD, 1, 0.45, 1, 0.5, 1); });
  const dir = V(p.x - center[0], 0, p.z - center[1]); if (dir.length() < 1) dir.set(-center[0], 0, -center[1]); dir.normalize(); cine([p.x + dir.x * 7, p.y + 1.5, p.z + dir.z * 7], [p.x, p.y + 1, p.z], 1.1); gsap.to(st.scale, { x: 1.3, y: 1.3, z: 1.3, duration: 0.9, ease: 'back.out(3)' }); await tween(st.position, { y: p.y + 2.2, duration: 1.2, ease: 'power2.out' });
  audio.layers(i + 1); big('Плюс звезда!'); sfx('fanfare'); const w = U.uWaves.value[i + 1]; w.set(center[0], center[1], 0, 1); sfx('wave'); g.cam.shake = 0.5; fx.burst({ p: st.position, n: 160, sp: 16, colors: ['#ffd76a', '#fff', '#ff9ad0', '#8fe3ff'], life: 1.8, size: 0.7, drag: 1.6 });
  const out = V(-center[0], 0, -center[1]).normalize(), side = i === 2 ? 1 : 0; cine([center[0] + out.x * 31 + side * 6, 29, center[1] + out.z * 31], [center[0], 3, center[1]], 2.6, 'power2.out'); tween(w, { z: r, duration: 3.6, ease: 'power1.out' }).then(() => tween(w, { w: 0, duration: 0.8 }));
  g.done[i] = 1; report(); if (i === 1) W.factoryOn = true; gsap.to(sky.u.uMagic, { value: 0.15 + (g.stars + 1) * 0.14, duration: 3 }); await wait(3.1); spinT(); scene.remove(st); await flyStar(st.position); g.stars++; h.v.set(0, 0, 0); follow(); await wait(0.3); g.busy = false; g.uiHide = false;
}
async function flyStar(p) { const el = document.createElement('div'); el.className = 'fly'; el.innerHTML = `<svg viewBox="-50 -50 100 100" fill="url(#sg)" stroke="#fff3b0" stroke-width="3">${ICON.star}</svg>`; document.body.append(el); const s = project(p), r = starSpans[g.stars].getBoundingClientRect(), o = { x: clamp(s.x, 40, innerWidth - 40), y: clamp(s.y, 40, innerHeight - 40), r: 0 }; const u = () => (el.style.transform = `translate(${o.x}px,${o.y}px) rotate(${o.r}deg)`); u(); await tween(o, { x: r.x + r.width / 2, y: r.y + r.height / 2, r: 360, duration: 0.85, ease: 'power2.in', onUpdate: u }); el.remove(); starSpans[g.stars].classList.add('on'); sfx('right'); }

// ================= input =================
const keys = new Set(); const MOVE = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] }; let stick = null, look = null;
addEventListener('keydown', (e) => { if (e.code === 'Escape' && ['play'].includes(g.mode)) return pause($('menu').hidden); if (!$('menu').hidden) return; if (g.mode === 'title' && (e.key === 'Enter' || (e.code === 'Space' && e.target === document.body))) { e.preventDefault(); return start(); } if (dlg) { if (['Enter', 'Space', 'NumpadEnter'].includes(e.code)) { if (dlg.full && dlg.opts) { if (dlg.opts.length < 3 && document.activeElement?.parentElement !== $('opts')) { e.preventDefault(); $('opts').firstChild.click(); } } else { e.preventDefault(); if (!e.repeat) dlgNext(); } } return; } if (MOVE[e.code] || e.code === 'Space') { if (g.mode === 'play') e.preventDefault(); } if (e.key === 'Control' || e.key === 'Meta') { if (!e.repeat) soloCmd = true; return; } soloCmd = false; if (e.ctrlKey || e.metaKey) return; if (e.repeat) return; keys.add(e.code); if (e.code === 'Space' && g.mode === 'play') g.jumpQ = 0.14; if (e.code === 'KeyF') throwBall(); g.onKey?.(e.code); });
let soloCmd = false; addEventListener('keyup', (e) => { keys.delete(e.code); if ((e.key === 'Control' || e.key === 'Meta') && soloCmd) { soloCmd = false; runTo(g.target); } }); addEventListener('pointerdown', () => (soloCmd = false)); $('goal').addEventListener('click', () => runTo(g.target)); addEventListener('blur', () => { keys.clear(); stick = look = g.hold = null; $('stick').hidden = true; });
// Mouse: hold on the snow and the hero runs to the cursor, click a resident to throw a snowball, right button turns the camera.
// Touch: a drag anywhere is a joystick, a tap sends the hero there, a second finger turns the camera.
function tapWorld(x, y) { let best = null, bd = 70; const p = {}; for (const n in actors) { if (n === 'hero' || n === 'team' || n === 'balloon' || n === 'hat') continue; const a = actors[n]; if (a.group.position.distanceTo(g.hero.p) > 28) continue; project(tmp.copy(a.group.position).setY(a.group.position.y + (a.height || 1.6) * 0.55), p); const d = Math.hypot(p.x - x, p.y - y); if (!p.behind && d < bd) { bd = d; best = n; } } const fly = (o, y) => { if (!o.visible || o.position.distanceTo(g.hero.p) > 46) return; project(tmp.copy(o.position).setY(o.position.y + y), p); const d = Math.hypot(p.x - x, p.y - y0) * 1.1; if (!p.behind && d < bd) { bd = d; best = o; } }; const y0 = y; for (const f of W.floaters) if (f.userData.fall === undefined) { fly(f, 0); fly(f, 2.9); } if (best) { throwBall(best); return true; } return false; }
const goTo = (x, y) => { const p = groundPick(x, y); g.go = { x: p.x, z: p.z }; fx.burst({ p: V(p.x, groundY(p.x, p.z) + 0.2, p.z), n: 12, sp: 2.2, colors: ['#ffd76a'], life: 0.6, size: 0.35, up: true, g: 0 }); };
canvas.addEventListener('pointerdown', (e) => {
  try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ } if (dlg) { dlgNext(); return; }
  const o = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, mv: 0 }; if (g.onTap) { g.onTap(o.x, o.y); look ||= o; return; } if (g.mode !== 'play') return;
  if (e.pointerType === 'mouse') { if (e.button) look = o; else if (!g.hero.ride && (g.region || !tapWorld(o.x, o.y))) { goTo(o.x, o.y); g.hold = o; } } else if (!stick) stick = o; else if (!look) look = o; });
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') { g.ptr = { x: e.clientX, y: e.clientY }; if (g.region && !g.busy) g.hold = g.hold?.id === undefined ? { x: e.clientX, y: e.clientY } : g.hold; }
  if (g.hold?.id === e.pointerId) { g.hold.x = e.clientX; g.hold.y = e.clientY; }
  if (stick?.id === e.pointerId) { let dx = e.clientX - stick.x0, dy = e.clientY - stick.y0; const d = Math.hypot(dx, dy), m = 46; stick.mv = Math.max(stick.mv, d); if (stick.mv < 9) return; const s = $('stick'); if (s.hidden) { s.hidden = false; s.style.left = stick.x0 + 'px'; s.style.top = stick.y0 + 'px'; } if (d > m) { dx *= m / d; dy *= m / d; } stick.ix = dx / m; stick.iy = dy / m; s.firstChild.style.transform = `translate(${dx}px,${dy}px)`; }
  else if (look?.id === e.pointerId) { const dx = e.clientX - look.x, dy = e.clientY - look.y; look.x = e.clientX; look.y = e.clientY; g.onDrag?.(dx, dy); if (g.cam.mode === 'follow') { g.cam.yaw -= dx * 0.0055; g.cam.pitch = clamp(g.cam.pitch + dy * 0.004, 0.02, 1.15); g.cam.idle = 0; } } });
const up = (e) => { if (g.hold?.id === e.pointerId) g.hold = null; if (stick?.id === e.pointerId) { if (stick.mv < 9 && e.type === 'pointerup' && g.mode === 'play' && !g.busy && !g.onTap && (g.region || !tapWorld(e.clientX, e.clientY))) goTo(e.clientX, e.clientY); stick = null; $('stick').hidden = true; } else if (look?.id === e.pointerId) look = null; }; canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => { g.cam.dist = clamp(g.cam.dist + e.deltaY * 0.008, 5, 17); }, { passive: true });
$('jump').addEventListener('pointerdown', (e) => { e.preventDefault(); if (dlg) dlgNext(); else g.jumpQ = 0.14; });
$('throw').addEventListener('pointerdown', (e) => { e.preventDefault(); throwBall(); });
function readInput() { let x = 0, z = 0; for (const k of keys) if (MOVE[k]) { x += MOVE[k][0]; z += MOVE[k][1]; } if (stick) { x += stick.ix || 0; z += stick.iy || 0; } if (g.hero.ride && g.ptr && !x && !z) { x = clamp((g.ptr.x / innerWidth - 0.5) * 2.8, -1, 1); z = clamp((g.ptr.y / innerHeight - 0.5) * 2.8, -1, 1); } g.input.set(x + (g.bot?.x || 0), 0, z + (g.bot?.z || 0)); }

// ================= snowballs: aim at the nearest resident ahead, everyone answers =================
const balls = [];
export function throwBall(at) {
  const h = g.hero; if (g.mode !== 'play' || g.busy || h.ride || g.quest || (g.ballCd || 0) > g.t) return; g.ballCd = g.t + 0.32;
  let aim = null, bs = 1e9; const fx0 = Math.sin(h.yaw), fz0 = Math.cos(h.yaw); for (const n in actors) { if (n === 'hero' || n === 'hat') continue; const p = n === 'team' ? null : actors[n].group.position; if (!p) continue; const dx = p.x - h.p.x, dz = p.z - h.p.z, d = Math.hypot(dx, dz); if (d > 24 || d < 0.5 || p.y > 9) continue; const s = d * (2.2 - (dx * fx0 + dz * fz0) / d); if (s < bs) { bs = s; aim = n; } }
  for (const f of W.floaters) { if (!f.visible || f.userData.fall !== undefined) continue; const dx = f.position.x - h.p.x, dz = f.position.z - h.p.z, d = Math.hypot(dx, dz), c = (dx * fx0 + dz * fz0) / (d || 1); if (d > 40 || c < 0.5) continue; const s = d * (2.2 - c); if (s < bs) { bs = s; aim = f; } }
  if (at) aim = at;
  const m = (throwBall.proto ||= new Kit({ life: false }).add(new THREE.IcosahedronGeometry(0.2, 2), '#f4f8ff', {}, 'snow').build()).clone(); m.position.set(h.p.x, h.p.y + 1.35, h.p.z); scene.add(m); const t = aim?.isObject3D ? aim.position.clone().setY(aim.position.y + 1.6) : aim ? actors[aim].group.position.clone().add(V(0, Math.min(1.6, (actors[aim].height || 1.6) * 0.62), 0)) : V(h.p.x + fx0 * 13, groundY(h.p.x + fx0 * 13, h.p.z + fz0 * 13), h.p.z + fz0 * 13); if (aim) h.face = Math.atan2(t.x - h.p.x, t.z - h.p.z); const T = clamp(m.position.distanceTo(t) / (aim?.isObject3D ? 26 : 19), 0.18, 1.7); balls.push({ m, aim, t: T, v: V((t.x - m.position.x) / T, (t.y - m.position.y) / T + 8 * T, (t.z - m.position.z) / T) }); sfx('whoosh', { v: 0.45, pitch: 1.7 }); h.state.cheer = true; gsap.delayedCall(0.22, () => (h.state.cheer = false));
}
function ballsUpdate(dt) { for (const b of [...balls]) { b.v.y -= 16 * dt; b.m.position.addScaledVector(b.v, dt); b.t -= dt; if (b.t > 0 && b.m.position.y > groundY(b.m.position.x, b.m.position.z)) continue; balls.splice(balls.indexOf(b), 1); scene.remove(b.m); fx.burst({ p: b.m.position, n: 26, sp: 5, colors: ['#ffffff', '#cfe0ff'], gain: 1.1, life: 0.8, size: 0.5, kind: 2, g: 7 }); sfx('snapin', { v: 0.7, pitch: 1.2 }); if (b.aim?.isObject3D) { const f = b.aim, u = f.userData; if (f.visible && u.fall === undefined) { u.fall = -3; u.bal.visible = false; sfx('pop'); fx.burst({ p: V(f.position.x, f.position.y + 3, f.position.z), n: 60, sp: 8, colors: [u.color, '#ffffff'], life: 0.9, size: 0.5, g: 5 }); } continue; } const a = b.aim && actors[b.aim]; if (!a || a.group.position.distanceTo(b.m.position) > 3.2) continue; g.hits = (g.hits || 0) + 1; const s = a.group.scale; gsap.fromTo(s, { x: 1.28, y: 0.72, z: 1.28 }, { x: 1, y: 1, z: 1, duration: 0.9, ease: 'elastic.out(1.2,.3)', overwrite: true }); const L = HITS[b.aim.replace(/\d$/, '')] || HITS.any; const who = b.aim.replace(/\d$/, ''), line = L[(Math.random() * L.length) | 0]; speak(who, line); bubbleOver = { o: a.group, h: (a.height || 1.7) + 0.4, s: line, t: g.t + 2.8 }; if (g.hits === 10) { combo('Мастер спорта по снежкам!'); sfx('right'); } } }
let bubbleOver = null;

// ================= menu =================
let paused = false;
export function pause(on) { paused = on; $('menu').hidden = !on; keys.clear(); on ? audio.suspend() : audio.resume(); if (on) $('resume').focus({ preventScroll: true }); }
$('menuBtn').onclick = () => { sfx('click'); pause(true); }; $('resume').onclick = () => { pause(false); sfx('click'); }; $('restart').onclick = $('again').onclick = () => location.reload();
$('snd').onclick = () => { audio.init(); audio.setMuted(!audio.muted); $('snd').classList.toggle('muted', audio.muted); $('snd').setAttribute('aria-label', audio.muted ? 'Включить звук' : 'Выключить звук'); store.set('nf-m', audio.muted ? 1 : 0); };
$('vol').oninput = (e) => { audio.setVolume(e.target.value / 100); store.set('nf-v', e.target.value); };
$(Q.low ? 'qLo' : 'qHi').classList.add('on'); const setQ = (q) => () => { if ((q === 'low') === Q.low) return; store.set('nf-q', q); if (g.stars === 0 || $('qHi').dataset.sure === q) location.reload(); else { $('qHi').dataset.sure = q; $('help').innerHTML = '<li>Картинка сменится после перезапуска, игра начнётся сначала. Нажми ещё раз, чтобы подтвердить.</li>'; } }; $('qHi').onclick = setQ('high'); $('qLo').onclick = setQ('low');
$('help').innerHTML = touch ? '<li>Коснись снега: герой добежит сам</li><li>Веди пальцем: бег, как джойстиком</li><li>Коснись жителя или летающего подарка: полетит снежок</li><li>Кнопка прыжка дважды: ещё выше, хоть на крышу</li><li>Коснись значка задания: дорогу найдём сами</li>' : `<li><kbd>Мышь</kbd>зажми на снегу, и герой побежит за курсором</li><li><kbd>Клик</kbd>по жителю: снежок, по значку: добежит сам</li><li><kbd>${CMD}</kbd>бежать к ближайшей цели</li><li><kbd>← ↑ ↓ →</kbd>тоже бег</li><li><kbd>Пробел</kbd>прыжок, второй раз в воздухе: ещё выше</li><li>По подаркам на крышу, с крыши на летающий подарок</li><li><kbd>Правая кнопка</kbd>поворот камеры</li>`;
document.addEventListener('visibilitychange', () => { if (document.hidden) { audio.suspend(); if (!run.done) report(); } else if (!paused) audio.resume(); });
document.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse' && e.target.closest?.('.btn,.round')) sfx('hover', { v: 0.4 }); });

// ================= the cursor, sparks =================
function mitten(aim) { const c = document.createElement('canvas'); c.width = c.height = 48; const x = c.getContext('2d'); x.lineJoin = 'round'; x.translate(3, 2); x.rotate(-0.42); x.translate(-3, 5); x.lineWidth = 3; x.strokeStyle = '#4a0716'; x.fillStyle = '#f0324b'; x.beginPath(); x.moveTo(8, 27); x.lineTo(6, 8); x.quadraticCurveTo(6, 0, 13, 0); x.quadraticCurveTo(22, 0, 22, 9); x.lineTo(23, 14); x.quadraticCurveTo(29, 9, 32, 13); x.quadraticCurveTo(33, 17, 23, 27); x.closePath(); x.stroke(); x.fill(); x.fillStyle = '#ffffff70'; x.beginPath(); x.ellipse(11, 7, 2.2, 5, 0.15, 0, 7); x.fill(); x.fillStyle = '#ffd257'; x.beginPath(); for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU - 1.57, r = i % 2 ? 2 : 4.4; x.lineTo(15.5 + Math.cos(a) * r, 17 + Math.sin(a) * r); } x.fill(); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(5, 26, 21, 8, 4); x.stroke(); x.fill(); if (aim) { x.fillStyle = '#eaf4ff'; x.strokeStyle = '#4a6fb8'; x.lineWidth = 2; x.beginPath(); x.arc(13, 3, 8, 0, 7); x.fill(); x.stroke(); } return `url(${c.toDataURL()}) 8 4, ${aim ? 'pointer' : 'auto'}`; }
document.documentElement.style.setProperty('--cur', mitten(false)); document.documentElement.style.setProperty('--cur2', mitten(true));
const SP = [`<svg viewBox="-50 -50 100 100" fill="#ffd257">${ICON.star}</svg>`, `<svg viewBox="-50 -50 100 100"><use href="#fl"/></svg>`];
function spark(x, y, n, ring) { if (calm) return; if (ring) { const r = document.createElement('i'); r.className = 'spark ring'; document.body.append(r); r.animate([{ transform: `translate(${x}px,${y}px) scale(.2)`, opacity: 1 }, { transform: `translate(${x}px,${y}px) scale(1.25)`, opacity: 0 }], { duration: 450, easing: 'ease-out' }).onfinish = () => r.remove(); } for (let i = 0; i < n; i++) { const e = document.createElement('i'), a = Math.random() * TAU, d = ring ? 26 + Math.random() * 34 : 10; e.className = 'spark'; e.innerHTML = SP[i % 2]; document.body.append(e); e.animate([{ transform: `translate(${x}px,${y}px) scale(.3)`, opacity: 1 }, { transform: `translate(${x + Math.cos(a) * d}px,${y + Math.sin(a) * d + 14}px) scale(${ring ? 1 : 0.6}) rotate(160deg)`, opacity: 0 }], { duration: ring ? 620 : 520, easing: 'ease-out' }).onfinish = () => e.remove(); } }
let trail = 0, tx0 = 0, ty0 = 0; addEventListener('pointerdown', (e) => { spark(e.clientX, e.clientY, 6, true); if (e.pointerType !== 'mouse') { try { navigator.vibrate?.(8); } catch { /* not supported */ } } }, { passive: true });
addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') return; trail += Math.hypot(e.clientX - tx0, e.clientY - ty0); tx0 = e.clientX; ty0 = e.clientY; if (trail > 90) { trail = 0; spark(e.clientX + 6, e.clientY + 8, 1); } }, { passive: true });
setInterval(() => { if (touch || g.mode !== 'play' || !g.ptr) return; let on = !!g.onTap; if (!g.quest) { const p = {}; for (const n in actors) { if (n === 'hero' || n === 'team' || n === 'balloon' || n === 'hat') continue; const a = actors[n]; if (a.group.position.distanceTo(g.hero.p) > 28) continue; project(tmp.copy(a.group.position).setY(a.group.position.y + (a.height || 1.6) * 0.55), p); if (!p.behind && Math.hypot(p.x - g.ptr.x, p.y - g.ptr.y) < 70) on = true; } } document.body.classList.toggle('aim', on); }, 120);
const setTalk = (on) => { audio.talk = on; if (!on) audio.hush(); store.set('nf-t', on ? 1 : 0); $('tOn').classList.toggle('on', on); $('tOff').classList.toggle('on', !on); }; $('tOn').onclick = () => setTalk(true); $('tOff').onclick = () => setTalk(false); setTalk(store.get('nf-t') !== '0');

// ================= results for the author =================
// Only on the public site, and the title screen says so: name, progress and score, one record per play.
const REPORT = location.hostname === 'mikhailmsh.github.io' ? 'https://fabrika-chudes-2027.netlify.app/api/run' : null;
const run = { id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => (b % 36).toString(36)).join(''), seq: 0, last: '' }; const PLACE = { snowman: 'Снеговик', gift: 'Фабрика', crystal: 'Мелодия', sleigh: 'Сани', meme: 'Мемы', tree: 'Ёлка' };
export function report(extra = {}) {
  Object.assign(run, extra); if (!REPORT || !run.on) return; const body = JSON.stringify({ id: run.id, seq: ++run.seq, name: g.name, stars: g.done.filter(Boolean).length, last: run.last, done: !!run.done, fate: run.fate || '', time: Math.round(g.playTime), memes: g.st.meme, notes: g.st.note, hits: g.hits || 0, gifts: g.gifts, phone: touch });
  fetch(REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {}); // the game never waits for it
}

// ================= flow =================
const titleShot = () => (portrait() ? { p: [0, 74, 372], t: [0, -4, 0], s: [0, 0.2] } : { p: [0, 80, 318], t: [0, 2, 0], s: [-0.2, 0] });
function title() { g.mode = 'title'; const w = U.uWaves.value[0]; w.set(0, 0, 220, 0); setInside(0); const s = titleShot(), c = g.cam; c.mode = 'cine'; c.pos.set(...s.p); c.tgt.set(...s.t); c.shift = s.s; for (const b of beacons) b.gr.visible = false; g.titleOrb = onTick(() => { const q = titleShot(), a = Math.sin(g.t * 0.12) * 0.22; c.shift = q.s; c.pos.set(Math.sin(a) * q.p[2], q.p[1] + Math.sin(g.t * 0.3) * 4, Math.cos(a) * q.p[2]); }); $('title').hidden = false; $('name').value = ''; try { localStorage.removeItem('nf-n'); localStorage.removeItem('nf-l'); } catch { /* private mode */ } $('snd').hidden = false; $('loader').classList.add('out'); document.body.classList.remove('loading'); audio.music('title'); }
async function start() {
  if (g.mode !== 'title') return; g.mode = 'intro'; setTimeout(async () => { const first = clip('ded', 'Хо-хо! Наконец-то! Ты и есть наш герой!'); if (first) audio.preload(first); for (const id of CLIPS) { if (!audio.talk) break; try { await (await fetch(`./voice/${id}.mp3`)).arrayBuffer(); } catch { break; } } }, 600); g.name = $('name').value.replace(/\s+/g, ' ').trim().slice(0, 16); $('name').blur(); report({ on: true }); audio.init(); sfx('click'); gsap.to($('title'), { opacity: 0, duration: 0.5, onComplete: () => ($('title').hidden = true) }); g.titleOrb(); const c = g.cam; const sh = { x: c.shift[0], y: c.shift[1] }; gsap.to(sh, { x: 0, y: 0, duration: 1, onUpdate: () => (c.shift = [sh.x, sh.y]) });
  // shake the globe
  await cine([0, 70, portrait() ? 340 : 290], [0, 0, 0], 0.9); sfx('shake'); audio.music(null); const o = { a: 0 }; gsap.to(snow.u.uSwirl, { value: 1.6, duration: 1.1, ease: 'power2.in' }); await tween(o, { a: 1, duration: calm ? 0.6 : 1.5, ease: 'none', onUpdate: () => { const k = Math.sin(o.a * Math.PI) * (calm ? 0.02 : 0.11), s = Math.sin(o.a * 34) * k; globe.rotation.z = s; world3.rotation.z = s; c.tgt.x = Math.sin(o.a * 34 + 1) * k * 40; } }); globe.rotation.z = world3.rotation.z = 0;
  // lights go out, the stars escape
  const w = U.uWaves.value[0]; sfx('wrong'); for (let i = 0; i < 5; i++) fx.burst({ p: V(Math.sin(i * 1.3) * 30, 20, Math.cos(i * 1.3) * 30), n: 40, sp: 30, colors: ['#ffd76a'], life: 1.6, size: 7, drag: 1 }); gsap.to(globe.night.u.uMagic, { value: 0, duration: 1.4 }); sky.u.uMagic.value = 0.08; await tween(w, { z: -20, duration: 1.4, ease: 'power2.in' }); gsap.to(snow.u.uSwirl, { value: 0, duration: 5, ease: 'power1.out' });
  // dive through the glass
  sfx('whoosh'); await cine([0, 34, 104], [0, 8, 10], 1.8, 'power2.in'); $('veil').style.background = '#eaf3ff'; post.u.uFlash.value = 1; sfx('portal'); setInside(1); g.hero.yaw = Math.PI; w.set(0, 39, 0, 0); c.pos.set(24, 24, 74); c.tgt.set(0, 8, 0); audio.layers(0); audio.music('explore'); gsap.to(post.u.uFlash, { value: 0, duration: 1.6 }); gsap.to(post.u.uFrost, { value: 0.55, duration: 0.1 }); gsap.to(post.u.uFrost, { value: 0, duration: 7, delay: 2 }); gsap.to(w, { z: 10, duration: 3, delay: 1 }); $('menuBtn').hidden = false;
  await cine([-7, 6.5, 49], [0, 3, 34], 3.6, 'power2.inOut'); g.mode = 'play'; g.busy = true; $('hud').hidden = false; goal(null); document.addEventListener('pointerdown', () => audio.init(), { once: true });
  g.hero.face = Math.atan2(SPOT.ded[0] - 0, SPOT.ded[1] - 39); fixed([-2.4, 3.6, 41.5], [2.4, 2.4, 33], 2.2); await wait(0.7);
  await say([['ded', `Хо-хо! ${g.name ? g.name + ', наконец-то! Ты' : 'Наконец-то! Ты'} и есть наш герой!`, 'Хо-хо! Наконец-то! Ты и есть наш герой!'], ['ded', 'Кажется, в новогоднем городке что-то пошло не так! Шар встряхнули, гирлянды погасли, а оливье замёрзло прямо в тазике!'], ['ded', 'Помоги вернуть волшебство! Пять коротких заданий, и можно наряжать ёлку. Письмо из Хогвартса не пришло, зато мандарины уже здесь!'], ['hero', 'Уже бегу! Только доем мандаринку. Ладно, две.']]);
  follow(0); $('jump').hidden = $('throw').hidden = !touch; showKeys(touch ? '<span>Коснись снега или веди пальцем: бег</span><span>Прыгай дважды: достанешь до крыши!</span>' : `<span><kbd>${CMD}</kbd>бежать к цели</span><span><kbd>Мышь</kbd>зажми, и герой побежит за курсором</span><span><kbd>Клик</kbd>по жителю или шарику: снежок!</span><span><kbd>Пробел</kbd>дважды: на крышу!</span>`, 14); $('boxN').textContent = '0 из ' + g.boxMax; nextGoal();
}
$('start').onclick = start;
export async function portalJump(i) { g.busy = true; sfx('teleport'); const h = g.hero; await tween(post.u.uFlash, { value: 1, duration: 0.35 }); const o = W.portals[1 - i], d = V(-o.position.x, 0, -o.position.z).normalize(); h.p.set(o.position.x + d.x * 3, 0, o.position.z + d.z * 3); h.p.y = groundY(h.p.x, h.p.z); h.v.set(0, 0, 0); h.yaw = Math.atan2(d.x, d.z); h.face = undefined; const c = g.cam; follow(h.yaw + Math.PI); c.lag = 1; c.pos.set(h.p.x - d.x * 9, h.p.y + 4, h.p.z - d.z * 9); c.tgt.copy(h.p); g.portalCd = 1.5; fx.burst({ p: h.p.clone().setY(h.p.y + 1), n: 60, sp: 7, colors: ['#c9a0ff', '#8fe3ff', '#fff'], life: 1, size: 0.5 }); gsap.to(post.u.uFlash, { value: 0, duration: 0.6 }); g.busy = false; }

// ================= main loop =================
let world3, puffT = 0, slow = 0, perfN = 0, perfT = 0;
function update(dt) {
  g.t += dt; gt += dt; U.uTime.value = g.t; gsap.updateRoot(gt); readInput(); dlgUpdate(dt); if (g.mode === 'play' && !paused && !g.done[5]) g.playTime += dt;
  if (W) { W.update(dt, g.t); if (g.mode !== 'title' && g.mode !== 'intro') heroUpdate(dt); else { g.hero.p.y = groundY(g.hero.p.x, g.hero.p.z); actors.hero.group.position.copy(g.hero.p); actors.hero.group.rotation.y = g.hero.yaw; }
    for (const n in actors) { const a = actors[n]; a.move?.(dt, g.t); const far = a.group.position.distanceToSquared(camera.position) > 8100; if (!far || a.fl++ % 4 === 0 || a.fl === undefined) { a.fl ??= 0; a.update(dt, g.t, a.st); } }
    for (const f of [...g.ticks]) f(dt); flakesUpdate(dt); boxesUpdate(dt); peelUpdate(); ballsUpdate(dt); beaconsUpdate(dt);
    if (g.inside > 0.5) { puffT -= dt; if (puffT < 0) { puffT = 0.22; const c = W.chimneys[(Math.random() * W.chimneys.length) | 0], a = U.uWaves.value.some((w) => Math.hypot(w.x - c.x, w.y - c.z) < w.z); if (a) for (let i = 0; i < 2; i++) fx.one(c.x, c.y, c.z, 0.5 + Math.random(), 1.6, 0.4, SMOKE, 4.5, 2.2, 0.3, -0.1, 2, i * 0.3); } }
    g.portalCd = (g.portalCd || 0) - dt; if (g.mode === 'play' && !g.busy && !g.quest && g.portalCd < 0) W.portals.forEach((p, i) => { if (Math.hypot(p.position.x - g.hero.p.x, p.position.z - g.hero.p.z) < 1.1 && Math.abs(p.position.y - 2 - g.hero.p.y) < 2) portalJump(i); });
    for (const l of points) { const w = U.uWaves.value, on = Math.max(...w.map((v) => (Math.hypot(v.x - l.position.x, v.y - l.position.z) < v.z - 4 ? 1 : 0))); l.intensity = damp(l.intensity, on * l.userData.i, 2, dt); }
    const T = W.train; T.speed = T.hold ? 0 : damp(T.speed, 0.35 + g.stars * 0.25, 1, dt);
  }
  if (touch && g.mode === 'play') { const q = g.quest?.icon, busy = g.busy; $('jump').hidden = busy || (q && q !== 'snowman' && q !== 'gift') || false; $('throw').hidden = busy || !!q; }
  camUpdate(dt); marksUpdate(); chatUpdate(); snow.u.uFall.value += dt * (g.inside > 0.5 ? 1 : 5); if (g.inside > 0.5) snow.u.uC.value.copy(camera.position).setY(camera.position.y + 4);
  const f = g.inside > 0.5 ? (g.hero.ride ? actors.team.group.position : g.cam.mode === 'cine' ? g.cam.tgt : g.hero.p) : ZERO, R = g.inside > 0.5 ? (g.cam.mode === 'cine' || g.hero.ride ? 46 : 30) : 90; const cam = sun.shadow.camera; if (cam.right !== R) { Object.assign(cam, { left: -R, right: R, top: R, bottom: -R, near: 1, far: 240 }); cam.updateProjectionMatrix(); } const tx = (R * 2) / Q.shadow * 8; sun.target.position.set(Math.round(f.x / tx) * tx, 0, Math.round(f.z / tx) * tx); sun.position.copy(sun.target.position).addScaledVector(sunDir, 1.7);
  if (W?.pond.isReflector || W?.pond.type === 'Reflector') W.pond.visible = camera.position.distanceTo(W.pond.position) < 60 || g.inside < 0.5; fx.update(dt);
}
const SMOKE = new THREE.Color('#8f86c4').multiplyScalar(0.8), ZERO = V();
const draw = (dt = 0.016) => { fx.flush(); if (Q.low && (drawN++ % 2 === 0 || TEST)) renderer.shadowMap.needsUpdate = true; post.render(dt); };
let drawN = 0;
let last = 0;
function frame(now) {
  requestAnimationFrame(frame); const raw = Math.min(0.25, (now - last) / 1000); last = now; if (paused || document.hidden) return; const n = raw > 0.045 ? 2 : 1, dt = Math.min(raw, 0.1) / n; for (let i = 0; i < n; i++) update(dt); draw(dt);
  if (g.mode === 'play' && raw < 0.2) { perfT += raw; if (++perfN >= 70) { const ms = (perfT / perfN) * 1000; perfN = perfT = 0; slow = ms > 26 ? slow + 1 : 0; if (slow >= 2 && Q.dpr > 0.75) { slow = 0; if (Q.reflect && Q.dpr < 1.2) { Q.reflect = false; W.pond.onBeforeRender = () => {}; } Q.dpr = Math.max(0.7, Q.dpr * 0.82); resize(); } } }
}
const step = async (p, s) => { $('loadBar').style.width = p + '%'; if (s) $('loadText').textContent = s; await new Promise((r) => setTimeout(r, 30)); };
async function boot() {
  await step(64); try { await Promise.all([document.fonts.load('900 40px Unbounded', 'Фабрика'), document.fonts.load('700 20px Unbounded', '2027')]); } catch { /* fallback fonts */ }
  resize(); scene.environment = makeEnv(renderer); scene.environmentIntensity = 0.55; world3 = new THREE.Group(); scene.add(world3); await step(68, 'Строим городок…'); W = makeWorld(world3, Q);
  await step(80, 'Развешиваем гирлянды…'); fx = new Particles(Q.low ? 7000 : 12000); scene.add(fx.m); snow = makeSnow(Q.low ? 1700 : 4200); sky = makeSky(); globe = makeGlobe(); scene.add(snow, sky, globe); makeFlakes(); makeBoxes();
  await step(86, 'Будим Деда Мороза…'); makeActors(); makeBeacons(); marksInit(); portraits(); prints = new THREE.InstancedMesh(new THREE.CircleGeometry(0.16, 12).rotateX(-Math.PI / 2).scale(1, 1, 1.5), new THREE.MeshBasicMaterial({ color: '#5566b0', transparent: true, opacity: 0.32, depthWrite: false }), 110); prints.frustumCulled = false; spin.scale.setScalar(0); spin.updateMatrix(); for (let i = 0; i < 110; i++) prints.setMatrixAt(i, spin.matrix); scene.add(prints);
  await step(93, 'Настраиваем колокольчики…'); resize(); post = makePost(renderer, scene, camera, Q); post.setPixelRatio(Q.dpr); resize(); const v = store.get('nf-v'); if (v) { $('vol').value = v; } audio.setVolume($('vol').value / 100); if (store.get('nf-m') === '1') { audio.setMuted(true); $('snd').classList.add('muted'); }
  setInside(1); U.uWaves.value[0].set(0, 0, 200, 0); renderer.compile(scene, camera); update(0.016); g.cam.pos.set(24, 24, 74); g.cam.tgt.set(0, 8, 0); camera.position.copy(g.cam.pos); camera.lookAt(g.cam.tgt); draw(); await step(97); for (const n of ['vzhuh', 'zhdun', 'music', 'harold', 'chill', 'nyan']) setTimeout(() => (new Image().src = `./memes/${n}.jpg`), 2500); await step(100, 'Готово!'); title(); update(0.016); draw(); window.addEventListener('resize', resize);
  window.GAME = { voiceId, say, setInside, groundPick, goTo, g, update, render: draw, renderer, audio, start, QUESTS, SPOT, say, actors, W, U, dlgNext, scene, camera, flakes, boxes, finale, runQuest, throwBall, get dlg() { return dlg; } }; if (TEST) { $('loader').style.display = 'none'; } else { last = performance.now(); requestAnimationFrame(frame); } window.READY = true;
}
export const spots = SPOT; export { groundY, gsap, audio, V, post, touch, starSpans, GLOBE, store };
boot().catch((e) => { console.error(e); $('loadText').textContent = 'Что-то замело дорогу. Обнови страницу, и попробуем снова.'; });
