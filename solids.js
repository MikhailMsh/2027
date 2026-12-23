// Things you can bump into, climb and ride: oriented boxes, gable roofs, round tops. Boxes may move and carry the hero.
import { groundY } from './world.js?v=4cd1fdff';
const STEP = 0.36, BODY = 1.5;

export function makeSolids(colliders) {
  const list = [];
  const pose = (s, x, z, ry) => { s.x = x; s.z = z; s.ry = ry; s.c = Math.cos(ry); s.s = Math.sin(ry); return s; };
  // top is a height; for a roof it is the ridge and `eave` is the height at the edge
  const box = (x, z, ry, w, d, y0, top, o = {}) => { const s = pose({ hw: w / 2, hd: d / 2, y0, top, on: true, ...o }, x, z, ry); s.rad = Math.hypot(s.hw, s.hd); list.push(s); return s; };
  // the same curve as the snow on the roof: a quadratic Bezier from the eave to the ridge
  const topAt = (s, lx) => { if (s.eave === undefined) return s.top; const a = s.hw, b = s.hw * 0.32, x = Math.min(a, Math.abs(lx)), h = s.top - s.eave, A = a - 2 * b, B = 2 * (b - a), D = Math.max(0, B * B - 4 * A * (a - x)), t = (-B - Math.sqrt(D)) / (2 * A); return s.eave + h * (2 * (1 - t) * t * 0.45 + t * t); };
  const toLocal = (s, x, z) => { const dx = x - s.x, dz = z - s.z; return [dx * s.c - dz * s.s, dx * s.s + dz * s.c]; };
  const toWorld = (s, lx, lz) => [s.x + lx * s.c + lz * s.s, s.z - lx * s.s + lz * s.c];

  /** The highest thing under the feet that is not above them (plus a small step). */
  function floor(x, z, y, step = STEP) {
    let best = groundY(x, z), on = null;
    for (const s of list) { if (!s.on) continue; const dx = x - s.x, dz = z - s.z, R = s.rad + 0.2; if (dx > R || dx < -R || dz > R || dz < -R) continue; const [lx, lz] = toLocal(s, x, z); if (Math.abs(lx) > s.hw + 0.12 || Math.abs(lz) > s.hd + 0.12) continue; const t = topAt(s, lx); if (t > best && t <= y + step) { best = t; on = s; } }
    for (const c of colliders) { if (!c.top) continue; const dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz > c.r * c.r) continue; const t = groundY(c.x, c.z) + c.h; if (t > best && t <= y + step) { best = t; on = c; } }
    return { y: best, on };
  }
  /** Push a circle out of everything it cannot step over. Returns what it touched. */
  function collide(p, r, y = 0) {
    let hit = null;
    for (const c of colliders) { if (c.nav || c.off) continue; const dx = p.x - c.x, dz = p.z - c.z, R = c.r + r; if (dx > R || dx < -R || dz > R || dz < -R) continue; const d2 = dx * dx + dz * dz; if (d2 < R * R && y < groundY(c.x, c.z) + c.h - (c.top ? STEP : 0)) { const d = Math.sqrt(d2) || 0.01; p.x = c.x + (dx / d) * R; p.z = c.z + (dz / d) * R; hit = c; } }
    for (const s of list) {
      if (!s.on) continue; const dx = p.x - s.x, dz = p.z - s.z, R = s.rad + r; if (dx > R || dx < -R || dz > R || dz < -R || y + BODY < s.y0) continue;
      let [lx, lz] = toLocal(s, p.x, p.z); const ax = s.hw + r - Math.abs(lx), az = s.hd + r - Math.abs(lz); if (ax <= 0 || az <= 0 || y > topAt(s, lx) - STEP) continue;
      const m = s.eave === undefined ? 9 : 0.14; if (ax < az) lx += (lx < 0 ? -1 : 1) * Math.min(ax, m); else lz += (lz < 0 ? -1 : 1) * Math.min(az, m);
      [p.x, p.z] = toWorld(s, lx, lz); hit = s;
    }
    return hit;
  }
  /** Is this point inside something? For clicks on roofs and gifts. */
  const inside = (x, y, z) => { for (const s of list) { if (!s.on || y < s.y0) continue; const dx = x - s.x, dz = z - s.z; if (dx * dx + dz * dz > s.rad * s.rad) continue; const [lx, lz] = toLocal(s, x, z); if (Math.abs(lx) < s.hw && Math.abs(lz) < s.hd && y < topAt(s, lx)) return s; } return null; };
  return { list, box, pose, topAt, toLocal, toWorld, floor, collide, inside };
}
