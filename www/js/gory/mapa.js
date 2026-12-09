// Snow · ekran Mapa: góry w apce, import z geoportalu, wyciągi i trasy z OpenStreetMap,
// synchronizacja z prywatnym repo na GitHubie (edytor na komputerze) i podgląd 3D.
import * as store from '../store.js';
import './core.js';

const G = window.SnowGory;
export const EDITOR_URL = 'https://loop-hash.github.io/Snow/edytor/';

function stats(t) { return { w: t.w, h: t.h, step: t.step, trees: t.trees.length / 3, zmin: t.zmin, zmax: Math.round(t.zmin + t.zmax) }; }

// miniatura: cieniowana rzeźba + las, jak mapa z góry
function thumb(t, objects) {
  const W = 132, H = Math.round(clampN(W * t.h / t.w, 70, 190)), c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H), sx = t.w / (W - 1), sy = t.h / (H - 1);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = i * sx, y = t.h - j * sy, e = Math.max(t.step, sx), gx = (G.hAt(t, x + e, y) - G.hAt(t, x - e, y)) / (2 * e), gy = (G.hAt(t, x, y + e) - G.hAt(t, x, y - e)) / (2 * e);
    const sh = clampN((gx * 0.5 - gy * 0.5 + 0.707) / Math.hypot(gx, gy, 1), 0, 1), v = (0.55 + 0.45 * sh) * 235, k = (j * W + i) * 4;
    img.data[k] = v; img.data[k + 1] = v * 1.01; img.data[k + 2] = v * 1.05; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.fillStyle = 'rgba(38,70,58,.75)';
  for (let k = 0; k < t.trees.length; k += 3) { const x = t.trees[k] * t.ts / sx, y = H - t.trees[k + 1] * t.ts / sy; g.fillRect(x - 0.7, y - 0.7, 1.4, 1.4); }
  const P = (p) => [p[0] / sx, H - p[1] / sy];
  g.lineCap = 'round';
  for (const o of objects || []) if (o.t === 'road' && o.pts) { g.strokeStyle = o.kind === 'polna' ? 'rgba(120,86,40,.8)' : o.kind === 'glowna' ? '#d9a521' : 'rgba(70,72,78,.9)'; g.lineWidth = o.kind === 'glowna' ? 1.6 : 1; g.beginPath(); o.pts.forEach((p, i) => (i ? g.lineTo(...P(p)) : g.moveTo(...P(p)))); g.stroke(); }
  for (const o of objects || []) {
    if (o.t === 'lift') { g.strokeStyle = '#121316'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(...P(o.a)); g.lineTo(...P(o.b)); g.stroke(); }
    if (o.t === 'piste' && o.pts) { g.strokeStyle = { zielona: '#2fa66a', niebieska: '#3b82f6', czerwona: '#e5484d', czarna: '#1c1d21' }[o.diff] || '#3b82f6'; g.lineWidth = 2; g.beginPath(); o.pts.forEach((p, i) => (i ? g.lineTo(...P(p)) : g.moveTo(...P(p)))); g.stroke(); }
  }
  return c.toDataURL('image/png');
}
function clampN(v, a, b) { return Math.max(a, Math.min(b, v)); }
function record(t, objects, extra) {
  return Object.assign({ id: t.id, name: t.name, teren: G.terenToJSON(t), objects: objects || [], updatedAt: Date.now(), shaT: null, shaO: null, dirty: true,
    stats: stats(t), thumb: thumb(t, objects) }, extra || {});
}

