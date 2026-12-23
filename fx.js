// Sky, snow, particles, snow globe, post-processing.
import { THREE, U, Kit, G, TAU, rng, clamp } from './lib.js?v=4cd1fdff';

// ---------- particles: one draw call, motion is solved in the vertex shader ----------
export class Particles {
  constructor(n = 9000) {
    this.n = n; this.i = 0; this.time = 0;
    const g = (this.g = new THREE.BufferGeometry());
    const A = (name, s) => { const a = new THREE.BufferAttribute(new Float32Array(n * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.o = A('position', 3); this.v = A('aV', 3); this.c = A('aC', 3); this.d = A('aD', 4); this.e = A('aE', 3);
    for (let i = 0; i < n; i++) this.d.array[i * 4] = -999;
    this.u = { uT: { value: 0 }, uS: { value: 800 } };
    this.m = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec3 aV, aC, aE; attribute vec4 aD; uniform float uT, uS; varying vec4 vC; varying float vK, vA, vR;
        void main(){ float t = uT - aD.x, life = aD.y; if (t < 0. || t > life) { gl_Position = vec4(2.,2.,2.,1.); gl_PointSize = 0.; return; }
          float k = max(aD.w, .001); vec3 p = position + aV * (1. - exp(-k*t)) / k; p.y -= aE.x * t * t * .5;
          float q = t / life; vK = aE.y; vR = position.x*7. + t*3.;
          vA = smoothstep(0., .06, q) * (1. - smoothstep(.55, 1., q)); if (vK > .5 && vK < 1.5) vA *= .65 + .35 * sin(t*22. + position.x*9.);
          float z = vK > 1.5 ? 1. + q * 1.8 : 1. - .45*q; vC = vec4(aC, 1.);
          vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv; gl_PointSize = min(aD.z * z * uS / max(.5, -mv.z), 260.); }`,
      fragmentShader: `varying vec4 vC; varying float vK, vA, vR;
        void main(){ vec2 p = gl_PointCoord * 2. - 1.; float r = length(p), a;
          if (vK < .5) { a = exp(-r*r*5.) * 1.25 * smoothstep(1., .7, r); gl_FragColor = vec4(vC.rgb * a * vA, 0.); }
          else if (vK < 1.5) { float c = cos(vR), s = sin(vR); p = mat2(c,-s,s,c) * p; a = max(0., 1. - abs(p.x*p.y)*26. - r) * 1.5 + exp(-r*r*14.); gl_FragColor = vec4(vC.rgb * a * vA * smoothstep(1.,.8,r), 0.); }
          else { a = smoothstep(1., .1, r) * .42 * vA; gl_FragColor = vec4(vC.rgb * a, a); } }`,
    }));
    this.m.frustumCulled = false; this.m.renderOrder = 5; this.lo = 1e9; this.hi = -1;
  }
  // v: [x,y,z] base velocity, sp: random spherical speed, kind: 0 glow, 1 star glint, 2 smoke/snow puff
  one(x, y, z, vx, vy, vz, col, life, size, drag = 1, grav = 0, kind = 0, delay = 0) {
    const i = this.i; this.i = (i + 1) % this.n;
    this.o.setXYZ(i, x, y, z); this.v.setXYZ(i, vx, vy, vz); this.c.setXYZ(i, col.r, col.g, col.b);
    this.d.setXYZW(i, this.time + delay, life, size, drag); this.e.setXYZ(i, grav, kind, 0);
    this.lo = Math.min(this.lo, i); this.hi = Math.max(this.hi, i);
  }
  burst({ p, n = 20, sp = 4, v = [0, 0, 0], colors = ['#ffd76a'], life = 1, size = 0.35, drag = 2, g = 2, kind = 1, gain = 2, r = 0, delay = 0, up = false }) {
    const cs = colors.map((c) => (Particles.C[c + gain] ||= new THREE.Color(c).multiplyScalar(gain)));
    for (let i = 0; i < n; i++) {
      const th = Math.random() * TAU, u = up ? Math.random() : Math.random() * 2 - 1, q = Math.sqrt(1 - u * u), s = sp * (0.35 + 0.65 * Math.random());
      const dx = Math.cos(th) * q, dz = Math.sin(th) * q;
      this.one(p.x + dx * r, p.y + u * r, p.z + dz * r, v[0] + dx * s, v[1] + u * s, v[2] + dz * s, cs[(Math.random() * cs.length) | 0], life * (0.6 + 0.6 * Math.random()), size * (0.5 + Math.random()), drag, g, kind, delay);
    }
  }
  firework(p, cols, n = 220, sp = 26, size = 0.95, delay = 0) {
    const c = cols.map((x) => new THREE.Color(x).multiplyScalar(3.4)), ring = Math.random() < 0.3;
    for (let i = 0; i < n; i++) {
      const u = 1 - (2 * (i + 0.5)) / n, th = i * 2.39996, q = Math.sqrt(1 - u * u), s = sp * (ring ? 1 : 0.86 + 0.14 * Math.random());
      const w = ring ? 0.15 * u : u; this.one(p.x, p.y, p.z, Math.cos(th) * q * s, w * s, Math.sin(th) * q * s, c[i % c.length], 1.5 + Math.random() * 1.3, size * (0.7 + 0.6 * Math.random()), 1.9, 2.4, i % 3 ? 0 : 1, delay);
    }
  }
  // particles fly out of one point and freeze into the shape of a text, facing the camera
  text(str, center, right, scale, cols, delay = 0, life = 4.5) {
    const cv = document.createElement('canvas'); cv.width = 420; cv.height = 90; const x = cv.getContext('2d');
    x.font = '900 70px Unbounded, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(str, 210, 48, 410);
    const d = x.getImageData(0, 0, 420, 90).data, c = cols.map((k) => new THREE.Color(k).multiplyScalar(3)), step = str.length > 6 ? 4 : 5, k = 2.6;
    for (let j = 0; j < 90; j += step) for (let i = 0; i < 420; i += step) if (d[(j * 420 + i) * 4 + 3] > 120) {
      const u = (i - 210) * scale, y = (48 - j) * scale;
      this.one(center.x, center.y, center.z, right.x * u * k, y * k, right.z * u * k, c[(Math.random() * c.length) | 0], life * (0.85 + 0.25 * Math.random()), 1.15, k, 0.12, Math.random() < 0.35 ? 1 : 0, delay);
    }
  }
  update(dt) {
    this.time += dt; this.u.uT.value = this.time;
  }
  // called right before drawing, so that several game steps per frame never lose particles
  flush() {
    if (this.hi >= 0) { for (const a of [this.o, this.v, this.c, this.d, this.e]) { a.clearUpdateRanges(); a.addUpdateRange(this.lo * a.itemSize, (this.hi - this.lo + 1) * a.itemSize); a.needsUpdate = true; } this.lo = 1e9; this.hi = -1; }
  }
}
Particles.C = {};

// ---------- falling snow ----------
export function makeSnow(n) {
  const r = rng(5), p = new Float32Array(n * 3), s = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { p.set([r(), r(), r()], i * 3); s.set([Math.pow(r(), 3), r()], i * 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aS', new THREE.BufferAttribute(s, 2));
  const u = { uTime: U.uTime, uC: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3(70, 40, 70) }, uSwirl: { value: 0 }, uS: { value: 800 }, uBig: { value: 1 }, uFall: { value: 0 } };
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false,
    vertexShader: `attribute vec2 aS; uniform float uTime, uSwirl, uS, uBig, uFall; uniform vec3 uC, uB; varying float vA, vK;
      void main(){ vec3 q = position * uB; q.y -= uFall * (1.2 + aS.x * 2.2 + aS.y); q.x += sin(uTime*.6 + aS.y*40.) * 1.2; q.z += cos(uTime*.5 + aS.y*70.) * 1.2;
        vec3 lo = uC - uB * .5; vec3 w = lo + mod(q - lo, uB);
        float a = uSwirl * (2.5 + aS.y * 3.); float c = cos(a), s = sin(a); w.xz = mat2(c,-s,s,c) * w.xz;
        vA = step(length(w - vec3(0.,14.,0.)), 90.) * step(-10., w.y); vK = aS.y;
        vec4 mv = viewMatrix * vec4(w, 1.); float d = -mv.z; vA *= smoothstep(.6, 3., d) * (.5 + .5 * aS.y);
        gl_Position = projectionMatrix * mv; gl_PointSize = clamp((.05 + aS.x * .17) * uBig * uS / max(d, .1), 1.2, 60.); }`,
    fragmentShader: `varying float vA, vK; void main(){ vec2 p = gl_PointCoord*2.-1.; float r = length(p); if (r > 1. || vA < .01) discard;
      float th = atan(p.y, p.x) + vK*6.; float fl = mix(1., .55 + .45 * cos(th*6.), smoothstep(.2, .9, r));
      gl_FragColor = vec4(vec3(1.05,1.12,1.3), (1.-smoothstep(.35,1.,r)) * fl * vA * .9); }` }));
  m.frustumCulled = false; m.renderOrder = 6; m.u = u; return m;
}

// ---------- sky: night with aurora inside the globe, a warm room full of bokeh outside ----------
export function makeSky() {
  const u = { uTime: U.uTime, uIn: { value: 0 }, uMagic: { value: 1 } };
  const m = new THREE.Mesh(new THREE.SphereGeometry(1400, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: u,
    vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 d; uniform float uTime, uIn, uMagic;
      float h(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      vec3 bokeh(vec2 uv, float N, float seed){ vec3 c=vec3(0.); vec2 g=vec2(uv.x/6.28318*N, uv.y*N/5.), id=floor(g); for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 k=id+vec2(x,y), k0=k; k.x=mod(k.x,N); float r=h(k+seed); if(r<.45) continue;
          vec2 o=vec2(h(k+3.1+seed),h(k+7.7+seed)); float R=.2+.38*h(k+1.3+seed); float dd=length(g-k0-o)/R; float a=smoothstep(1.,.92,dd)*(.55+.45*smoothstep(.5,1.,dd)); a*=.6+.4*sin(uTime*(.4+r)+r*40.);
          float q=h(k+9.2+seed); vec3 col = q<.4?vec3(1.,.55,.16):q<.62?vec3(1.,.16,.12):q<.8?vec3(.15,.75,.38):vec3(.4,.55,1.); c+=col*a*(.1+.22*h(k+5.+seed)); } return c; }
      void main(){ vec3 v=normalize(d); float y=v.y; vec2 un=normalize(v.xz+1e-5); vec2 az=vec2(atan(v.x,v.z),y);
        vec3 night=mix(vec3(.16,.13,.42),vec3(.015,.025,.12),smoothstep(-.02,.75,y)); night=mix(vec3(.42,.24,.55),night,smoothstep(-.12,.28,y));
        vec3 dull=mix(vec3(.16,.20,.36),vec3(.02,.03,.09),smoothstep(-.05,.7,y)); night=mix(dull,night,.35+.65*uMagic);
        vec2 sp=v.xz/(abs(y)+.35)*42.; vec2 si=floor(sp); float sr=h(si); float st=smoothstep(.985,1.,sr)*smoothstep(.45,.0,length(fract(sp)-.5))*(.6+.4*sin(uTime*2.+sr*900.)); night+=st*vec3(1.5,1.6,2.)*smoothstep(.02,.3,y);
        float a=0.; vec3 ac=vec3(0.); for(int i=0;i<3;i++){ float f=float(i); float w=n(un*1.9+f*5.+uTime*.03)*.36+n(un*6.-uTime*.05+f*3.)*.08; float b=y-.16-f*.1-w; float ray=.6+.4*n(un*38.+f*9.+uTime*.25); float k=smoothstep(0.,.025,b)*exp(-b*7.5)*ray; ac+=k*mix(vec3(.1,1.,.62),vec3(.62,.25,1.),clamp(b*4.+f*.2,0.,1.)); }
        night+=ac*(.12+.62*uMagic); 
        vec3 md=normalize(vec3(-.55,.52,-.66)); float mo=dot(v,md); night+=smoothstep(.9989,.9992,mo)*vec3(1.5,1.4,1.2)*(.8+.2*n(v.xy*60.))+pow(max(mo,0.),260.)*vec3(.5,.5,.7)+pow(max(mo,0.),18.)*vec3(.05,.05,.12);
        vec3 room=mix(vec3(.05,.014,.03),vec3(.13,.035,.03),smoothstep(-.5,.3,y))+vec3(.55,.17,.03)*exp(-pow(length(vec2(acos(clamp(dot(un,vec2(-.62,-.78)),-1.,1.)),y*1.8)),2.)*1.6)*.55;
        room+=bokeh(az,26.,1.)+bokeh(az+vec2(0.,.4),44.,4.)*.8;
        gl_FragColor=vec4(mix(room,night,uIn),1.); }` }));
  m.frustumCulled = false; m.renderOrder = -10; m.u = u; return m;
}

// ---------- the snow globe itself ----------
export const GLOBE = { y: 14, r: 93 };
export function makeGlobe() {
  const g = new THREE.Group(), u = { uTime: U.uTime, uK: { value: 1 } };
  const glass = (side) => { const m = new THREE.Mesh(new THREE.SphereGeometry(GLOBE.r, 72, 48), new THREE.ShaderMaterial({ side, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: u,
    vertexShader: 'varying vec3 n, v, w; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); n = normalize(normalMatrix*normal); v = normalize(-mv.xyz); w = normalize(position); gl_Position = projectionMatrix*mv; }',
    fragmentShader: `varying vec3 n, v, w; uniform float uK, uTime; void main(){ float f = 1.-abs(dot(normalize(n),normalize(v))); float fr = pow(f,3.2);
      vec3 c = mix(vec3(.35,.6,1.), vec3(1.,.72,.5), smoothstep(-.6,.6,w.x)) * fr * .85;
      vec2 q = vec2(atan(w.x,w.z), w.y); vec2 a = (q-vec2(-.62,.5))/vec2(.2,.2); float win = smoothstep(1.,.9,max(abs(a.x+a.y*.25),abs(a.y))); win *= smoothstep(.03,.07,abs(a.x+a.y*.25))*smoothstep(.03,.07,abs(a.y));
      c += win*vec3(1.,.82,.6)*.26; vec2 b=(q-vec2(.95,.12))/vec2(.05,.42); c += smoothstep(1.,.2,length(b))*vec3(.6,.8,1.)*.2;
      gl_FragColor = vec4(c*uK, 1.); }` })); m.position.y = GLOBE.y; m.renderOrder = 8; return m; };
  // seen from the table, the globe holds its own piece of night sky
  const nu = { uK: { value: 1 }, uMagic: { value: 1 } }; g.night = new THREE.Mesh(new THREE.SphereGeometry(GLOBE.r - 0.6, 64, 40), new THREE.ShaderMaterial({ side: THREE.BackSide, transparent: true, depthWrite: false, uniforms: nu,
    vertexShader: 'varying vec3 w; void main(){ w = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec3 w; uniform float uK,uMagic; void main(){ vec3 c = mix(vec3(.55,.30,.72), vec3(.05,.10,.42), smoothstep(-.12,.5,w.y)); c = mix(c, vec3(.02,.03,.16), smoothstep(.4,1.,w.y)); float b = w.y-.32-.10*sin(atan(w.x,w.z)*3.); c += uMagic*vec3(.1,.8,.6)*smoothstep(0.,.04,b)*exp(-b*8.)*.6; c = mix(vec3(dot(c,vec3(.33)))*vec3(.6,.75,1.1), c, .3+.7*uMagic); gl_FragColor = vec4(c, uK*.93); }' }));
  g.night.position.y = GLOBE.y; g.night.renderOrder = -5; g.night.u = nu; g.add(g.night);
  g.outer = glass(THREE.FrontSide); g.inner = glass(THREE.BackSide); g.inner.material.uniforms = { uTime: U.uTime, uK: { value: 0.35 } }; g.add(g.outer, g.inner);
  // pedestal
  const k = new Kit({ life: false }), Y = -14;
  k.add(G.lathe([[90, Y - 8], [93, Y - 7], [95, Y - 4], [93, Y - 1], [89, Y], [0, Y]], 96), '#ffc44d', {}, 'metal');
  k.add(G.lathe([[109, Y - 36], [108, Y - 30], [103, Y - 20], [94, Y - 12], [90, Y - 8]], 96), '#a80f24', {}, 'gloss');
  k.add(G.lathe([[108, Y - 45], [113, Y - 44], [115, Y - 40], [113, Y - 37], [109, Y - 36]], 96), '#ffb63d', {}, 'metal');
  for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; k.add(G.sph(2.1, 16, 12), ['#ffcf5a', '#1fae6a', '#ff4d5e', '#58b7ff'][i % 4], { p: [Math.sin(a) * 96, Y - 4, Math.cos(a) * 96] }, 'gloss'); if (Math.abs(a) > 0.5 && Math.abs(a - TAU) > 0.5) k.add(G.star(4, 2, 1), '#ffd873', { p: [Math.sin(a + 0.13) * 105, Y - 24, Math.cos(a + 0.13) * 105], r: [-0.42, a + 0.13, 0, 'YXZ'].slice(0, 3) }, 'metal'); }
  const ped = k.build({ cast: false }); g.add(ped);
  // plaque
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256; const x = cv.getContext('2d'); g.plaque = (str) => {
  const gr = x.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#fff0b8'); gr.addColorStop(0.5, '#ffc648'); gr.addColorStop(1, '#c77b16'); x.fillStyle = gr; x.beginPath(); x.roundRect(6, 6, 1012, 244, 60); x.fill();
  x.fillStyle = '#7d0a1c'; x.beginPath(); x.roundRect(24, 24, 976, 208, 46); x.fill(); x.fillStyle = gr; x.font = '800 150px Unbounded, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `800 ${str.length > 9 ? 96 : 150}px Unbounded, sans-serif`; x.fillText(str, 512, 136, 900); if (g.plaqueTex) g.plaqueTex.needsUpdate = true; }; g.plaque('2027');
  const t = (g.plaqueTex = new THREE.CanvasTexture(cv)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const pg = new THREE.CylinderGeometry(102.6, 109.6, 16, 32, 1, true, -0.3, 0.6);
  const pl = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ map: t, metalness: 0.45, roughness: 0.3, emissive: '#fff', emissiveMap: t, emissiveIntensity: 0.32 })); pl.position.y = Y - 25; g.add(pl);
  // table with decorations
  const tk = new Kit({ life: false }), r = rng(9);
  tk.add(G.cyl(420, 420, 6, 64), (px, py, pz) => { const q = Math.sin(px * 0.22 + Math.sin(pz * 0.01) * 6) * 0.5 + 0.5; return new THREE.Color('#2a0d0a').lerp(new THREE.Color('#5a2010'), q * 0.7); }, { p: [0, Y - 48, 0] }, 'matte');
  // fir branches: a fan of twigs, each covered with needles
  const nq = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const needle = G.cone(0.75, 11, 4), greens = ['#0f5c3e', '#17784f', '#23965f', '#0c4a38'];
  const tuft = (px, pz, a, s) => { for (let b = 0; b < 5; b++) { const ba = a + (b - 2) * 0.42, L = (80 - Math.abs(b - 2) * 14) * s, fx = Math.sin(ba), fz = Math.cos(ba); for (let i = 0; i < 64; i++) { const q = i / 64, sd = i % 2 ? 1 : -1; dir.set(fx * 0.8 + sd * fz * 0.75, 0.1 + r() * 0.5 - 0.1, fz * 0.8 - sd * fx * 0.75).normalize(); nq.setFromUnitVectors(up, dir); const c = new THREE.Vector3(px + fx * q * L, Y - 42 + r() * 2 + Math.sin(q * 3) * 3, pz + fz * q * L).addScaledVector(dir, 4.5 * s); tk.add(needle, greens[(r() * 4) | 0], new THREE.Matrix4().compose(c, nq, one.clone().multiplyScalar(s * (1.15 - q * 0.45))), 'soft'); } } };
  tuft(-215, 60, 0.9, 1.15); tuft(215, 60, -0.9, 1.15); tuft(-190, 110, 1.5, 0.9); tuft(190, 115, -1.5, 0.9);
  for (const [bx, bz, br, c] of [[-150, 112, 20, '#d81f36'], [-190, 85, 15, '#ffc23e'], [-122, 142, 11, '#2aa8ff'], [150, 118, 18, '#ffbe3a'], [186, 90, 22, '#17a267'], [126, 146, 10, '#c02ce0']]) { tk.add(G.sph(br, 40, 28), c, { p: [bx, Y - 45 + br, bz] }, 'gloss'); tk.add(G.cyl(br * 0.2, br * 0.22, br * 0.22), '#ffd36b', { p: [bx, Y - 45 + br * 2.05, bz] }, 'metal'); }
  g.table = tk.build({ cast: false }); g.add(g.table); g.pedestal = ped; g.u = u;
  return g;
}

