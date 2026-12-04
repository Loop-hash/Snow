// Snow · edytor gór. Makieta stoku z GUGiK + obiekty (wyciągi, budynki, lampy, armatki, trasy, napisy).
// Paczka .snowgora.json: siatka terenu (EPSG:2180), drzewa, obiekty. Ten sam format czyta apka Snow.
{
'use strict';
const VER = '0.1';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const slug = (s) => (String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gora').slice(0, 60);
let toastT = 0;
function toast(msg, ms = 2800) { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => (t.style.display = 'none'), ms); }
const use = async (n) => { try { return window.claude && window.claude.use ? await window.claude.use(n) : null; } catch (e) { return null; } };
const b64ToBuf = (t) => { const b = atob(t.trim()), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
const bufToB64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };

// ---------- PUWG 1992 (EPSG:2180) <-> WGS84 ----------
const GEO = (() => {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ep2 = e2 / (1 - e2), k0 = 0.9993, FE = 500000, FN = -5300000, L0 = 19 * Math.PI / 180;
  const e4 = e2 * e2, e6 = e4 * e2, m0 = 1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256;
  const M = (p) => a * (m0 * p - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * p) + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * p) - (35 * e6 / 3072) * Math.sin(6 * p));
  function fwd(lon, lat) {
    const p = lat * Math.PI / 180, s = Math.sin(p), c = Math.cos(p), t = Math.tan(p), N = a / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep2 * c * c, A = (lon * Math.PI / 180 - L0) * c;
    return [FE + k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120),
      FN + k0 * (M(p) + N * t * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720))];
  }
  function inv(x, y) {
    const mu = (y - FN) / k0 / (a * m0), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
    const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1), C1 = ep2 * c * c, T1 = t * t, N1 = a / Math.sqrt(1 - e2 * s * s), R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5), D = (x - FE) / (N1 * k0);
    const lat = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
    const lon = L0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / c;
    return [lon * 180 / Math.PI, lat * 180 / Math.PI];
  }
  return { fwd, inv };
})();

// ---------- katalog obiektów ----------
const LIFT = {
  orczyk: { nazwa: 'Orczyk', h: 7, sp: 45, clr: 4, st: 4, off: 1.3, speed: 2.8, gap: 14 },
  krzeselko: { nazwa: 'Krzesełko', h: 10, sp: 70, clr: 6, st: 5, off: 2.6, speed: 2.3, gap: 16 },
  gondola: { nazwa: 'Gondola', h: 14, sp: 140, clr: 9, st: 7, off: 3.2, speed: 5, gap: 40 },
};
const BPRE = {
  chatka: { nazwa: 'Chatka', w: 8, d: 6, h: 3.5, roof: 'dwuspadowy', wall: 'drewno', roofc: 'grafit' },
  karczma: { nazwa: 'Karczma', w: 16, d: 10, h: 5, roof: 'dwuspadowy', wall: 'drewno', roofc: 'czerwony' },
  stacja: { nazwa: 'Budynek stacji', w: 10, d: 7, h: 4.5, roof: 'plaski', wall: 'bialy', roofc: 'grafit' },
  kasa: { nazwa: 'Kasa', w: 5, d: 4, h: 3, roof: 'plaski', wall: 'drewno', roofc: 'grafit' },
  dom: { nazwa: 'Dom', w: 11, d: 9, h: 6, roof: 'dwuspadowy', wall: 'bialy', roofc: 'czerwony' },
};
const WALL = { drewno: 0x8a5a3c, bialy: 0xe8e4dc, szary: 0x8d939b };
const ROOF = { grafit: 0x40454d, czerwony: 0x8e3b33, snieg: 0xf3f5f8 };
const DIFF = { zielona: '#2fa66a', niebieska: '#3b82f6', czerwona: '#e5484d', czarna: '#1c1d21' };
const TOOLS = [
  ['select', 'ti-pointer', 'Zaznacz', 'V'], ['lift', 'ti-cable-car', 'Wyciąg', 'W'], ['building', 'ti-building-cottage', 'Budynek', 'B'],
  ['lamp', 'ti-bulb', 'Lampa', 'L'], ['lamprow', 'ti-bulbs', 'Rząd lamp', 'K'], ['cannon', 'ti-snowflake', 'Armatka', 'A'],
  ['piste', 'ti-route', 'Trasa', 'T'], ['label', 'ti-tag', 'Napis', 'N'],
];
const ICON = { lift: 'ti-cable-car', building: 'ti-building-cottage', lamp: 'ti-bulb', lamprow: 'ti-bulbs', cannon: 'ti-snowflake', piste: 'ti-route', label: 'ti-tag' };
const KIND = { lift: 'Wyciąg', building: 'Budynek', lamp: 'Lampa', lamprow: 'Rząd lamp', cannon: 'Armatka śnieżna', piste: 'Trasa', label: 'Napis' };

// ---------- stan ----------
let P = null;                       // paczka terenu
const S = { objects: [], sel: null, tool: 'select', night: false, draft: null, contour: true,
  lay: { las: true, zjazdy: true, obiekty: true, napisy: true, cienie: true },
  opt: { liftKind: 'krzeselko', bPreset: 'chatka', lampH: 9, rowSp: 25, diff: 'niebieska', pisteW: 30 } };
let hist = [], fut = [], lastSnap = '[]', updatedAt = 0;

// ---------- teren ----------
function hAt(x, y) {
  const s = P.step, n = P.nx, d = P.dem;
  const fx = clamp(x / s, 0, P.nx - 1), fy = clamp(y / s, 0, P.ny - 1);
  const i = Math.min(P.nx - 2, Math.floor(fx)), j = Math.min(P.ny - 2, Math.floor(fy)), u = fx - i, v = fy - j;
  return ((d[j * n + i] * (1 - u) + d[j * n + i + 1] * u) * (1 - v) + (d[(j + 1) * n + i] * (1 - u) + d[(j + 1) * n + i + 1] * u) * v) * P.zs;
}
function slopeAt(x, y) { const e = Math.max(1, P.step); const gx = (hAt(x + e, y) - hAt(x - e, y)) / (2 * e), gy = (hAt(x, y + e) - hAt(x, y - e)) / (2 * e); return { deg: Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI, gx, gy }; }
const W = (x, y, z) => new THREE.Vector3(x - P.w / 2, z, P.h / 2 - y);
const fromW = (v) => [v.x + P.w / 2, P.h / 2 - v.z];

// ---------- scena ----------
const view = $('view');
let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch (e) { $('load').textContent = 'Ta przeglądarka nie obsługuje grafiki 3D (WebGL).'; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
view.prepend(renderer.domElement);
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(45, 1, 1, 12000);
const ctl = new THREE.OrbitControls(cam, renderer.domElement);
ctl.enableDamping = true; ctl.dampingFactor = 0.12; ctl.maxPolarAngle = Math.PI * 0.49; ctl.minDistance = 15; ctl.maxDistance = 5000;
ctl.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
const hemi = new THREE.HemisphereLight(0xffffff, 0x7f8ea6, 0.55); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff3e4, 0.62); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);
const world = new THREE.Group(), objRoot = new THREE.Group(), handleRoot = new THREE.Group(), draftRoot = new THREE.Group();
scene.add(world, objRoot, handleRoot, draftRoot);
const U = { contour: { value: 1 }, z0: { value: 0 } };
const MAT = {};
function mat(name, color, extra) { if (!MAT[name]) { MAT[name] = new THREE.MeshLambertMaterial(Object.assign({ color }, extra || {})); MAT[name].userData.shared = true; } return MAT[name]; }
const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,228,170,1)'); r.addColorStop(0.25, 'rgba(255,205,130,.55)'); r.addColorStop(1, 'rgba(255,190,110,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
const GLOW = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }); GLOW.userData.shared = true;
const POOL = new THREE.MeshBasicMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4 }); POOL.userData.shared = true;
const LAMPHEAD = mat('lamphead', 0x50545c, { emissive: 0xffd49a, emissiveIntensity: 0 });

let terrain = null, skirt = null, trees = null, runsGrp = null;
function disposeTree(o) { o.traverse((m) => { if (m.isSprite) return; if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose(); if (m.material && !m.material.userData.shared) { (Array.isArray(m.material) ? m.material : [m.material]).forEach((mm) => { if (mm.map && mm.map !== glowTex) mm.map.dispose(); mm.dispose(); }); } }); }