export function createMapa({ toast, rerender, esc, log }) {
  const M = { list: null, imp: null, sync: { busy: false, msg: '', at: 0 }, del: null };
  const cfg = () => store.getSetting('gh', null);
  const gh = () => { const c = cfg(); return c && c.token ? new G.GitHub(c) : null; };
  const deleted = () => store.getSetting('goryUsuniete', []);
  async function load() { M.list = (await store.allMountains()).sort((a, b) => a.name.localeCompare(b.name, 'pl')); }

  // ---------- widok ----------
  function view(chip) {
    let h = `<header class="top"><div><span class="sub">Snow</span><h1>Mapa</h1></div>${chip}</header>`;
    if (M.imp) return h + importView();
    const list = M.list || [], c = cfg();
    h += `<section class="card"><div class="row-between"><span class="h">Twoje góry</span>${c ? `<button class="btn small" data-act="m-sync" ${M.sync.busy ? 'disabled' : ''}>${M.sync.busy ? 'Synchronizuję…' : 'Synchronizuj'}</button>` : ''}</div>`;
    h += c ? `<p class="dim">${esc(M.sync.msg || 'Góry są w prywatnym repo ' + c.owner + '/' + c.repo + '. Na komputerze edytujesz je w edytorze gór.')}</p>`
      : '<p class="dim">Połącz GitHuba w Ustawieniach, a góry pojawią się też w edytorze na komputerze.</p>';
    if (!M.list) h += '<p class="dim">Wczytuję…</p>';
    else if (!list.length) h += '<div class="empty"><b>Nie masz jeszcze gór.</b><p>Pobierz z geoportalu plik NMT (rzeźba terenu) dla swojego stoku i zaimportuj go tutaj. Las zrobi się z pliku NMPT.</p></div>';
    else h += list.map((r) => {
      const s = r.stats || {}, nl = r.objects.filter((o) => o.t === 'lift').length, np = r.objects.filter((o) => o.t === 'piste').length;
      const badge = !c ? '' : r.dirty || !r.shaT ? '<span class="pill">czeka na wysłanie</span>' : '<span class="pill ok">na GitHubie</span>';
      const conf = M.del === r.id;
      return `<div class="mtn">${r.thumb ? `<img src="${r.thumb}" alt="">` : '<i></i>'}<div class="mtn-t"><b>${esc(r.name)}</b>
        <small>${s.zmax ? `${s.zmax - s.zmin} m przewyższenia · ${(s.w / 1000).toFixed(1)}×${(s.h / 1000).toFixed(1)} km` : ''}</small>
        <small>${G.ile(nl, G.W.lift)} · ${G.ile(np, G.W.piste)} · ${G.ile(Math.round(s.trees || 0), G.W.tree)}</small>${badge}
        ${conf && c ? '<small>Zniknie też z GitHuba i z edytora.</small>' : ''}<div class="btns">${conf ? `<button class="btn ghost" data-act="m-del-no">Nie</button><button class="btn red" data-act="m-del-yes" data-id="${esc(r.id)}">Usuń na pewno</button>`
          : `<button class="btn lime" data-act="m-3d" data-id="${esc(r.id)}">Zobacz 3D</button><button class="btn" data-act="m-osm" data-id="${esc(r.id)}" ${M.osmBusy ? 'disabled' : ''}>${M.osmBusy === r.id ? 'Pobieram…' : 'Dodaj z OSM'}</button>${s.trees ? '' : `<button class="btn" data-act="m-forest" data-id="${esc(r.id)}" ${M.forest ? 'disabled' : ''}>${M.forest && M.forest.id === r.id ? esc(M.forest.msg) : 'Dodaj las'}</button>`}<button class="btn ghost" data-act="m-del" data-id="${esc(r.id)}">Usuń</button>`}</div></div></div>`;
    }).join('');
    h += '</section><button class="btn lime wide" data-act="m-import">Importuj górę</button>';
    h += `<section class="card"><span class="h">Skąd teren</span><p class="dim">Rzeźba terenu (NMT) i las (NMPT) pobierają się same z Geoportalu GUGiK: wpisz nazwę stoku albo miejscowości i zaznacz obszar. Pliki .asc możesz też wczytać ręcznie.</p>
      <p class="dim">Edytor na komputerze: <a href="${EDITOR_URL}" target="_blank" rel="noopener">${EDITOR_URL.replace('https://', '')}</a></p></section>`;
    return h;
  }
  function importView() {
    const I = M.imp;
    if (I.step === 'busy') return `<section class="card center"><span class="h">Nowa góra</span><div class="spin"></div><p class="dim2">${esc(I.msg)}</p></section>`;
    if (I.step === 'crop') return `<section class="card"><div class="row-between"><span class="h">Wybierz obszar</span><button class="btn ghost small" data-act="m-imp-cancel">Anuluj</button></div>
      <p class="dim">Przeciągnij palcem prostokąt wokół stoku. Ramkę przesuwasz, ciągnąc ją od środka. Im mniejszy obszar, tym dokładniejsza siatka.</p>
      <canvas id="mCrop" class="crop" width="${I.ov.cw}" height="${I.ov.ch}"></canvas>
      <p class="mapkey"><span><i style="background:#f6c445"></i>główna</span><span><i style="background:#fff"></i>droga</span><span><i class="d" style="border-color:#a0763a"></i>polna</span><span><i style="background:#d81e3c"></i>wyciąg</span><span><i class="d" style="border-color:#3b82f6"></i>trasa</span></p>
      <p class="dim" id="mOsmInfo">${esc(osmInfo(I))}</p><p class="dim" id="mCropInfo"></p>
      <div class="btns"><button class="btn lime" data-act="m-imp-build">Zbuduj górę</button><button class="btn" data-act="m-imp-fit" id="mFit" ${I.fit ? '' : 'hidden'}>Dopasuj do stoku</button><button class="btn" data-act="m-imp-osm" id="mOsmRetry" ${I.osmState === 'err' ? '' : 'hidden'}>Pobierz mapę jeszcze raz</button>${I.src === 'gp' ? '<button class="btn ghost" data-act="m-imp-wider">Pokaż szerzej</button>' : ''}</div></section>`;
    const fl = (a) => (a.length ? a.map((f) => esc(f.name)).join(', ') : 'nie wybrano'), gp = I.src === 'gp';
    const seg = `<div class="seg2"><button class="${gp ? 'on' : ''}" data-act="m-src" data-src="gp">Z Geoportalu</button><button class="${gp ? '' : 'on'}" data-act="m-src" data-src="files">Z plików .asc</button></div>`;
    const common = `<label class="fld"><span>Nazwa</span><input type="text" id="mName" value="${esc(I.name)}" placeholder="np. Szczyrk SMR"></label>
      ${gp ? `<label class="sw"><span><b>Las z NMPT</b><small>Drzewa z modelu pokrycia terenu. Więcej danych do pobrania.</small></span><input type="checkbox" id="mForest" ${I.forest ? 'checked' : ''}></label>` : ''}
      <label class="sw"><span><b>Obiekty z OpenStreetMap</b><small>Wyciągi, trasy, drogi, budynki i nazwy miejsc dla wybranego obszaru.</small></span><input type="checkbox" id="mOsm" ${I.osm ? 'checked' : ''}></label>`;
    const head = `<section class="card"><div class="row-between"><span class="h">Nowa góra</span><button class="btn ghost small" data-act="m-imp-cancel">Anuluj</button></div>${seg}`;
    if (gp) {
      const row = (act, i, b, sm, cls = '') => `<button class="prow ${cls}" data-act="${act}" data-i="${i}"><b>${esc(b)}</b><small>${esc(sm)}</small></button>`;
      let list = '';
      if (I.near) {   // ośrodki koło wybranego miejsca
        const N = I.near, rs = Array.isArray(N.list) ? N.list : [];
        list = `<p class="dim"><b>${esc(N.place.name)}</b>: ${N.list === 'loading' ? 'szukam ośrodków w okolicy…' : rs.length ? 'który ośrodek?' : N.err ? 'nie sprawdziłem ośrodków (' + esc(N.err) + ').' : 'w OpenStreetMap nie ma tu wyciągów.'}</p>
          <div class="plist">${rs.map((r, i) => row('m-resort', i, r.name, `${r.n ? G.ile(r.n, G.W.lift) + ' · ' : ''}${r.km < 1 ? 'tuż obok' : r.km.toFixed(1).replace('.', ',') + ' km stąd'}`)).join('')}
          ${rs.length > 1 ? row('m-resort', 'all', 'Wszystkie razem', 'Jedna duża góra ze wszystkimi ośrodkami. Mniej dokładna siatka, więcej danych.', 'alt') : ''}
          ${N.list === 'loading' ? '' : row('m-resort', 'place', 'Okolica: ' + N.place.name, 'Sam zaznaczysz obszar na podglądzie.', 'alt')}</div>
          <button class="btn ghost small" data-act="m-near-back">← Inne wyniki</button>`;
      } else if (I.places != null) {
        list = I.places.length ? `<div class="plist">${I.places.map((p, i) => row('m-pick', i, p.name, p.label)).join('')}</div>`
          : '<p class="dim">Nic nie znalazłem. Spróbuj samą miejscowość albo nazwę stacji narciarskiej.</p>';
      }
      return `${head}
      <p class="dim">Wpisz nazwę stoku, stacji albo miejscowości. Teren pobierze się sam z Geoportalu.</p>
      <form id="mFind" class="findrow"><input type="search" id="mQ" value="${esc(I.q)}" placeholder="np. Spytkowice wyciąg" enterkeyhint="search" autocomplete="off"><button class="btn lime" type="submit" ${I.searching ? 'disabled' : ''}>${I.searching ? 'Szukam…' : 'Szukaj'}</button></form>
      ${list}${common}</section>`;
    }
    return `${head}
      <p class="dim">Pliki .asc z geoportalu. Możesz wybrać kilka arkuszy naraz.</p>
      <label class="fpick"><span><b>NMT · rzeźba terenu</b><small>${fl(I.nmt)}</small></span><span class="btn">Wybierz</span><input type="file" id="mNmt" multiple></label>
      <label class="fpick"><span><b>NMPT · las (opcjonalnie)</b><small>${fl(I.nmpt)}</small></span><span class="btn">Wybierz</span><input type="file" id="mNmpt" multiple></label>
      ${common}
      <div class="btns"><button class="btn lime" data-act="m-imp-next" ${I.nmt.length ? '' : 'disabled'}>Dalej: wybierz obszar</button></div></section>`;
  }
  function afterRender() {
    const I = M.imp; if (!I) return;
    const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('change', fn); };
    bind('mNmt', (e) => { I.nmt = [...e.target.files]; if (!I.name && I.nmt[0]) I.name = ''; rerender(); });
    bind('mNmpt', (e) => { I.nmpt = [...e.target.files]; rerender(); });
    bind('mOsm', (e) => { I.osm = e.target.checked; });
    bind('mForest', (e) => { I.forest = e.target.checked; });
    const q = document.getElementById('mQ'); if (q) q.addEventListener('input', (e) => { I.q = e.target.value; });
    const fm = document.getElementById('mFind'); if (fm) fm.addEventListener('submit', (e) => { e.preventDefault(); find(); });
    const nm = document.getElementById('mName'); if (nm) nm.addEventListener('input', (e) => { I.name = e.target.value; I.autoName = false; });
    if (I.step === 'crop') drawCrop();
  }
  function pickArea(I, p, name) {
    if (!I.name.trim() || I.autoName) { I.name = name || p.name; I.autoName = true; }
    try { I.area = G.placeArea(p); } catch (e) { toast(e.message); return; }
    preview(I);
  }
  async function find() {
    const I = M.imp; if (!I || !I.q.trim() || I.searching) return;
    I.searching = true; I.near = null; rerender();
    try { I.places = await G.findPlace(I.q.trim(), { ua: true }); } catch (e) { I.places = null; toast(e.message); }
    I.searching = false; if (M.imp === I) rerender();
  }
  // podgląd z Geoportalu dla I.area, potem ten sam wybór obszaru co przy plikach
  async function preview(I) {
    try {
      await busy('Pobieram podgląd terenu z Geoportalu…');
      const grids = await G.gpPreview(I.area, (k, n) => { if (n > 1 && M.imp === I) { I.msg = `Pobieram podgląd terenu z Geoportalu ${k}/${n}…`; rerender(); } });
      if (M.imp !== I) return;
      I.grids = { nmt: grids, nmpt: [] }; I.ov = G.overview(grids, 640);
      I.R = { x: I.ov.cw * 0.2, y: I.ov.ch * 0.2, w: I.ov.cw * 0.6, h: I.ov.ch * 0.6 }; I.touched = false; I.step = 'crop'; loadOverlay(I); rerender();
    } catch (e) { if (M.imp !== I) return; I.step = I.ov ? 'crop' : 'files'; rerender(); toast('Geoportal: ' + e.message); if (log) log('Geoportal: ' + e.message); }
  }
  function osmInfo(I) {
    return I.osmState === 'ok' ? (I.fit ? 'Mapa z OpenStreetMap. Ramka objęła wyciągi i trasy, popraw ją w razie potrzeby.' : 'Mapa z OpenStreetMap (w tym miejscu nie ma wyciągów w OSM).')
      : I.osmState === 'err' ? `Nie pobrałem mapy z OpenStreetMap: ${I.osmErr}. Widać samą rzeźbę terenu.`
      : `Pobieram drogi i wyciągi z OpenStreetMap…${I.osmTry > 1 ? ` (próba ${I.osmTry})` : ''}`;
  }
  function showOsmState(I) {
    const el = document.getElementById('mOsmInfo'), b = document.getElementById('mFit'), r = document.getElementById('mOsmRetry');
    if (el) el.textContent = osmInfo(I); if (b) b.hidden = !I.fit; if (r) r.hidden = I.osmState !== 'err';
  }
  function drawCrop() {
    const I = M.imp, cv = document.getElementById('mCrop'); if (!cv) return;
    const f = I.ov.f;
    I.ui = G.cropUI(cv, I.ov, I, (R) => {
      const wm = R.w * f, hm = R.h * f, info = document.getElementById('mCropInfo');
      if (info) info.textContent = I.src === 'gp' ? `${(wm / 1000).toFixed(2)} × ${(hm / 1000).toFixed(2)} km · siatka ${G.gridStep(wm, hm)} m · ${I.forest ? 'z lasem' : 'bez lasu'} · pobiorę ok. ${G.gpPlan(wm, hm, I.forest).mb} MB`
        : `${(wm / 1000).toFixed(2)} × ${(hm / 1000).toFixed(2)} km · siatka ${G.gridStep(wm, hm)} m · ${I.grids.nmpt.length ? 'las z NMPT' : 'bez lasu'}`;
    });
  }
  // mapa OSM dla całego podglądu: punkty odniesienia przy wyborze obszaru, potem obiekty
  function loadOverlay(I) {
    I.osmState = 'loading'; I.osmTry = 1; I.data = null; I.fit = null; showOsmState(I);
    const A = G.ovArea(I.ov), light = A.w * A.h > 6e6;
    G.fetchOSM(A, (n) => { if (M.imp !== I) return; I.osmTry = n; showOsmState(I); }, light).then((d) => {
      if (M.imp !== I) return;
      I.data = d; I.osmState = 'ok'; I.fit = G.fitSlope(d, I.ov);
      if (I.fit && !I.touched) I.R = Object.assign({}, I.fit);
      showOsmState(I); if (I.ui && I.step === 'crop') I.ui.draw();
    }).catch((e) => {
      if (M.imp !== I) return; I.osmState = 'err'; I.osmErr = (e && e.message) || 'nieznany błąd';
      if (log) log('OSM (podgląd): ' + I.osmErr); showOsmState(I);
    });
  }
  const busy = (msg) => { M.imp.step = 'busy'; M.imp.msg = msg; rerender(); return new Promise((r) => setTimeout(r, 40)); };

  // ---------- akcje ----------
  async function act(a, el) {
    if (a === 'm-import') { M.imp = { step: 'files', src: 'gp', q: '', places: null, nmt: [], nmpt: [], name: '', osm: true, forest: true }; rerender(); return true; }
    if (a === 'm-src') { M.imp.src = el.dataset.src; rerender(); return true; }
    if (a === 'm-pick') {
      const I = M.imp, p = I.places && I.places[+el.dataset.i]; if (!p) return true;
      if (p.type === 'winter_sports') { pickArea(I, p); return true; }   // to już jest ośrodek
      const N = I.near = { place: p, list: 'loading' }; rerender();
      try { N.list = await G.findResorts(p.lat, p.lon); } catch (e) { N.list = []; N.err = e.message; }
      if (M.imp === I && I.near === N) rerender();
      return true;
    }
    if (a === 'm-resort') {
      const I = M.imp, N = I.near; if (!N || !Array.isArray(N.list)) return true; const k = el.dataset.i;
      const p = k === 'place' ? N.place : k === 'all' ? G.unionPlace(N.list, N.place.name + ': wszystkie ośrodki') : Object.assign({ type: 'winter_sports' }, N.list[+k]);
      pickArea(I, p, k === 'all' ? N.place.name : p.name); return true;
    }
    if (a === 'm-near-back') { M.imp.near = null; rerender(); return true; }
    if (a === 'm-imp-wider') { const I = M.imp, c = G.cropArea(I.ov, I.R); I.area = G.widerArea(I.area, c.x0 + c.w / 2, c.y0 + c.h / 2); preview(I); return true; }
    if (a === 'm-imp-cancel') { M.imp = null; rerender(); return true; }
    if (a === 'm-imp-next') {
      const I = M.imp; if (!I.nmt.length) return true;
      try {
        const files = [...I.nmt.map((f) => ['nmt', f]), ...I.nmpt.map((f) => ['nmpt', f])], grids = { nmt: [], nmpt: [] };
        for (let k = 0; k < files.length; k++) { await busy(`Czytam plik ${k + 1} z ${files.length}: ${files[k][1].name}`); grids[files[k][0]].push(G.parseAsc(await files[k][1].text(), files[k][1].name)); }
        await busy('Rysuję podgląd…');
        I.grids = grids; I.ov = G.overview(grids.nmt, 640); I.R = { x: I.ov.cw * 0.15, y: I.ov.ch * 0.15, w: I.ov.cw * 0.7, h: I.ov.ch * 0.7 }; I.touched = false; I.step = 'crop'; loadOverlay(I); rerender();
      } catch (e) { M.imp.step = 'files'; rerender(); toast(e.message); }
      return true;
    }
    if (a === 'm-imp-build') {
      const I = M.imp, { ov, R } = I, f = ov.f;
      try {
        let t;
        if (I.src === 'gp') t = await G.gpBuild(G.cropArea(ov, R), I.name.trim() || 'Nowa góra', I.forest, (m) => { if (/^Las się nie/.test(m)) { toast(m); if (log) log(m); } else busy(m); });
        else { await busy('Liczę teren i las…'); t = G.buildTerrain(I.grids.nmt, I.grids.nmpt, I.name.trim() || 'Nowa góra', ov.minX + R.x * f, ov.maxY - (R.y + R.h) * f, R.w * f, R.h * f); }
        const taken = new Set((await store.allMountains()).map((r) => r.id)); let id = t.id, k = 2; while (taken.has(id)) id = t.id + '-' + k++; t.id = id;
        let objs = [], msg = '';
        if (I.osm) { await busy('Dodaję obiekty z OpenStreetMap…'); try { const r = G.osmToObjects(I.data && !I.data.light ? I.data : await G.fetchOSM(t), t, []); objs = r.objects; msg = ' ' + r.text; } catch (e) { msg = ' OpenStreetMap nie odpowiedział, później użyj Dodaj z OSM.'; if (log) log('OSM (budowa): ' + e.message); } }
        await busy('Zapisuję…');
        await store.putMountain(record(t, objs));
        store.setSetting('goryUsuniete', deleted().filter((x) => x !== t.id));
        M.imp = null; await load(); rerender();
        toast(`Gotowe: ${t.name}.${msg}`);
        if (log) log(`Góra ${t.name}: siatka ${t.step} m, ${t.trees.length / 3} drzew.${msg}${I.src === 'gp' ? ' Ułożenie: ' + G.gpOrient.slice(-3).join('; ') : ''}`);
        if (gh()) sync(true);
      } catch (e) { M.imp.step = 'crop'; rerender(); toast('Nie udało się: ' + e.message); }
      return true;
    }
    if (a === 'm-imp-fit') { const I = M.imp; if (I && I.fit) { I.R = Object.assign({}, I.fit); if (I.ui) I.ui.draw(); } return true; }
    if (a === 'm-osm') { addOSM(el.dataset.id); return true; }
    if (a === 'm-forest') { addForest(el.dataset.id); return true; }
    if (a === 'm-imp-osm') { if (M.imp && M.imp.ov) loadOverlay(M.imp); return true; }
    if (a === 'm-sync') { sync(false); return true; }
    if (a === 'm-del') { M.del = el.dataset.id; rerender(); return true; }
    if (a === 'm-del-no') { M.del = null; rerender(); return true; }
    if (a === 'm-del-yes') {
      const id = el.dataset.id; M.del = null;
      await store.deleteMountain(id); store.setSetting('goryUsuniete', [...new Set([...deleted(), id])]);
      await load(); rerender(); toast('Usunięto');
      const g = gh(); if (g) { try { await g.deleteMountain(id, 'Apka'); store.setSetting('goryUsuniete', deleted().filter((x) => x !== id)); } catch (e) { /* usunie się przy synchronizacji */ } }
      return true;
    }
    if (a === 'm-3d') { open3d(el.dataset.id); return true; }
    if (a === 'm-3d-close') { const o = document.getElementById('m3d'); if (o) o.remove(); return true; }
    return false;
  }
  async function addForest(id) {   // las z NMPT dla góry, która go nie ma
    if (M.forest) return; M.forest = { id, msg: 'Pobieram las…' }; rerender();
    try {
      const r = await store.getMountain(id), t = await G.gpForest(G.terenFrom(r.teren), (m) => { M.forest.msg = m; rerender(); });
      r.teren = G.terenToJSON(t); r.stats = stats(t); r.thumb = thumb(t, r.objects); r.terenDirty = true; await store.putMountain(r);
      M.forest = null; await load(); rerender();
      toast(t.trees.length ? `Dodano las: ${G.ile(t.trees.length / 3, G.W.tree)}.` : 'NMPT pobrane, ale nie znalazłem drzew w tym obszarze.');
      if (log) log(`Las ${r.name}: ${t.trees.length / 3} drzew. Ułożenie: ${G.gpOrient.slice(-3).join('; ')}`);
      if (gh()) sync(true);
    } catch (e) { M.forest = null; rerender(); toast('Las: ' + e.message); if (log) log('Las (NMPT): ' + e.message); }
  }
  async function addOSM(id) {   // dociągnij z OSM to, czego jeszcze nie ma (np. drogi do starej góry)
    if (M.osmBusy) return; M.osmBusy = id; rerender();
    try {
      const r = await store.getMountain(id), t = G.terenFrom(r.teren), res = G.osmToObjects(await G.fetchOSM(t), t, r.objects), fresh = G.freshOSM(r.objects, res.objects);
      if (fresh.length) {
        r.objects = r.objects.concat(fresh); r.updatedAt = Date.now(); r.dirty = true; r.thumb = thumb(t, r.objects); await store.putMountain(r);
        const n = {}; for (const o of fresh) n[o.t] = (n[o.t] || 0) + 1;
        toast('Dodano: ' + [['lift', G.W.lift], ['piste', G.W.piste], ['building', G.W.building], ['road', G.W.road]].filter(([k]) => n[k]).map(([k, w]) => G.ile(n[k], w)).concat(n.label ? [n.label + ' nazw miejsc'] : []).join(', ') + '.');
      } else toast('Z OpenStreetMap nie ma nic nowego dla tej góry.');
      M.osmBusy = null; await load(); rerender(); if (fresh.length && gh()) sync(true);
    } catch (e) { M.osmBusy = null; rerender(); toast('OpenStreetMap: ' + e.message); }
  }
  function open3d(id, run) {
    const old = document.getElementById('m3d'); if (old) old.remove();
    document.body.insertAdjacentHTML('beforeend', `<div id="m3d" class="m3d"><iframe title="Góra w 3D" src="edytor/index.html?view=${encodeURIComponent(id)}&embed=1${run ? '&run=' + encodeURIComponent(run) : ''}"></iframe><button class="m3d-x" data-act="m-3d-close" aria-label="Zamknij podgląd 3D"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M15 18l-6-6 6-6"/></svg></button></div>`);
  }

  // ---------- synchronizacja z GitHubem ----------
  async function sync(quiet) {
    const g = gh(); if (!g) { if (!quiet) toast('Najpierw połącz GitHuba w Ustawieniach'); return; }
    if (M.sync.busy) return; M.sync.busy = true; M.sync.msg = 'Synchronizuję z GitHubem…'; rerender();
    let up = 0, down = 0;
    try {
      const zostaly = [];
      for (const id of deleted()) { try { await g.deleteMountain(id, 'Apka'); } catch (e) { if (e.code !== 404) zostaly.push(id); } }
      store.setSetting('goryUsuniete', zostaly);
      const remote = await g.listMountains(), byId = new Map((await store.allMountains()).map((r) => [r.id, r]));
      for (const rm of remote) {
        let r = byId.get(rm.id); byId.delete(rm.id);
        if (!r) {
          const t = await g.getTerrain(rm.id), doc = rm.shaO ? await g.getObjects(rm.id) : null;
          r = record(t, doc ? doc.objects : [], { shaT: rm.shaT, shaO: rm.shaO, updatedAt: doc ? doc.updatedAt : 0, dirty: false, name: (doc && doc.name) || t.name });
          await store.putMountain(r); down++; continue;
        }
        let changed = false;
        if (r.terenDirty) { r.shaT = await g.putTerrain(G.terenFrom(r.teren), rm.shaT, 'Apka'); r.terenDirty = false; changed = true; up++; }
        else if (rm.shaT !== r.shaT) { const t = await g.getTerrain(rm.id); r.teren = G.terenToJSON(t); r.stats = stats(t); r.shaT = rm.shaT; changed = true; down++; }
        if (rm.shaO && rm.shaO !== r.shaO) {
          const doc = await g.getObjects(rm.id);
          if (!r.dirty || (doc.updatedAt || 0) >= (r.updatedAt || 0)) { r.objects = doc.objects; r.updatedAt = doc.updatedAt; r.name = doc.name || r.name; r.dirty = false; down++; }
          r.shaO = rm.shaO; changed = true;
        }
        if (r.dirty) { r.shaO = await g.putObjects(r.id, G.objectsDoc({ id: r.id, name: r.name }, r.objects, r.updatedAt, 'apka'), r.shaO, 'Apka'); r.dirty = false; changed = true; up++; }
        if (changed) { r.thumb = thumb(G.terenFrom(r.teren), r.objects); await store.putMountain(r); }
      }
      for (const r of byId.values()) {   // są tylko w apce
        const t = G.terenFrom(r.teren);
        r.shaT = await g.putTerrain(t, null, 'Apka');
        r.shaO = await g.putObjects(r.id, G.objectsDoc(t, r.objects, r.updatedAt, 'apka'), null, 'Apka');
        r.dirty = false; await store.putMountain(r); up++;
      }
      const hh = new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
      M.sync.msg = `Zsynchronizowano o ${hh}${up || down ? ` · wysłane: ${up}, pobrane: ${down}` : ', bez zmian'}.`;
    } catch (e) { M.sync.msg = 'Nie zsynchronizowano: ' + e.message; if (!quiet) toast(M.sync.msg); }
    M.sync.busy = false; M.sync.at = Date.now(); await load(); rerender();
  }
  async function enter() {   // wejście na ekran Mapa
    if (!M.list) { await load(); rerender(); }
    if (gh() && !M.imp && Date.now() - M.sync.at > 60000) sync(true);
  }
  // góra, na której leżą te punkty (większość z nich w obrębie terenu)
  async function mountainAt(pts) {
    const P = (pts || []).filter((p) => p && p.lat != null && p.lon != null);
    if (!P.length) return null;
    const step = Math.max(1, Math.floor(P.length / 40)), xy = [];
    for (let i = 0; i < P.length; i += step) xy.push(G.GEO.fwd(P[i].lon, P[i].lat));
    let best = null, bestN = 0;
    for (const r of await store.allMountains()) {
      const j = r.teren; if (!j) continue;
      const w = (j.nx - 1) * j.step, h = (j.ny - 1) * j.step;
      const n = xy.filter(([x, y]) => x >= j.x0 && y >= j.y0 && x <= j.x0 + w && y <= j.y0 + h).length;
      if (n > bestN) { bestN = n; best = { id: r.id, name: r.name || j.name }; }
    }
    return bestN >= xy.length * 0.5 ? best : null;
  }
  return { view, afterRender, act, sync, load, enter, mountainAt, open3d };
}