// ---------- post ----------
export function makePost(renderer, scene, camera, q) {
  const s = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(s.x, s.y, { type: THREE.HalfFloatType, samples: q.msaa });
  const c = new THREE.EffectComposer(renderer, rt); c.addPass(new THREE.RenderPass(scene, camera));
  const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(s.x / 2, s.y / 2), 0.3, 0.5, 1.1); c.addPass(bloom);
  const fin = new THREE.ShaderPass({ uniforms: { tDiffuse: { value: null }, uExp: { value: 1.0 }, uFlash: { value: 0 }, uFrost: { value: 0 }, uTime: U.uTime, uSat: { value: 1.22 }, uAsp: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uExp,uFlash,uFrost,uTime,uSat,uAsp;
      vec3 aces(vec3 x){ const mat3 a=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777), b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=a*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081); return clamp(b*x,0.,1.); }
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){ vec2 q=vUv-.5; float r2=dot(q,q); vec2 ca=q*r2*.006; vec3 c=vec3(texture2D(tDiffuse,vUv+ca).r,texture2D(tDiffuse,vUv).g,texture2D(tDiffuse,vUv-ca).b);
        c*=uExp; c=mix(vec3(dot(c,vec3(.25,.6,.15))),c,uSat); c=aces(c); c=mix(c,c*c*(3.-2.*c),.55); c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.16); c=mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,c));
        c*=1.-r2*.62; if(uFrost>.001){ vec2 p=vUv*vec2(uAsp,1.); float f=n(p*9.)*.5+n(p*23.)*.3+n(p*61.)*.2; float e=smoothstep(.62-uFrost*.45,1.,length(q*vec2(1.15,1.3))*1.35+f*.42-.12); c=mix(c,vec3(.8,.91,1.)*(0.75+.35*f),e*uFrost*.9); }
        c=mix(c,vec3(1.,.97,.9),uFlash); c+=(h(vUv+fract(uTime))-.5)*.014; gl_FragColor=vec4(c,1.); }` });
  c.addPass(fin); c.bloom = bloom; c.u = fin.uniforms; return c;
}