function buildTerrain() {
  [terrain, skirt, trees, runsGrp].forEach((o) => { if (o) { world.remove(o); disposeTree(o); } });
  const { nx, ny, step } = P, n = nx * ny;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = i * step, y = j * step, z = P.dem[k] * P.zs;
    pos[k * 3] = x - P.w / 2; pos[k * 3 + 1] = z; pos[k * 3 + 2] = P.h / 2 - y;
    const sl = slopeAt(x, y), t = clamp((sl.deg - 22) / 20, 0, 1), nl = Math.hypot(sl.gx, sl.gy, 1);
    const hs = clamp((sl.gx * 0.5 - sl.gy * 0.5 + 0.707) / nl, 0, 1), f = 0.8 + 0.2 * hs;
    col[k * 3] = (0.95 - 0.14 * t) * f; col[k * 3 + 1] = (0.965 - 0.1 * t) * f; col[k * 3 + 2] = (0.99 - 0.05 * t) * f;
  }
  const idx = new Uint32Array((nx - 1) * (ny - 1) * 6); let q = 0;
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; idx[q++] = a; idx[q++] = b; idx[q++] = c; idx[q++] = b; idx[q++] = d; idx[q++] = c; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  U.z0.value = P.zmin;
  m.onBeforeCompile = (sh) => {
    if (!renderer.capabilities.isWebGL2) return;
    sh.uniforms.uC = U.contour; sh.uniforms.uZ0 = U.z0;
    sh.vertexShader = 'varying float vH;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position.y;');
    sh.fragmentShader = 'varying float vH;\nuniform float uC;\nuniform float uZ0;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      if (uC > 0.5) { float hz = vH + uZ0; float c1 = hz / 10.0; float l1 = abs(fract(c1 - 0.5) - 0.5) / max(fwidth(c1), 1e-4);
        float c5 = hz / 50.0; float l5 = abs(fract(c5 - 0.5) - 0.5) / max(fwidth(c5), 1e-4);
        diffuseColor.rgb *= 1.0 - 0.09 * (1.0 - min(l1, 1.0)) - 0.16 * (1.0 - min(l5 / 1.5, 1.0)); }`);
  };
  terrain = new THREE.Mesh(g, m); terrain.receiveShadow = true; world.add(terrain);
  // cokół makiety
  const base = -12, sp = [], ring = [];
  for (let i = 0; i < nx; i++) ring.push([i, 0]); for (let j = 1; j < ny; j++) ring.push([nx - 1, j]);
  for (let i = nx - 2; i >= 0; i--) ring.push([i, ny - 1]); for (let j = ny - 2; j > 0; j--) ring.push([0, j]); ring.push([0, 0]);
  for (let r = 0; r < ring.length - 1; r++) {
    const [i0, j0] = ring[r], [i1, j1] = ring[r + 1], k0 = j0 * nx + i0, k1 = j1 * nx + i1;
    const A = [pos[k0 * 3], pos[k0 * 3 + 1], pos[k0 * 3 + 2]], B = [pos[k1 * 3], pos[k1 * 3 + 1], pos[k1 * 3 + 2]];
    sp.push(...A, B[0], base, B[2], ...B, ...A, A[0], base, A[2], B[0], base, B[2]);
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.computeVertexNormals();
  skirt = new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ color: 0x2b2f37, side: THREE.DoubleSide })); world.add(skirt);
  // las
  const nT = P.trees.length / 3;
  if (nT) {
    const prof = [[0.05, 0], [0.46, 0.14], [0.24, 0.2], [0.4, 0.38], [0.2, 0.44], [0.31, 0.62], [0.12, 0.68], [0.18, 0.8], [0.0, 1]].map(([r, h]) => new THREE.Vector2(r, h));
    const tg = new THREE.LatheGeometry(prof, 7);
    trees = new THREE.InstancedMesh(tg, new THREE.MeshLambertMaterial({ color: 0xffffff }), nT);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), Sc = new THREE.Vector3(), C = new THREE.Color();
    for (let k = 0; k < nT; k++) {
      const x = P.trees[k * 3] * P.ts, y = P.trees[k * 3 + 1] * P.ts, th = Math.max(3, P.trees[k * 3 + 2] * P.th);
      V.copy(W(x, y, hAt(x, y) - 0.4)); Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (k * 2.39996) % 6.283); Sc.set(th * 0.27, th, th * 0.27);
      M.compose(V, Q, Sc); trees.setMatrixAt(k, M);
      const v = 0.82 + ((k * 9301 + 49297) % 233280) / 233280 * 0.3; C.setRGB(0.17 * v, 0.29 * v, 0.25 * v); trees.setColorAt(k, C);
    }
    trees.castShadow = true; trees.receiveShadow = true; world.add(trees);
  }
  // zjazdy z telefonu (tylko gdy paczka je ma)
  runsGrp = new THREE.Group();
  if (P.runs && P.runs.length) {
    const vmax = Math.max(...P.runs.map((r) => Math.max(...r.pts.map((p) => p[3])))); $('vmax').textContent = Math.round(vmax) + ' km/h';
    const pl = [[13, 8, 135], [126, 3, 168], [204, 71, 120], [248, 149, 64], [240, 249, 33]];
    const plasma = (t) => { t = clamp(t, 0, 1) * 4; const i = Math.min(3, Math.floor(t)), f = t - i; return pl[i].map((c, k) => (c + (pl[i + 1][k] - c) * f) / 255); };
    for (const r of P.runs) {
      const pts = r.pts.map((p) => W(p[0], p[1], hAt(p[0], p[1]) + 1.4));
      const curve = new THREE.CatmullRomCurve3(pts), seg = pts.length * 4, rad = 6, tg = new THREE.TubeGeometry(curve, seg, 1.3, rad, false);
      const c = new Float32Array(tg.attributes.position.count * 3);
      for (let s = 0; s <= seg; s++) { const f = s / seg * (r.pts.length - 1), i = Math.floor(f), t = f - i, v = r.pts[i][3] + ((r.pts[Math.min(i + 1, r.pts.length - 1)][3]) - r.pts[i][3]) * t, cc = plasma(v / vmax); for (let qq = 0; qq <= rad; qq++) c.set(cc, (s * (rad + 1) + qq) * 3); }
      tg.setAttribute('color', new THREE.BufferAttribute(c, 3));
      runsGrp.add(new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ vertexColors: true })));
    }
  }
  world.add(runsGrp);
  // światło i kamera dopasowane do terenu
  const R = Math.hypot(P.w, P.h) * 0.6, sc = sun.shadow.camera;
  sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.near = 1; sc.far = R * 5; sc.updateProjectionMatrix();
  const zr = P.zmax - 0;
  sun.position.set(-R * 0.9, zr + R * 1.1, R * 1.2); sun.target.position.set(0, zr / 2, 0);
  scene.fog = new THREE.Fog(0xe6ecf3, R * 2.2, R * 6);
  homeView();
  applyLayers(); setNight(S.night, true);
}
function homeView() {
  const gx = (hAt(P.w * 0.75, P.h / 2) - hAt(P.w * 0.25, P.h / 2)) / (P.w / 2), gy = (hAt(P.w / 2, P.h * 0.75) - hAt(P.w / 2, P.h * 0.25)) / (P.h / 2);
  let dx = -gx, dy = -gy; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;      // w dół stoku
  const D = Math.max(P.w, P.h) * 0.85, mid = P.zmax / 2;
  ctl.target.set(0, mid, 0);
  cam.position.copy(W(P.w / 2 + dx * D + dy * D * 0.35, P.h / 2 + dy * D - dx * D * 0.35, mid + D * 0.55));
  ctl.update();
}
function applyLayers() {
  if (trees) trees.visible = S.lay.las; if (runsGrp) runsGrp.visible = S.lay.zjazdy;
  objRoot.visible = S.lay.obiekty; sun.castShadow = S.lay.cienie;
  $('legend').style.display = S.lay.zjazdy && P && P.runs && P.runs.length ? 'block' : 'none';
  U.contour.value = S.contour ? 1 : 0;
}
function setNight(n, quiet) {
  S.night = n;
  const bg = n ? 0x0b1220 : 0xe6ecf3;
  scene.background = new THREE.Color(bg); if (scene.fog) scene.fog.color.setHex(bg);
  hemi.intensity = n ? 0.2 : 0.55; hemi.color.setHex(n ? 0x9fb4e0 : 0xffffff); hemi.groundColor.setHex(n ? 0x1b2235 : 0x7f8ea6);
  sun.intensity = n ? 0.18 : 0.62; sun.color.setHex(n ? 0xbcd0ff : 0xfff3e4);
  GLOW.opacity = n ? 0.95 : 0; POOL.opacity = n ? 0.7 : 0; LAMPHEAD.emissiveIntensity = n ? 1 : 0;
  if (MAT.piste) for (const k in MAT.piste) MAT.piste[k].opacity = n ? 0.4 : 0.26;
  $('night').innerHTML = n ? '<i class="ti ti-sun"></i><span>Dzień</span>' : '<i class="ti ti-moon"></i><span>Noc</span>';
}

// ---------- geometrie pomocnicze ----------
const M4 = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
function merge(list) {
  let n = 0; const parts = list.map(([g, m]) => { const gg = g.index ? g.toNonIndexed() : g.clone(); gg.applyMatrix4(m); n += gg.attributes.position.count; g.dispose(); return gg; });
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const g of parts) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; g.dispose(); }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); return out;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const CAB = {
  chair: () => merge([[box(0.08, 2.2, 0.08), M4(0, -1.1, 0)], [box(2.1, 0.12, 0.62), M4(0, -2.2, 0.05)], [box(2.1, 0.62, 0.1), M4(0, -1.92, -0.28)], [box(2.1, 0.06, 0.06), M4(0, -1.6, 0.5)]]),
  cabin: () => merge([[box(0.1, 1.2, 0.1), M4(0, -0.6, 0)], [box(1.9, 2.1, 1.9), M4(0, -2.25, 0)], [box(2.0, 0.15, 2.0), M4(0, -1.2, 0)]]),
  rod: () => merge([[box(0.07, 1, 0.07), M4(0, -0.5, 0)]]),
  tbar: () => merge([[box(1.1, 0.08, 0.08), M4(0, 0, 0)]]),
};
const CABG = {}; const cabGeo = (k) => CABG[k] || (CABG[k] = CAB[k](), CABG[k].userData.shared = true, CABG[k]);
function addMesh(g, geo, m, x, y, z, ry = 0, shadow = true) { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.rotation.y = ry; me.castShadow = shadow; g.add(me); return me; }

// ---------- budowanie obiektów ----------
const REG = new Map();   // id -> {o, g, anim}
let labels = [];
function liftNodes(o) {
  const K = LIFT[o.kind] || LIFT.krzeselko, [ax, ay] = o.a, [bx, by] = o.b, L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L;
  const n = Math.max(1, Math.round(L / Math.max(15, o.sp))), nodes = [];
  for (let k = 0; k <= n; k++) { const f = k / n, x = ax + (bx - ax) * f, y = ay + (by - ay) * f, g = hAt(x, y), st = k === 0 || k === n; nodes.push({ x, y, g, top: g + (st ? K.st : o.h), st }); }
  const sag = (span) => span * 0.012;
  for (let it = 0; it < 8; it++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      const A = nodes[i], B = nodes[i + 1], span = Math.hypot(B.x - A.x, B.y - A.y), m = Math.max(2, Math.ceil(span / 3)); let def = 0;
      for (let s = 1; s < m; s++) { const f = s / m, cz = A.top + (B.top - A.top) * f - sag(span) * 4 * f * (1 - f); def = Math.max(def, hAt(A.x + (B.x - A.x) * f, A.y + (B.y - A.y) * f) + K.clr - cz); }
      if (def > 0.05) { moved = true; const add = (A.st || B.st) ? def * 2 + 0.3 : def + 0.3; if (!A.st) A.top += add; if (!B.st) B.top += add; }
    }
    if (!moved) break;
  }
  return { K, nodes, ux, uy, L, sag };
}
function cablePath(info, side) {
  const { nodes, ux, uy, K, sag } = info, px = -uy * K.off * side, py = ux * K.off * side, out = [];
  const seq = side > 0 ? nodes : nodes.slice().reverse();
  for (let i = 0; i < seq.length - 1; i++) {
    const A = seq[i], B = seq[i + 1], span = Math.hypot(B.x - A.x, B.y - A.y), m = Math.max(2, Math.ceil(span / 5));
    for (let s = i === 0 ? 0 : 1; s <= m; s++) { const f = s / m; out.push(W(A.x + (B.x - A.x) * f + px, A.y + (B.y - A.y) * f + py, A.top + (B.top - A.top) * f - sag(span) * 4 * f * (1 - f))); }
  }
  return out;
}
function buildLift(o, g) {
  const info = liftNodes(o), { K, nodes, ux, uy } = info, yaw = Math.atan2(uy, ux), steel = mat('steel', 0x9aa3ad), dark = mat('dark', 0x3a3f47);
  for (const nd of nodes) {
    const p = W(nd.x, nd.y, nd.g);
    if (nd.st) {
      const dir = nd === nodes[0] ? -1 : 1, cx = nd.x + ux * 3 * dir, cy = nd.y + uy * 3 * dir, bw = 2 * K.off + 4;
      let gmin = 1e9; for (const [a, b] of [[4.5, bw / 2], [4.5, -bw / 2], [-4.5, bw / 2], [-4.5, -bw / 2], [0, 0]]) gmin = Math.min(gmin, hAt(cx + ux * a - uy * b, cy + uy * a + ux * b));
      const topY = nd.g + K.st + 0.6, hh = topY - (gmin - 1), cw = W(cx, cy, 0);
      const st = addMesh(g, box(9, hh, bw), mat('stw', 0xe8e4dc), cw.x, (topY + gmin - 1) / 2, cw.z, yaw);
      addMesh(g, box(10, 0.5, bw + 1), mat('roofs', 0x40454d), cw.x, topY + 0.25, cw.z, yaw);
      const wheel = addMesh(g, new THREE.CylinderGeometry(K.off + 0.2, K.off + 0.2, 0.35, 20), dark, p.x, nd.top, p.z); wheel.position.y = nd.top;
    } else {
      const H = nd.top - nd.g + 1;
      addMesh(g, new THREE.CylinderGeometry(0.28, 0.42, H, 8), steel, p.x, nd.g - 1 + H / 2, p.z);
      addMesh(g, box(0.35, 0.35, 2 * K.off + 1.2), steel, p.x, nd.top + 0.25, p.z, yaw);
    }
  }
  const up = cablePath(info, 1), dn = cablePath(info, -1);
  const cm = new THREE.LineBasicMaterial({ color: 0x2a2e35 });
  g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(up), cm), new THREE.Line(new THREE.BufferGeometry().setFromPoints(dn), cm));
  if (o.cabs === false) return null;
  // pętla do animacji
  const loop = up.concat(dn), cum = [0];
  for (let i = 1; i < loop.length; i++) cum.push(cum[i - 1] + loop[i].distanceTo(loop[i - 1]));
  const total = cum[cum.length - 1], upLen = cum[up.length - 1], n = Math.max(2, Math.floor(total / K.gap));
  const anim = { loop, cum, total, upLen, n, K, kind: o.kind, meshes: [] };
  if (o.kind === 'orczyk') {
    anim.meshes.push(new THREE.InstancedMesh(cabGeo('rod'), dark, n), new THREE.InstancedMesh(cabGeo('tbar'), dark, n));
  } else {
    const cm2 = o.kind === 'gondola' ? mat('cabin', 0xffffff) : dark;
    const im = new THREE.InstancedMesh(cabGeo(o.kind === 'gondola' ? 'cabin' : 'chair'), cm2, n);
    if (o.kind === 'gondola') { const cols = [0xd63c3c, 0xf2f2f2, 0x2f6fd6], C = new THREE.Color(); for (let k = 0; k < n; k++) im.setColorAt(k, C.setHex(cols[k % 3])); }
    anim.meshes.push(im);
  }
  anim.meshes.forEach((m) => { m.castShadow = true; m.frustumCulled = false; g.add(m); });
  return anim;
}
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _V = new THREE.Vector3(), _S = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);
function stepLift(a, t) {
  const { loop, cum, total, upLen, n, K, kind, meshes } = a;
  for (let k = 0; k < n; k++) {
    const s = (k / n * total + t * K.speed) % total;
    let lo = 0, hi = cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const f = (s - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]), A = loop[lo], B = loop[hi];
    _V.set(A.x + (B.x - A.x) * f, A.y + (B.y - A.y) * f, A.z + (B.z - A.z) * f);
    _Q.setFromAxisAngle(_Y, Math.atan2(-(B.z - A.z), B.x - A.x) + Math.PI / 2);
    if (kind === 'orczyk') {
      const [x, y] = fromW(_V), ground = hAt(x, y), upSide = s < upLen;
      const len = upSide ? Math.max(1.5, _V.y - ground - 1.1) : 1.6;
      _S.set(1, len, 1); _M.compose(_V, _Q, _S); meshes[0].setMatrixAt(k, _M);
      _S.set(1, 1, 1); _V.y -= len; _M.compose(_V, _Q, _S); meshes[1].setMatrixAt(k, _M);
    } else { _S.set(1, 1, 1); _M.compose(_V, _Q, _S); meshes[0].setMatrixAt(k, _M); }
  }
  meshes.forEach((m) => (m.instanceMatrix.needsUpdate = true));
}
function addLamp(g, x, y, h) {
  const gz = hAt(x, y), p = W(x, y, gz);
  addMesh(g, new THREE.CylinderGeometry(0.09, 0.14, h, 6), mat('pole', 0x5b616b), p.x, gz + h / 2, p.z);
  addMesh(g, box(0.75, 0.22, 0.42), LAMPHEAD, p.x, gz + h + 0.05, p.z, 0, false);
  const sp = new THREE.Sprite(GLOW); sp.position.set(p.x, gz + h - 0.2, p.z); sp.scale.set(9, 9, 1); g.add(sp);
  const sl = slopeAt(x, y), disc = new THREE.Mesh(new THREE.CircleGeometry(h * 1.7, 24), POOL);
  disc.position.set(p.x, gz + 0.35, p.z);
  disc.lookAt(p.x - sl.gx, gz + 0.35 + 1, p.z + sl.gy); g.add(disc);
}
function buildObject(o) {
  const g = new THREE.Group(); g.userData.oid = o.id; let anim = null;
  if (o.t === 'lift') anim = buildLift(o, g);
  else if (o.t === 'building') {
    const [x, y] = o.p, r = (o.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), pts = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => hAt(x + (a * o.w / 2) * c - (b * o.d / 2) * s, y + (a * o.w / 2) * s + (b * o.d / 2) * c));
    const gmin = Math.min(...pts), gmax = Math.max(...pts), top = gmax + o.h, bot = gmin - 1.5, p = W(x, y, 0);
    addMesh(g, box(o.w, top - bot, o.d), mat('wall_' + o.wall, WALL[o.wall] || WALL.drewno), p.x, (top + bot) / 2, p.z, r);
    const rm = mat('roof_' + o.roofc, ROOF[o.roofc] || ROOF.grafit);
    if (o.roof === 'plaski') addMesh(g, box(o.w + 0.8, 0.45, o.d + 0.8), rm, p.x, top + 0.22, p.z, r);
    else {
      const rh = Math.min(o.w, o.d) * 0.38, sh = new THREE.Shape([new THREE.Vector2(-o.d / 2 - 0.5, 0), new THREE.Vector2(o.d / 2 + 0.5, 0), new THREE.Vector2(0, rh)]);
      const rg = new THREE.ExtrudeGeometry(sh, { depth: o.w + 0.8, bevelEnabled: false }); rg.translate(0, 0, -(o.w + 0.8) / 2); rg.rotateY(Math.PI / 2);
      addMesh(g, rg, rm, p.x, top, p.z, r);
    }
  } else if (o.t === 'lamp') addLamp(g, o.p[0], o.p[1], o.h || 9);
  else if (o.t === 'lamprow') {
    const [ax, ay] = o.a, [bx, by] = o.b, L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(L / Math.max(5, o.sp)));
    for (let k = 0; k <= n; k++) addLamp(g, ax + (bx - ax) * k / n, ay + (by - ay) * k / n, o.h || 9);
  } else if (o.t === 'cannon') {
    const [x, y] = o.p, gz = hAt(x, y), p = W(x, y, gz), r = (o.rot || 0) * Math.PI / 180, yl = mat('yellow', 0xe8c547), st = mat('pole', 0x5b616b);
    for (let k = 0; k < 3; k++) { const a = k * 2.094; addMesh(g, new THREE.CylinderGeometry(0.06, 0.06, 2.6, 5), st, p.x + Math.cos(a) * 0.6, gz + 1.1, p.z + Math.sin(a) * 0.6).rotation.set(Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25); }
    const barrel = new THREE.Group(); barrel.position.set(p.x, gz + 2.4, p.z); barrel.rotation.y = r; g.add(barrel);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.5, 1.7, 16), yl); b.rotation.z = -Math.PI / 2 + 0.45; b.castShadow = true; barrel.add(b);
    if (o.on !== false) { const sm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }); const cone = new THREE.Mesh(new THREE.ConeGeometry(3.5, 14, 16, 1, true), sm); cone.rotation.z = -Math.PI / 2 + 0.45 + Math.PI; cone.position.set(Math.cos(0.45) * 7.8, Math.sin(0.45) * 7.8, 0); barrel.add(cone); }
  } else if (o.t === 'piste' && o.pts && o.pts.length > 1) buildPiste(o, g);
  else if (o.t === 'label') { const [x, y] = o.p, gz = hAt(x, y), p = W(x, y, gz); addMesh(g, new THREE.CylinderGeometry(0.06, 0.06, 4, 5), mat('pole', 0x5b616b), p.x, gz + 2, p.z); addMesh(g, new THREE.SphereGeometry(0.35, 10, 8), mat('lime', 0xd4f56a), p.x, gz + 4.1, p.z); }
  g.traverse((m) => { if (m.isMesh && !m.material.transparent) m.receiveShadow = false; });
  return { g, anim };
}
function smoothLine(pts, spacing) {
  pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.5);
  if (pts.length < 2) return pts.map((p) => p.slice());
  const c = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, 0, y)), false, 'centripetal');
  const n = Math.max(2, Math.ceil(c.getLength() / spacing)); return c.getSpacedPoints(n).map((v) => [v.x, v.z]);
}
function buildPiste(o, g) {
  if (!MAT.piste) MAT.piste = {};
  if (!MAT.piste[o.diff]) { MAT.piste[o.diff] = new THREE.MeshBasicMaterial({ color: DIFF[o.diff] || DIFF.niebieska, transparent: true, opacity: S.night ? 0.4 : 0.26, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, side: THREE.DoubleSide }); MAT.piste[o.diff].userData.shared = true; }
  const P2 = smoothLine(o.pts, 4), hw = (o.w || 30) / 2, cols = 7, v = [], idx = [];
  for (let i = 0; i < P2.length; i++) {
    const a = P2[Math.max(0, i - 1)], b = P2[Math.min(P2.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    for (let c = 0; c < cols; c++) { const t = (c / (cols - 1) - 0.5) * 2 * hw, x = P2[i][0] + nx * t, y = P2[i][1] + ny * t; const w = W(x, y, hAt(x, y) + 0.35); v.push(w.x, w.y, w.z); }
    if (i) for (let c = 0; c < cols - 1; c++) { const k = i * cols + c, k0 = k - cols; idx.push(k0, k0 + 1, k, k0 + 1, k + 1, k); }
  }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); rg.setIndex(idx);
  const rib = new THREE.Mesh(rg, MAT.piste[o.diff]); rib.renderOrder = 2; g.add(rib);
  const pm = mat('tyczka_' + o.diff, new THREE.Color(DIFF[o.diff] || DIFF.niebieska).getHex()), pg = new THREE.CylinderGeometry(0.07, 0.07, 1.8, 5);
  const P3 = smoothLine(o.pts, 35);
  for (let i = 0; i < P3.length; i++) {
    const a = P3[Math.max(0, i - 1)], b = P3[Math.min(P3.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    for (const sd of [-1, 1]) { const x = P3[i][0] - dy / L * hw * sd, y = P3[i][1] + dx / L * hw * sd, w = W(x, y, hAt(x, y) + 0.9); addMesh(g, pg, pm, w.x, w.y, w.z); }
  }
}
function rebuild(o) {
  const old = REG.get(o.id); if (old) { objRoot.remove(old.g); disposeTree(old.g); }
  const r = buildObject(o); objRoot.add(r.g); REG.set(o.id, { o, g: r.g, anim: r.anim });
}
function rebuildAll() { for (const { g } of REG.values()) { objRoot.remove(g); disposeTree(g); } REG.clear(); S.objects.forEach(rebuild); refreshLabels(); refreshSel(); renderPanel(); }
function refreshLabels() {
  const box2 = $('labels'); box2.innerHTML = ''; labels = [];
  for (const o of S.objects) {
    let text = '', at = null, cls = 'lbl', color = '';
    if (o.t === 'label') { text = o.text; at = [o.p[0], o.p[1], 5.2]; }
    else if (o.t === 'lift') { text = o.name; at = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2, (LIFT[o.kind] || LIFT.krzeselko).h + 3]; }
    else if (o.t === 'building' && o.name) { text = o.name; at = [o.p[0], o.p[1], o.h + 4]; }
    else if (o.t === 'piste' && o.pts && o.pts.length) { text = o.name; at = [o.pts[0][0], o.pts[0][1], 3]; cls = 'lbl piste'; color = DIFF[o.diff]; }
    if (!text || !at) continue;
    const el = document.createElement('div'); el.className = cls; el.textContent = text; if (color) el.style.setProperty('--c', color === DIFF.czarna ? '#e8e8ea' : color); box2.appendChild(el);
    labels.push({ el, x: at[0], y: at[1], dz: at[2] });
  }
}
const _P = new THREE.Vector3();
function placeLabels() {
  const vis = S.lay.napisy && S.lay.obiekty, W2 = view.clientWidth, H2 = view.clientHeight;
  for (const l of labels) {
    if (!vis) { l.el.style.display = 'none'; continue; }
    _P.copy(W(l.x, l.y, hAt(l.x, l.y) + l.dz)); const d = _P.distanceTo(cam.position); _P.project(cam);
    if (_P.z > 1 || d > 2500) { l.el.style.display = 'none'; continue; }
    l.el.style.display = 'block'; l.el.style.left = ((_P.x + 1) / 2 * W2) + 'px'; l.el.style.top = ((1 - _P.y) / 2 * H2) + 'px';
  }
}

// ---------- zaznaczenie i uchwyty ----------
let selBox = null;
const HANDLE = new THREE.MeshBasicMaterial({ color: 0xd4f56a, depthTest: false, transparent: true, opacity: 0.95 });
const handleGeo = new THREE.SphereGeometry(1, 14, 10); handleGeo.userData.shared = true;
function getSel() { return S.objects.find((o) => o.id === S.sel) || null; }
function refreshSel() {
  if (selBox) { scene.remove(selBox); selBox.geometry.dispose(); selBox = null; }
  while (handleRoot.children.length) handleRoot.remove(handleRoot.children[0]);
  const o = getSel(); if (!o) return;
  const r = REG.get(o.id); if (r && !['lift', 'lamprow', 'piste'].includes(o.t)) { selBox = new THREE.BoxHelper(r.g, 0xd4f56a); scene.add(selBox); }
  const keys = o.t === 'lift' || o.t === 'lamprow' ? [['a'], ['b']] : o.t === 'piste' ? o.pts.map((_, i) => ['pts', i]) : [['p']];
  for (const k of keys) {
    const c = k[0] === 'pts' ? o.pts[k[1]] : o[k[0]], m = new THREE.Mesh(handleGeo, HANDLE);
    m.position.copy(W(c[0], c[1], hAt(c[0], c[1]) + (o.t === 'lift' ? LIFT[o.kind].st : 1))); m.renderOrder = 10; m.userData.key = k; handleRoot.add(m);
  }
}
function select(id) { S.sel = id; refreshSel(); renderPanel(); }

// ---------- historia i zapis ----------
function commit() { const now = JSON.stringify(S.objects); if (now === lastSnap) return; hist.push(lastSnap); if (hist.length > 150) hist.shift(); fut = []; lastSnap = now; updatedAt = Date.now(); undoBtns(); refreshLabels(); scheduleSave(); }
function restore(snap) { S.objects = JSON.parse(snap); lastSnap = snap; updatedAt = Date.now(); if (!getSel()) S.sel = null; rebuildAll(); undoBtns(); scheduleSave(); }
function undo() { if (!hist.length) return; fut.push(lastSnap); restore(hist.pop()); }
function redo() { if (!fut.length) return; hist.push(lastSnap); restore(fut.pop()); }
function undoBtns() { $('undo').disabled = !hist.length; $('redo').disabled = !fut.length; }
let db = null, saveT = 0, saving = false, again = false;
const lsKey = () => 'snowgory:' + P.id;
function cloudMsg(t) { $('cloud').textContent = t; }
function scheduleSave() { try { localStorage.setItem(lsKey(), JSON.stringify({ objects: S.objects, updatedAt, name: P.name })); } catch (e) { /* brak pamięci przeglądarki */ } cloudMsg(db ? 'zapisuję…' : 'zapisano w tej przeglądarce'); clearTimeout(saveT); saveT = setTimeout(saveCloud, 1200); }
async function saveCloud() {
  if (!db) return; if (saving) { again = true; return; }
  saving = true;
  try { await db.doc('gory/' + P.id).set({ v: 1, name: P.name, objects: S.objects, updatedAt }); cloudMsg('zapisano'); }
  catch (e) { cloudMsg(e && e.code === 'invalid_argument' ? 'tylko podgląd, bez zapisu' : 'nie zapisano, spróbuję ponownie'); if (e && e.code === 'unavailable') setTimeout(saveCloud, 4000); }
  saving = false; if (again) { again = false; saveCloud(); }
}
function loadLocal() { try { const j = JSON.parse(localStorage.getItem(lsKey()) || 'null'); return j && Array.isArray(j.objects) ? j : null; } catch (e) { return null; } }
async function loadCloud() {
  db = await use('db');
  if (!db) { cloudMsg('zapis tylko w tej przeglądarce'); return; }
  const t = setTimeout(() => cloudMsg('chmura nie odpowiada, zapis lokalny'), 10000);
  try {
    const snap = await db.doc('gory/' + P.id).get(); clearTimeout(t);
    const d = snap.exists ? snap.data() : null;
    if (d && Array.isArray(d.objects) && (d.updatedAt || 0) > updatedAt) { S.objects = JSON.parse(JSON.stringify(d.objects)); updatedAt = d.updatedAt; lastSnap = JSON.stringify(S.objects); hist = []; fut = []; rebuildAll(); undoBtns(); }
    else if (updatedAt && (!d || (d.updatedAt || 0) < updatedAt)) saveCloud();
    cloudMsg('zapisano');
  } catch (e) { clearTimeout(t); cloudMsg('zapis tylko w tej przeglądarce'); }
}

// ---------- wybieranie punktów na terenie ----------
const rc = new THREE.Raycaster(), ndc = new THREE.Vector2();
function setNdc(e) { const r = renderer.domElement.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); rc.setFromCamera(ndc, cam); }
function terrainHit() {
  const o = rc.ray.origin, d = rc.ray.direction, p = new THREE.Vector3(); let t = 0.5, prev = 0;
  const below = (tt) => { p.copy(o).addScaledVector(d, tt); const [x, y] = fromW(p); if (x < 0 || y < 0 || x > P.w || y > P.h) return null; return p.y - hAt(x, y); };
  for (let k = 0; k < 4000 && t < 9000; k++) {
    const gap = below(t);
    if (gap !== null && gap <= 0) { let a = prev, b = t; for (let i = 0; i < 18; i++) { const m = (a + b) / 2, gg = below(m); if (gg !== null && gg <= 0) b = m; else a = m; } p.copy(o).addScaledVector(d, b); const [x, y] = fromW(p); return [x, y]; }
    prev = t; t += gap === null ? 4 : clamp(gap * 0.6, 0.4, 25);
  }
  return null;
}
function pickHandle() { const h = rc.intersectObjects(handleRoot.children, false)[0]; return h ? h.object.userData.key : null; }
function pickObject() {
  if (!S.lay.obiekty) return null;
  const hits = rc.intersectObjects(objRoot.children, true);
  for (const h of hits) { let o = h.object; while (o && !o.userData.oid) o = o.parent; if (o) return o.userData.oid; }
  return null;
}

// ---------- obsługa myszy ----------
const cvs = renderer.domElement;
let down = null, drag = null, rafEdit = 0;
cvs.addEventListener('contextmenu', (e) => e.preventDefault());
cvs.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  setNdc(e); down = { x: e.clientX, y: e.clientY };
  const key = getSel() ? pickHandle() : null;
  if (key) { drag = { key }; ctl.enabled = false; cvs.setPointerCapture(e.pointerId); return; }
  if (S.tool === 'select') {
    const id = pickObject();
    if (id) { if (id !== S.sel) select(id); const hit = terrainHit(); if (hit) { drag = { body: true, from: hit, orig: JSON.stringify(getSel()) }; ctl.enabled = false; cvs.setPointerCapture(e.pointerId); } }
  }
});
cvs.addEventListener('pointermove', (e) => {
  setNdc(e); const hit = terrainHit();
  if (hit) { const z = hAt(hit[0], hit[1]) + P.zmin, sl = slopeAt(hit[0], hit[1]).deg; $('cur').textContent = `E ${Math.round(P.x0 + hit[0]).toLocaleString('pl-PL')} · N ${Math.round(P.y0 + hit[1]).toLocaleString('pl-PL')} · ${z.toFixed(0)} m n.p.m. · nachylenie ${sl.toFixed(0)}°`; }
  if (drag && hit) {
    const o = getSel(); if (!o) return;
    if (drag.key) { const k = drag.key; if (k[0] === 'pts') o.pts[k[1]] = [hit[0], hit[1]]; else o[k[0]] = [hit[0], hit[1]]; }
    else { const src = JSON.parse(drag.orig), dx = hit[0] - drag.from[0], dy = hit[1] - drag.from[1], mv = (c) => [c[0] + dx, c[1] + dy];
      ['p', 'a', 'b'].forEach((k) => { if (src[k]) o[k] = mv(src[k]); }); if (src.pts) o.pts = src.pts.map(mv); }
    if (!rafEdit) rafEdit = requestAnimationFrame(() => { rafEdit = 0; rebuild(o); refreshSel(); });
  }
  updateDraftLine(hit);
});
cvs.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  const moved = down ? Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 : true; down = null;
  if (drag) { drag = null; ctl.enabled = true; try { cvs.releasePointerCapture(e.pointerId); } catch (x) { /* */ } const o = getSel(); if (o) { rebuild(o); refreshSel(); } commit(); renderPanel(); return; }
  if (moved) return;
  setNdc(e);
  if (S.tool === 'select') { if (!pickObject()) select(null); return; }
  const hit = terrainHit(); if (!hit) return;
  place(hit);
});
cvs.addEventListener('dblclick', () => { if (S.tool === 'piste') finishDraft(); });

// ---------- wstawianie ----------
function nextName(t, base) { return base + ' ' + (S.objects.filter((o) => o.t === t).length + 1); }
function add(o) { S.objects.push(o); rebuild(o); commit(); select(o.id); }
function place(hit) {
  const t = S.tool, pt = [hit[0], hit[1]];
  if (t === 'building') { const pr = BPRE[S.opt.bPreset]; add({ id: uid(), t, preset: S.opt.bPreset, name: pr.nazwa, p: pt, rot: 0, w: pr.w, d: pr.d, h: pr.h, roof: pr.roof, wall: pr.wall, roofc: pr.roofc }); }
  else if (t === 'lamp') add({ id: uid(), t, p: pt, h: S.opt.lampH });
  else if (t === 'cannon') add({ id: uid(), t, p: pt, rot: 0, on: true });
  else if (t === 'label') { add({ id: uid(), t, p: pt, text: 'Napis' }); setTimeout(() => { const i = document.querySelector('[data-k="text"]'); if (i) { i.focus(); i.select(); } }, 30); }
  else if (t === 'lift' || t === 'lamprow') {
    if (!S.draft) { S.draft = { pts: [pt] }; drawDraft(); hint(t === 'lift' ? 'Teraz kliknij górną stację. Esc anuluje.' : 'Kliknij koniec rzędu lamp. Esc anuluje.'); return; }
    const a = S.draft.pts[0]; S.draft = null; drawDraft();
    if (t === 'lift') { const K = LIFT[S.opt.liftKind]; let A = a, B = pt; if (hAt(A[0], A[1]) > hAt(B[0], B[1])) [A, B] = [B, A]; add({ id: uid(), t, kind: S.opt.liftKind, name: nextName('lift', K.nazwa), a: A, b: B, sp: K.sp, h: K.h, cabs: true }); }
    else add({ id: uid(), t, a, b: pt, sp: S.opt.rowSp, h: S.opt.lampH });
    setTool('select');
  } else if (t === 'piste') { if (!S.draft) S.draft = { pts: [] }; S.draft.pts.push(pt); drawDraft(); hint(`Punkt ${S.draft.pts.length}. Klikaj dalej w dół trasy, dwuklik albo Enter kończy, Esc anuluje.`); }
}
function finishDraft() {
  if (S.tool === 'piste' && S.draft && S.draft.pts.length > 1) {
    const pts = S.draft.pts.filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1); S.draft = null; drawDraft();
    if (pts.length < 2) return;
    add({ id: uid(), t: 'piste', name: nextName('piste', 'Trasa'), diff: S.opt.diff, w: S.opt.pisteW, pts }); setTool('select');
  }
}
const draftMat = new THREE.LineBasicMaterial({ color: 0xd4f56a, depthTest: false });
let draftLine = null;
function drawDraft() {
  while (draftRoot.children.length) { const c = draftRoot.children[0]; draftRoot.remove(c); if (c.geometry && c.geometry !== handleGeo) c.geometry.dispose(); }
  draftLine = null; if (!S.draft) { hint(''); return; }
  for (const p of S.draft.pts) { const m = new THREE.Mesh(handleGeo, HANDLE); m.position.copy(W(p[0], p[1], hAt(p[0], p[1]) + 1)); m.renderOrder = 10; draftRoot.add(m); }
  draftLine = new THREE.Line(new THREE.BufferGeometry(), draftMat); draftLine.renderOrder = 11; draftRoot.add(draftLine);
}
function updateDraftLine(hit) {
  if (!S.draft || !draftLine) return;
  const pts = S.draft.pts.concat(hit ? [hit] : []), v = [];
  const seq = pts.length > 1 ? smoothLine(pts, 3) : pts;
  for (const [x, y] of seq) v.push(W(x, y, hAt(x, y) + 0.8));
  draftLine.geometry.dispose(); draftLine.geometry = new THREE.BufferGeometry().setFromPoints(v);
  if (hit && S.draft.pts.length) { const a = S.draft.pts[S.draft.pts.length - 1], L = Math.hypot(hit[0] - a[0], hit[1] - a[1]); if (S.tool !== 'piste') hint(`Długość ${L.toFixed(0)} m, przewyższenie ${Math.abs(hAt(hit[0], hit[1]) - hAt(a[0], a[1])).toFixed(0)} m. Kliknij, aby zakończyć.`); }
}
function hint(t) { const h = $('hint'); h.textContent = t; h.style.display = t ? 'block' : 'none'; }

// ---------- narzędzia i panel ----------
function setTool(t) {
  S.tool = t; S.draft = null; drawDraft();
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  cvs.style.cursor = t === 'select' ? 'default' : 'crosshair';
  const H = { lift: 'Kliknij dolną stację wyciągu.', building: 'Kliknij, gdzie postawić budynek.', lamp: 'Kliknij, gdzie postawić lampę.', lamprow: 'Kliknij początek rzędu lamp.', cannon: 'Kliknij, gdzie postawić armatkę.', piste: 'Klikaj punkty trasy od góry do dołu.', label: 'Kliknij, gdzie dodać napis.' };
  hint(H[t] || ''); if (t !== 'select') S.sel = null; refreshSel(); renderPanel();
}
$('tools').innerHTML = TOOLS.map(([t, ic, n, k]) => `<button class="tool" data-tool="${t}" title="${n} (${k})"><i class="ti ${ic}" aria-hidden="true"></i>${n}<kbd>${k}</kbd></button>`).join('');
$('tools').addEventListener('click', (e) => { const b = e.target.closest('.tool'); if (b) setTool(b.dataset.tool); });

const segs = (key, opts, cur) => `<div class="seg" data-opt="${key}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const fNum = (k, label, v, min, max, st, unit) => `<div class="f"><label for="f_${k}">${label}</label><div class="rv"><input type="range" id="f_${k}" data-k="${k}" data-num="1" min="${min}" max="${max}" step="${st}" value="${v}"><span>${(+v).toFixed(st < 1 ? 1 : 0)}${unit}</span></div></div>`;
const fTxt = (k, label, v) => `<div class="f"><label for="f_${k}">${label}</label><input type="text" id="f_${k}" data-k="${k}" value="${esc(v || '')}"></div>`;
const fSel = (k, label, v, opts) => `<div class="f"><label for="f_${k}">${label}</label><select id="f_${k}" data-k="${k}">${opts.map(([a, b]) => `<option value="${a}" ${a === v ? 'selected' : ''}>${b}</option>`).join('')}</select></div>`;
function lenOf(o) { if (o.a && o.b) return Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]); if (o.pts) { let L = 0; for (let i = 1; i < o.pts.length; i++) L += Math.hypot(o.pts[i][0] - o.pts[i - 1][0], o.pts[i][1] - o.pts[i - 1][1]); return L; } return 0; }
function renderPanel() {
  const p = $('panel'), o = getSel();
  if (o) {
    let f = '';
    if (o.t === 'lift') { const L = lenOf(o), dz = hAt(o.b[0], o.b[1]) - hAt(o.a[0], o.a[1]), nd = liftNodes(o).nodes.length - 2;
      f = fTxt('name', 'Nazwa', o.name) + `<div class="f"><label>Rodzaj</label>${segs('kind', Object.entries(LIFT).map(([k, v]) => [k, v.nazwa]), o.kind)}</div>` + fNum('sp', 'Co ile podpora', o.sp, 20, 250, 5, ' m') + fNum('h', 'Wys. podpór', o.h, 4, 30, 0.5, ' m') +
        `<label class="chk"><input type="checkbox" data-k="cabs" ${o.cabs !== false ? 'checked' : ''}> Ruchome ${o.kind === 'orczyk' ? 'talerzyki' : o.kind === 'gondola' ? 'gondole' : 'krzesełka'}</label>` +
        `<div class="stats"><div><b>${L.toFixed(0)} m</b><span>długość</span></div><div><b>${dz.toFixed(0)} m</b><span>przewyższenie</span></div><div><b>${nd}</b><span>podpór</span></div><div><b>${(L / LIFT[o.kind].speed / 60).toFixed(1)} min</b><span>czas jazdy</span></div></div>`; }
    else if (o.t === 'building') f = fTxt('name', 'Nazwa', o.name) + fNum('rot', 'Obrót', o.rot || 0, 0, 359, 1, '°') + fNum('w', 'Długość', o.w, 3, 60, 0.5, ' m') + fNum('d', 'Szerokość', o.d, 3, 40, 0.5, ' m') + fNum('h', 'Wys. ścian', o.h, 2, 20, 0.5, ' m') +
      fSel('roof', 'Dach', o.roof, [['dwuspadowy', 'dwuspadowy'], ['plaski', 'płaski']]) + fSel('wall', 'Ściany', o.wall, [['drewno', 'drewno'], ['bialy', 'biały tynk'], ['szary', 'szary']]) + fSel('roofc', 'Kolor dachu', o.roofc, [['grafit', 'grafit'], ['czerwony', 'czerwony'], ['snieg', 'pod śniegiem']]);
    else if (o.t === 'lamp') f = fNum('h', 'Wysokość', o.h, 4, 20, 0.5, ' m');
    else if (o.t === 'lamprow') f = fNum('sp', 'Co ile lampa', o.sp, 8, 80, 1, ' m') + fNum('h', 'Wysokość', o.h, 4, 20, 0.5, ' m') + `<p>${Math.round(lenOf(o) / o.sp) + 1} lamp na ${lenOf(o).toFixed(0)} m</p>`;
    else if (o.t === 'cannon') f = fNum('rot', 'Kierunek', o.rot || 0, 0, 359, 1, '°') + `<label class="chk"><input type="checkbox" data-k="on" ${o.on !== false ? 'checked' : ''}> Śnieży</label>`;
    else if (o.t === 'piste') f = fTxt('name', 'Nazwa', o.name) + `<div class="f"><label>Trudność</label>${segs('diff', Object.keys(DIFF).map((k) => [k, `<span class="dot" style="background:${DIFF[k]}"></span>`]), o.diff)}</div>` + fNum('w', 'Szerokość', o.w || 30, 6, 120, 1, ' m') +
      `<div class="stats"><div><b>${lenOf(o).toFixed(0)} m</b><span>długość</span></div><div><b>${(hAt(o.pts[0][0], o.pts[0][1]) - hAt(o.pts[o.pts.length - 1][0], o.pts[o.pts.length - 1][1])).toFixed(0)} m</b><span>spadek</span></div></div><p>Przeciągnij zielone punkty, żeby poprawić przebieg.</p>`;
    else if (o.t === 'label') f = fTxt('text', 'Tekst', o.text);
    p.innerHTML = `<div class="sec"><h3>${KIND[o.t]}</h3><h2>${esc(o.name || o.text || KIND[o.t])}</h2></div><div class="sec" id="form">${f}</div>
      <div class="row"><button class="btn" id="dup"><i class="ti ti-copy"></i>Duplikuj</button><button class="btn" id="del"><i class="ti ti-trash"></i>Usuń</button><button class="btn" id="look"><i class="ti ti-focus-2"></i>Pokaż</button></div>
      <p style="font-size:12px">Przeciągnij obiekt albo jego punkty. R obraca o 15°, Del usuwa, Ctrl+D duplikuje.</p>`;
    $('dup').onclick = duplicate; $('del').onclick = removeSel; $('look').onclick = () => focusOn(o);
    return;
  }
  if (S.tool !== 'select') {
    let f = '';
    if (S.tool === 'lift') f = segs('liftKind', Object.entries(LIFT).map(([k, v]) => [k, v.nazwa]), S.opt.liftKind) + '<p>Kliknij dolną, potem górną stację. Podpory, liny i krzesełka ustawią się same, z zapasem nad terenem.</p>';
    else if (S.tool === 'building') f = segs('bPreset', Object.entries(BPRE).map(([k, v]) => [k, v.nazwa]), S.opt.bPreset) + '<p>Wymiary, dach i kolory zmienisz po postawieniu.</p>';
    else if (S.tool === 'lamp' || S.tool === 'lamprow') f = (S.tool === 'lamprow' ? fNumOpt('rowSp', 'Co ile lampa', S.opt.rowSp, 8, 80, 1, ' m') : '') + fNumOpt('lampH', 'Wysokość', S.opt.lampH, 4, 20, 0.5, ' m') + '<p>Lampy świecą po przełączeniu na noc.</p>';
    else if (S.tool === 'piste') f = segs('diff', Object.keys(DIFF).map((k) => [k, `<span class="dot" style="background:${DIFF[k]}"></span> ${k}`]), S.opt.diff) + fNumOpt('pisteW', 'Szerokość', S.opt.pisteW, 6, 120, 1, ' m') + '<p>Klikaj środek trasy od góry do dołu. Dwuklik albo Enter kończy.</p>';
    else f = '<p>Kliknij na terenie.</p>';
    p.innerHTML = `<div class="sec"><h3>Narzędzie</h3><h2>${TOOLS.find((x) => x[0] === S.tool)[2]}</h2></div><div class="sec">${f}</div>`;
    return;
  }
  const cnt = (t) => S.objects.filter((o) => o.t === t).length, nT = P ? P.trees.length / 3 : 0;
  const list = S.objects.map((o) => `<button data-id="${o.id}" class="${o.id === S.sel ? 'on' : ''}"><i class="ti ${ICON[o.t]}"></i>${esc(o.name || o.text || KIND[o.t])}</button>`).join('');
  p.innerHTML = `<div class="sec"><h3>Góra</h3><h2>${esc(P ? P.name : '')}</h2>
    <div class="stats"><div><b>${P ? (P.zmax).toFixed(0) : 0} m</b><span>różnica wysokości</span></div><div><b>${P ? (P.w / 1000).toFixed(2) + '×' + (P.h / 1000).toFixed(2) : ''} km</b><span>obszar, siatka ${P ? P.step : ''} m</span></div><div><b>${nT.toLocaleString('pl-PL')}</b><span>drzew z danych</span></div><div><b>${cnt('lift')}</b><span>wyciągów</span></div></div></div>
    <div class="sec"><h3>Warstwy</h3>
      ${[['las', 'Las'], ['zjazdy', 'Twoje zjazdy'], ['obiekty', 'Obiekty'], ['napisy', 'Napisy'], ['cienie', 'Cienie']].map(([k, l]) => `<label class="chk"><input type="checkbox" data-lay="${k}" ${S.lay[k] ? 'checked' : ''}> ${l}</label>`).join('')}
      <label class="chk"><input type="checkbox" id="contour" ${S.contour ? 'checked' : ''}> Poziomice co 10 m</label></div>
    <div class="sec"><h3>Obiekty (${S.objects.length})</h3>${S.objects.length ? `<div class="list" id="olist">${list}</div>` : `<div class="empty"><b>Pusto na stoku.</b> Zacznij od wyciągu: wybierz <b>Wyciąg</b> po lewej i kliknij dolną, a potem górną stację. Wyciągi, trasy i budynki możesz też wczytać z OpenStreetMap w <b>Importuj</b>.</div>`}</div>
    <div class="sec"><h3>Sterowanie</h3><p>Lewy przycisk obraca, prawy przesuwa, kółko przybliża. Skróty narzędzi są pod ich nazwami.</p><div class="row"><button class="btn" id="home"><i class="ti ti-home"></i>Widok startowy</button></div></div>`;
  $('home').onclick = homeView;
  const ol = $('olist'); if (ol) ol.addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) { select(b.dataset.id); focusOn(getSel()); } });
  p.querySelectorAll('[data-lay]').forEach((c) => c.addEventListener('change', () => { S.lay[c.dataset.lay] = c.checked; applyLayers(); }));
  $('contour').addEventListener('change', (e) => { S.contour = e.target.checked; applyLayers(); });
}
function fNumOpt(k, label, v, min, max, st, unit) { return fNum(k, label, v, min, max, st, unit).replace('data-k=', 'data-optk='); }
$('panel').addEventListener('click', (e) => {
  const b = e.target.closest('.seg button'); if (!b) return;
  const key = b.parentElement.dataset.opt, v = b.dataset.v, o = getSel();
  if (o && key in o) { o[key] = v; if (key === 'kind') { o.sp = LIFT[v].sp; o.h = LIFT[v].h; } rebuild(o); refreshSel(); commit(); renderPanel(); }
  else { S.opt[key] = v; renderPanel(); }
});
$('panel').addEventListener('input', (e) => {
  const el = e.target, o = getSel();
  if (el.dataset.optk) { S.opt[el.dataset.optk] = +el.value; el.nextElementSibling.textContent = (+el.value) + (el.closest('.f').querySelector('label').textContent.includes('Wys') ? ' m' : ' m'); return; }
  if (!o || !el.dataset.k || el.type === 'checkbox') return;
  const k = el.dataset.k; o[k] = el.dataset.num ? +el.value : el.value;
  if (el.dataset.num) { const sp = el.nextElementSibling, st = +el.step; sp.textContent = (+el.value).toFixed(st < 1 ? 1 : 0) + sp.textContent.replace(/^[-\d.,]+/, ''); }
  if (!rafEdit) rafEdit = requestAnimationFrame(() => { rafEdit = 0; rebuild(o); refreshSel(); if (k === 'name' || k === 'text') refreshLabels(); });
});
$('panel').addEventListener('change', (e) => {
  const el = e.target, o = getSel(); if (!o || !el.dataset.k) return;
  if (el.type === 'checkbox') o[el.dataset.k] = el.checked; else if (el.tagName === 'SELECT') o[el.dataset.k] = el.value;
  rebuild(o); refreshSel(); commit(); renderPanel();
});
function duplicate() { const o = getSel(); if (!o) return; const c = JSON.parse(JSON.stringify(o)), mv = (p) => [p[0] + 12, p[1] - 12]; c.id = uid(); ['p', 'a', 'b'].forEach((k) => { if (c[k]) c[k] = mv(c[k]); }); if (c.pts) c.pts = c.pts.map(mv); if (c.name) c.name += ' (kopia)'; add(c); }
function removeSel() { const o = getSel(); if (!o) return; const r = REG.get(o.id); if (r) { objRoot.remove(r.g); disposeTree(r.g); REG.delete(o.id); } S.objects = S.objects.filter((x) => x !== o); S.sel = null; refreshSel(); commit(); renderPanel(); toast('Usunięto. Ctrl+Z przywraca.'); }
function focusOn(o) {
  if (!o) return; const c = o.p || (o.a ? [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2] : o.pts[Math.floor(o.pts.length / 2)]);
  const T = W(c[0], c[1], hAt(c[0], c[1])), dir = cam.position.clone().sub(ctl.target), dist = clamp(lenOf(o) * 1.1 + 60, 70, 900);
  ctl.target.copy(T); cam.position.copy(T).add(dir.setLength(dist)); ctl.update();
}
addEventListener('keydown', (e) => {
  if (e.target.closest('input,select,textarea') || $('modal').classList.contains('on')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); duplicate(); return; }
  if (e.key === 'Escape') { if (S.draft) { S.draft = null; drawDraft(); } else if (S.tool !== 'select') setTool('select'); else select(null); return; }
  if (e.key === 'Enter') { finishDraft(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { removeSel(); return; }
  if (k === 'r') { const o = getSel(); if (o && 'rot' in o) { o.rot = ((o.rot || 0) + 15) % 360; rebuild(o); refreshSel(); commit(); renderPanel(); } return; }
  const t = TOOLS.find((x) => x[3].toLowerCase() === k); if (t && !e.ctrlKey && !e.metaKey) setTool(t[0]);
});
$('undo').onclick = undo; $('redo').onclick = redo;
$('night').onclick = () => setNight(!S.night);
$('mname').addEventListener('change', (e) => { if (!P) return; P.name = e.target.value.trim() || P.name; e.target.value = P.name; renderPanel(); scheduleSave(); });

// ---------- eksport ----------
function packJSON() {
  return JSON.stringify({ format: 'snowgora', v: 1, id: P.id, name: P.name, crs: 'EPSG:2180', x0: P.x0, y0: P.y0, step: P.step, nx: P.nx, ny: P.ny, zmin: P.zmin, zs: P.zs, ts: P.ts, th: P.th,
    dem: bufToB64(P.dem.buffer), trees: bufToB64(P.trees.buffer), objects: S.objects, tool: 'Snow edytor gór ' + VER, saved: new Date().toISOString() });
}
$('exp').onclick = async () => {
  const dl = await use('downloads'), name = P.id + '.snowgora.json';
  if (!dl) { toast('Zapisywanie plików nie działa w tym widoku. Otwórz edytor na claude.ai w przeglądarce.', 5000); return; }
  try { await dl.save({ filename: name, data: new Blob([packJSON()]) }); toast('Zapisano ' + name + '. Ten plik wczytasz w apce Snow: Importuj górę.', 4500); }
  catch (e) { toast(e && e.code === 'declined' ? 'Anulowano zapis.' : 'Nie udało się zapisać pliku: ' + ((e && e.message) || e), 4500); }
};

// ---------- import ----------
function modal(html) { $('dlg').innerHTML = html; $('modal').classList.add('on'); }
function closeModal() { $('modal').classList.remove('on'); }
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
function overpassQuery() {
  const c = [[0, 0], [P.w, 0], [0, P.h], [P.w, P.h]].map(([x, y]) => GEO.inv(P.x0 + x, P.y0 + y));
  const s = Math.min(...c.map((v) => v[1])).toFixed(5), n = Math.max(...c.map((v) => v[1])).toFixed(5), w = Math.min(...c.map((v) => v[0])).toFixed(5), e = Math.max(...c.map((v) => v[0])).toFixed(5), bb = `${s},${w},${n},${e}`;
  return `[out:json][timeout:60];\n(\n  way["aerialway"](${bb});\n  way["piste:type"="downhill"](${bb});\n  way["building"](${bb});\n);\nout geom;`;
}
$('imp').onclick = () => {
  modal(`<h2>Importuj</h2>
  <div class="opt"><b>Paczka góry Snow (.json)</b><p>Plik zapisany przyciskiem Eksportuj: teren, las i wszystkie obiekty.</p><input type="file" id="fpack" accept=".json,application/json"></div>
  <div class="opt"><b>Nowa góra z geoportalu</b><p>NMT to rzeźba terenu (wymagany). NMPT to pokrycie terenu, z niego powstaje las (opcjonalny). Możesz dać po kilka arkuszy .asc naraz.</p>
    <div class="f"><label for="fnmt">NMT .asc</label><input type="file" id="fnmt" accept=".asc,.txt" multiple></div>
    <div class="f"><label for="fnmpt">NMPT .asc</label><input type="file" id="fnmpt" accept=".asc,.txt" multiple></div>
    <div class="f"><label for="gname">Nazwa</label><input type="text" id="gname" placeholder="np. Szczyrk SMR"></div>
    <div class="row"><button class="btn pri" id="goasc"><i class="ti ti-mountain"></i>Wczytaj teren</button></div></div>
  <div class="opt"><b>Wyciągi, trasy i budynki z OpenStreetMap</b><p>1. Skopiuj zapytanie. 2. Na overpass-turbo.eu wklej je i kliknij Uruchom. 3. Eksport → GeoJSON → pobierz. 4. Wczytaj plik tutaj.</p>
    <pre id="oq"></pre><div class="row"><button class="btn" id="copyq"><i class="ti ti-copy"></i>Kopiuj zapytanie</button><a class="btn" href="https://overpass-turbo.eu/" target="_blank" rel="noopener"><i class="ti ti-external-link"></i>overpass-turbo.eu</a></div>
    <input type="file" id="fosm" accept=".geojson,.json"></div>
  <div class="row"><span class="sp"></span><button class="btn" data-close>Zamknij</button></div>`);
  $('oq').textContent = overpassQuery();
  $('copyq').onclick = async () => { try { await navigator.clipboard.writeText(overpassQuery()); toast('Skopiowano zapytanie.'); } catch (e) { toast('Nie mogę skopiować. Zaznacz tekst ręcznie.'); } };
  $('fpack').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const j = JSON.parse(await f.text()); if (j.format !== 'snowgora') throw new Error('to nie jest paczka Snow'); closeModal(); await openPack(j, true); toast('Wczytano ' + j.name + '.'); } catch (x) { toast('Nie wczytano: ' + x.message, 5000); } };
  $('fosm').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const n = importOSM(JSON.parse(await f.text())); closeModal(); toast(n); } catch (x) { toast('Nie wczytano: ' + x.message, 5000); } };
  $('goasc').onclick = async () => {
    const a = [...$('fnmt').files], b = [...$('fnmpt').files]; if (!a.length) { toast('Wybierz co najmniej jeden plik NMT.'); return; }
    $('goasc').disabled = true; $('goasc').textContent = 'Czytam pliki…';
    try { const nmt = await Promise.all(a.map(readAsc)), nmpt = await Promise.all(b.map(readAsc)); cropDialog(nmt, nmpt, $('gname').value.trim() || 'Nowa góra'); }
    catch (x) { toast('Nie wczytano: ' + x.message, 5000); $('goasc').disabled = false; $('goasc').textContent = 'Wczytaj teren'; }
  };
};
async function readAsc(file) {
  const t = await file.text(); let pos = 0; const H = {};
  for (let k = 0; k < 6; k++) { const nl = t.indexOf('\n', pos), line = t.slice(pos, nl).trim().split(/\s+/); if (line.length !== 2 || isNaN(+line[1])) break; H[line[0].toLowerCase()] = +line[1]; pos = nl + 1; }
  const nc = H.ncols, nr = H.nrows, cs = H.cellsize; if (!nc || !nr || !cs) throw new Error(file.name + ': brak nagłówka ASC');
  const nd = H.nodata_value ?? -9999, data = new Float32Array(nc * nr); let i = 0, num = 0, sign = 1, frac = 0, inNum = false, dot = false, ex = false, exp = 0, es = 1;
  const push = () => { if (!inNum) return; let v = sign * (num + frac); if (ex) v *= Math.pow(10, es * exp); data[i++] = v === nd ? NaN : v; num = 0; frac = 0; sign = 1; inNum = false; dot = false; ex = false; exp = 0; es = 1; };
  let scale = 0.1;
  for (let p = pos; p < t.length && i < data.length; p++) {
    const c = t.charCodeAt(p);
    if (c >= 48 && c <= 57) { inNum = true; if (ex) exp = exp * 10 + (c - 48); else if (dot) { frac += (c - 48) * scale; scale *= 0.1; } else num = num * 10 + (c - 48); }
    else if (c === 46) { dot = true; scale = 0.1; } else if (c === 45) { if (ex) es = -1; else sign = -1; inNum = true; } else if (c === 101 || c === 69) ex = true;
    else push();
  }
  push();
  const corner = 'xllcorner' in H, x0 = (corner ? H.xllcorner : H.xllcenter) + (corner ? cs / 2 : 0), y0 = (corner ? H.yllcorner : H.yllcenter) + (corner ? cs / 2 : 0);
  return { nc, nr, cs, x0, y0, data, name: file.name };   // wiersz 0 = północ
}
function sampler(grids) {
  return (x, y) => {
    for (const g of grids) {
      const fx = (x - g.x0) / g.cs, fy = (y - g.y0) / g.cs; if (fx < 0 || fy < 0 || fx > g.nc - 1 || fy > g.nr - 1) continue;
      const i = Math.min(g.nc - 2, Math.floor(fx)), j = Math.min(g.nr - 2, Math.floor(fy)), u = fx - i, v = fy - j, r0 = g.nr - 1 - j, r1 = r0 - 1, d = g.data, n = g.nc;
      const a = d[r0 * n + i], b = d[r0 * n + i + 1], c = d[r1 * n + i], e = d[r1 * n + i + 1];
      const val = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + e * u) * v; if (!isNaN(val)) return val;
      const nn = d[Math.round(g.nr - 1 - fy) * n + Math.round(fx)]; if (!isNaN(nn)) return nn;
    }
    return NaN;
  };
}
function cropDialog(nmt, nmpt, name) {
  const minX = Math.min(...nmt.map((g) => g.x0)), minY = Math.min(...nmt.map((g) => g.y0)), maxX = Math.max(...nmt.map((g) => g.x0 + (g.nc - 1) * g.cs)), maxY = Math.max(...nmt.map((g) => g.y0 + (g.nr - 1) * g.cs));
  const Wd = maxX - minX, Hd = maxY - minY, f = Math.max(Wd, Hd) / 520, cw = Math.round(Wd / f), ch = Math.round(Hd / f), zs = sampler(nmt);
  const z = new Float32Array(cw * ch); let lo = 1e9, hi = -1e9;
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) { const v = zs(minX + i * f, maxY - j * f); z[j * cw + i] = v; if (!isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
  modal(`<h2>Wybierz obszar</h2><p style="color:var(--mute);margin:0">Przeciągnij prostokąt wokół stoku. Im mniejszy obszar, tym dokładniejsza siatka.</p><canvas id="cropc" width="${cw}" height="${ch}"></canvas><p id="cinfo" style="margin:0"></p><div class="row"><span class="sp"></span><button class="btn" data-close>Anuluj</button><button class="btn pri" id="cgo">Zbuduj górę</button></div>`);
  const cv = $('cropc'), g = cv.getContext('2d'), img = g.createImageData(cw, ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const k = j * cw + i, v = z[k]; if (isNaN(v)) { img.data[k * 4 + 3] = 0; continue; }
    const dx = (z[j * cw + Math.min(cw - 1, i + 1)] - z[j * cw + Math.max(0, i - 1)]) / (2 * f), dy = (z[Math.max(0, j - 1) * cw + i] - z[Math.min(ch - 1, j + 1) * cw + i]) / (2 * f);
    const sh = clamp(0.55 + (-dx * 0.7 + dy * 0.7) * 0.9, 0, 1), t = (v - lo) / Math.max(1, hi - lo), c = (0.35 + 0.65 * sh) * (0.75 + 0.25 * t) * 255;
    img.data[k * 4] = c; img.data[k * 4 + 1] = c * 1.02; img.data[k * 4 + 2] = c * 1.08; img.data[k * 4 + 3] = 255;
  }
  let R = { x: cw * 0.1, y: ch * 0.1, w: cw * 0.8, h: ch * 0.8 }, a0 = null;
  const draw = () => { g.putImageData(img, 0, 0); g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, 0, cw, ch); g.putImageData(img, 0, 0, R.x, R.y, R.w, R.h); g.strokeStyle = '#D4F56A'; g.lineWidth = 2; g.strokeRect(R.x, R.y, R.w, R.h);
    const wm = R.w * f, hm = R.h * f, st = Math.max(1, Math.ceil(Math.sqrt(wm * hm / 300000))); $('cinfo').textContent = `${(wm / 1000).toFixed(2)} × ${(hm / 1000).toFixed(2)} km, siatka ${st} m, ${nmpt.length ? 'las z NMPT' : 'bez lasu (brak NMPT)'}`; };
  const at = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * cw, (e.clientY - r.top) / r.height * ch]; };
  cv.onpointerdown = (e) => { a0 = at(e); cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = (e) => { if (!a0) return; const b = at(e); R = { x: Math.min(a0[0], b[0]), y: Math.min(a0[1], b[1]), w: Math.max(8, Math.abs(b[0] - a0[0])), h: Math.max(8, Math.abs(b[1] - a0[1])) }; draw(); };
  cv.onpointerup = () => { a0 = null; };
  draw();
  $('cgo').onclick = () => { $('cgo').disabled = true; $('cgo').textContent = 'Liczę…'; setTimeout(() => { try { const pk = buildPack(nmt, nmpt, name, minX + R.x * f, maxY - (R.y + R.h) * f, R.w * f, R.h * f); closeModal(); openPack(pk, false); toast(`Gotowe: ${pk.name}, ${(pk.trees.length / 3).toLocaleString('pl-PL')} drzew.`, 4000); } catch (x) { toast('Błąd: ' + x.message, 5000); $('cgo').disabled = false; } }, 30); };
}
function buildPack(nmt, nmpt, name, X0, Y0, Wm, Hm) {
  const st = Math.max(1, Math.ceil(Math.sqrt(Wm * Hm / 300000))), nx = Math.floor(Wm / st) + 1, ny = Math.floor(Hm / st) + 1, zs = sampler(nmt), z = new Float32Array(nx * ny);
  let lo = 1e9, hi = -1e9;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const v = zs(X0 + i * st, Y0 + j * st); z[j * nx + i] = v; if (!isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
  if (lo > hi) throw new Error('w tym obszarze nie ma danych NMT');
  for (let k = 0; k < z.length; k++) if (isNaN(z[k])) z[k] = lo;
  const zmin = Math.floor(lo), zsc = hi - zmin > 650 ? 0.02 : 0.01, dem = new Uint16Array(nx * ny);
  for (let k = 0; k < z.length; k++) dem[k] = Math.round((z[k] - zmin) / zsc);
  let tr = [];
  if (nmpt.length) {
    const ss = sampler(nmpt), cw = Math.floor(Wm) + 1, chh = Math.floor(Hm) + 1, C = new Float32Array(cw * chh);
    for (let j = 0; j < chh; j++) for (let i = 0; i < cw; i++) { const a = ss(X0 + i, Y0 + j), b = zs(X0 + i, Y0 + j); C[j * cw + i] = isNaN(a) || isNaN(b) ? 0 : clamp(a - b, 0, 45); }
    const blur = (A) => { const B = new Float32Array(A.length); for (let j = 1; j < chh - 1; j++) for (let i = 1; i < cw - 1; i++) { let s = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) s += A[(j + dj) * cw + i + di]; B[j * cw + i] = s / 9; } return B; };
    const Cs = blur(C); let rad = 2;
    const find = (r) => { const out = []; for (let j = r; j < chh - r; j++) for (let i = r; i < cw - r; i++) { const v = Cs[j * cw + i]; if (v < 4) continue; let mx = true; for (let dj = -r; dj <= r && mx; dj++) for (let di = -r; di <= r; di++) if (Cs[(j + dj) * cw + i + di] > v) { mx = false; break; } if (mx) out.push(i, j, Math.max(v, C[j * cw + i])); } return out; };
    tr = find(rad); while (tr.length / 3 > 40000 && rad < 6) tr = find(++rad);
  }
  const trees = new Uint16Array(tr.length); for (let k = 0; k < tr.length; k += 3) { trees[k] = Math.round(tr[k] * 10); trees[k + 1] = Math.round(tr[k + 1] * 10); trees[k + 2] = Math.round(tr[k + 2] * 100); }
  return { format: 'snowgora', v: 1, id: slug(name), name, x0: Math.round(X0), y0: Math.round(Y0), step: st, nx, ny, zmin, zs: zsc, ts: 0.1, th: 0.01, dem, trees, objects: [] };
}
function importOSM(gj) {
  if (!gj || !Array.isArray(gj.features)) throw new Error('to nie jest GeoJSON');
  const to = (c) => { const [x, y] = GEO.fwd(c[0], c[1]); return [x - P.x0, y - P.y0]; }, inside = (p) => p[0] > -50 && p[1] > -50 && p[0] < P.w + 50 && p[1] < P.h + 50;
  const LK = { chair_lift: 'krzeselko', drag_lift: 'orczyk', 't-bar': 'orczyk', 'j-bar': 'orczyk', platter: 'orczyk', rope_tow: 'orczyk', gondola: 'gondola', cable_car: 'gondola', mixed_lift: 'gondola' };
  const DF = { novice: 'zielona', easy: 'niebieska', intermediate: 'czerwona', advanced: 'czarna', expert: 'czarna', freeride: 'czarna' };
  let nl = 0, np = 0, nb = 0;
  for (const f of gj.features) {
    const pr = f.properties || {}, g = f.geometry; if (!g) continue;
    const name = pr.name || pr['piste:name'] || '';
    if (pr.aerialway && LK[pr.aerialway] && g.type === 'LineString') {
      let a = to(g.coordinates[0]), b = to(g.coordinates[g.coordinates.length - 1]); if (!inside(a) && !inside(b)) continue;
      if (hAt(a[0], a[1]) > hAt(b[0], b[1])) [a, b] = [b, a]; const k = LK[pr.aerialway], K = LIFT[k];
      S.objects.push({ id: uid(), t: 'lift', kind: k, name: name || nextName('lift', K.nazwa), a, b, sp: K.sp, h: K.h, cabs: true }); nl++;
    } else if (pr['piste:type'] === 'downhill' && g.type === 'LineString') {
      let pts = g.coordinates.map(to).filter(inside); if (pts.length < 2) continue;
      if (hAt(pts[0][0], pts[0][1]) < hAt(pts[pts.length - 1][0], pts[pts.length - 1][1])) pts.reverse();
      S.objects.push({ id: uid(), t: 'piste', name: name || nextName('piste', 'Trasa'), diff: DF[pr['piste:difficulty']] || 'niebieska', w: 30, pts }); np++;
    } else if (pr.building && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
      const ring = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0]).map(to); const c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]); if (!inside(c)) continue;
      let best = 0, ang = 0; for (let i = 1; i < ring.length; i++) { const L = Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]); if (L > best) { best = L; ang = Math.atan2(ring[i][1] - ring[i - 1][1], ring[i][0] - ring[i - 1][0]); } }
      const ca = Math.cos(ang), sa = Math.sin(ang), us = ring.map((p) => (p[0] - c[0]) * ca + (p[1] - c[1]) * sa), vs = ring.map((p) => -(p[0] - c[0]) * sa + (p[1] - c[1]) * ca);
      const w = Math.max(3, Math.max(...us) - Math.min(...us)), d = Math.max(3, Math.max(...vs) - Math.min(...vs)), lv = +pr['building:levels'] || 0, h = +pr.height || (lv ? lv * 3 : (w * d > 300 ? 7 : 4.5));
      S.objects.push({ id: uid(), t: 'building', preset: 'osm', name: name, p: c, rot: Math.round((ang * 180 / Math.PI + 360) % 360), w: +w.toFixed(1), d: +d.toFixed(1), h, roof: w * d > 400 ? 'plaski' : 'dwuspadowy', wall: 'bialy', roofc: 'grafit' }); nb++;
    }
  }
  rebuildAll(); commit();
  return `Z OpenStreetMap: ${nl} wyciągów, ${np} tras, ${nb} budynków.`;
}

// ---------- wczytanie paczki ----------
async function openPack(j, fromFile) {
  const dem = j.dem instanceof Uint16Array ? j.dem : new Uint16Array(b64ToBuf(j.dem)), tr = j.trees instanceof Uint16Array ? j.trees : (j.trees ? new Uint16Array(b64ToBuf(j.trees)) : new Uint16Array(0));
  P = { id: j.id || slug(j.name), name: j.name, x0: j.x0, y0: j.y0, step: j.step, nx: j.nx, ny: j.ny, zmin: j.zmin, zs: j.zs || 0.01, ts: j.ts || 0.1, th: j.th || 0.01, dem, trees: tr, runs: j.runs || [] };
  P.w = (P.nx - 1) * P.step; P.h = (P.ny - 1) * P.step; let mx = 0; for (let k = 0; k < dem.length; k++) if (dem[k] > mx) mx = dem[k]; P.zmax = mx * P.zs;
  $('mname').value = P.name;
  S.sel = null; S.draft = null; hist = []; fut = [];
  const loc = loadLocal();
  const fileObjs = Array.isArray(j.objects) ? j.objects : [], fileT = j.saved ? Date.parse(j.saved) : 0;
  if (loc && (loc.updatedAt || 0) > fileT) { S.objects = loc.objects; updatedAt = loc.updatedAt; } else { S.objects = fileObjs; updatedAt = fromFile ? Date.now() : 0; }
  lastSnap = JSON.stringify(S.objects);
  buildTerrain(); rebuildAll(); undoBtns();
  $('sinfo').textContent = `${P.name} · PUWG 1992 · siatka ${P.step} m · ${P.zmin}–${(P.zmin + P.zmax).toFixed(0)} m n.p.m.`;
  if (fromFile && S.objects.length) scheduleSave();
  loadCloud();
}
async function boot() {
  try {
    const list = await fetch('gory.json').then((r) => r.json()), g = list[0];
    const [grid, dem, trees] = await Promise.all([fetch(g.grid).then((r) => r.json()), fetch(g.dem).then((r) => r.text()), fetch(g.trees).then((r) => r.text())]);
    await openPack({ id: g.id, name: g.name, x0: g.x0, y0: g.y0, step: grid.step, nx: grid.nx, ny: grid.ny, zmin: grid.zmin, zs: g.zs, ts: g.ts, th: g.th, dem, trees, runs: grid.runs || [] }, false);
    $('load').remove();
  } catch (e) { $('load').textContent = 'Nie udało się wczytać terenu: ' + e.message; }
}

// ---------- pętla ----------
function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); cam.aspect = w / Math.max(1, h); cam.updateProjectionMatrix(); }
const ro = new ResizeObserver(resize); ro.observe(view); resize();
const t0 = performance.now();
function frame(now) {
  ctl.update();
  const t = (now - t0) / 1000;
  if (S.lay.obiekty) for (const r of REG.values()) if (r.anim) stepLift(r.anim, t);
  const d = cam.position.distanceTo(ctl.target); handleRoot.children.forEach((m) => m.scale.setScalar(clamp(m.position.distanceTo(cam.position) * 0.011, 0.6, 12))); draftRoot.children.forEach((m) => { if (m.isMesh) m.scale.setScalar(clamp(m.position.distanceTo(cam.position) * 0.011, 0.6, 12)); });
  if (selBox) selBox.update();
  renderer.render(scene, cam); placeLabels(); void d;
  requestAnimationFrame(frame);
}
setTool('select'); undoBtns(); boot(); requestAnimationFrame(frame);
window.__snow = { S, get P() { return P; }, GEO, hAt, place, setTool, finishDraft, importOSM, buildPack, packJSON, openPack, select, undo, redo, cam, ctl, setNight };
}
