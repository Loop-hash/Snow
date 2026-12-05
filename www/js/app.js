// Snow — apka do trackera na deskę. Ekrany: Dzień, Zjazd, Mapa, Ustawienia.
import {
  resolveTs, dayKey, daySummary, fmtNum, fmtDur, fmtClock, fmtDate, plural, runTip, coachRunText, coachJumpText,
} from './logic.js';
import * as store from './store.js';
import { SnowLink, hasBle } from './ble.js';
import { GpsLogger } from './gps.js';
import { Coach } from './coach.js';
import * as ch from './charts.js';
import { isNative, hasUpdater, currentBuild, checkUpdate, applyUpdate, markStarted, openInstallSettings, RELEASE_PAGE } from './updater.js';
import { createMapa, EDITOR_URL } from './gory/mapa.js';
import * as fw from './fw.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  view: 'day',            // day | run | map | settings
  day: dayKey(Date.now()),
  runKey: null,           // wybrany zjazd
  chart: 'e',             // e = kąt, g = przeciążenia
  link: 'off',
  hello: null,
  status: null,
  live: null,
  liveAt: 0,
  sum: null,
  days: [],
  log: [],
};

const settings = {
  coach: store.getSetting('coach', true),
  gps: store.getSetting('gps', true),
  rawMin: store.getSetting('rawMin', 25),
};
let lastSeq = store.getSetting('lastSeq', 0);
// sen Snowa: null = nie śpi, 'asleep' = śpi (sam albo z apki), 'waking' = apka próbuje go obudzić
S.sleep = store.getSetting('snowSleep', null);
S.sleepEvery = store.getSetting('snowSleepEvery', 20);
let wakeT = null;
function setSleep(v) {
  S.sleep = v; store.setSetting('snowSleep', v);
  link.fast = v === 'waking';
  if (v !== 'waking') clearTimeout(wakeT);
  if (S.view === 'settings' || S.view === 'day') render();
}
function wakeSnow() {
  if (!link.deviceId) return;
  setSleep('waking');
  link.start();
  toast(`Budzę Snow… do ${S.sleepEvery < 60 ? S.sleepEvery + ' s' : Math.round(S.sleepEvery / 60) + ' min'}`);
  clearTimeout(wakeT);
  wakeT = setTimeout(() => {
    if (S.sleep !== 'waking') return;
    setSleep('asleep');
    toast('Snow się nie odzywa. Jest w zasięgu? Jeśli tak, wciśnij RESET na urządzeniu.');
  }, (S.sleepEvery + 60) * 1000);
}
// firmware z apki (fw.js)
S.fwBundle = null;
S.fwBusy = null;          // { file, k, n, pct } w trakcie wgrywania
let fwWait = null;
function fwExpect(ok, ms = 15000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => { fwWait = null; rej(new Error('Snow nie odpowiada')); }, ms);
    fwWait = { ok, res: (d) => { clearTimeout(t); fwWait = null; res(d); }, rej: (e) => { clearTimeout(t); fwWait = null; rej(e); } };
  });
}
async function flashSnow() {
  if (S.fwBusy) return;
  S.fwBusy = { file: '', k: 0, n: 0, pct: 0 }; render();
  let last = 0;
  try {
    const m = await fw.flash({
      send: (c) => link.send(c), expect: fwExpect,
      onProgress: (p) => { S.fwBusy = p; const now = Date.now(); if (now - last > 250) { last = now; updFw(); } },
    });
    log(`Firmware ${m.version} wgrany, Snow się restartuje`);
    toast(`Wgrane. Snow się restartuje z firmware ${m.version}…`);
  } catch (e) {
    log('Firmware: ' + e.message); toast('Nie wgrano firmware: ' + e.message);
  }
  S.fwBusy = null; render();
}
function updFw() {
  const p = S.fwBusy, t = document.getElementById('fwText'), b = document.getElementById('fwBar');
  if (!p) return;
  if (t) t.textContent = p.n ? `Wysyłam ${p.file} (${p.k}/${p.n}) · ${p.pct}%` : 'Przygotowuję…';
  if (b) b.style.width = p.pct + '%';
}
// montaż i kalibracja w 2 krokach (firmware 0.6+): Snow może być przyklejony w dowolnej pozycji
S.cal = { busy: null, flat: null, nose: null };
function calCard(on) {
  const h = S.hello || {}, stance = h.stance || 'regular', two = 'nose' in h;
  const nose = S.cal.nose != null ? S.cal.nose : h.nose;
  const mark = (v) => (v === true ? ' ✓' : v === false ? ' ✗' : '');
  const busy = (k) => S.cal.busy === k;
  const dis = !on || S.cal.busy ? 'disabled' : '';
  if (!two) {
    return `<section class="card set"><span class="h">Kalibracja</span>
      <p class="dim">Połóż deskę płasko, dotknij i nie ruszaj jej przez 5 s. Rób to po przyklejeniu Snowa albo po zmianie miejsca.</p>
      <div class="btns"><button class="btn" data-act="cal" data-step="flat" ${dis}>Kalibruj (deska płasko)</button></div>
      ${on ? '<p class="dim">Nowszy firmware (0.6) pozwala przykleić Snow w dowolnej pozycji: wgraj go w karcie Firmware Snowa.</p>' : ''}</section>`;
  }
  return `<section class="card set"><span class="h">Montaż i kalibracja</span>
      <p class="dim">Snow może być w dowolnej pozycji: na blacie, na wiązaniu, bokiem, nawet do góry nogami. Po przyklejeniu albo przełożeniu zrób oba kroki.</p>
      <div class="kv"><span>Przednia noga</span><span class="seg2 mini"><button class="${stance === 'regular' ? 'on' : ''}" data-act="stance" data-v="regular" ${on ? '' : 'disabled'}>Lewa (regular)</button><button class="${stance === 'goofy' ? 'on' : ''}" data-act="stance" data-v="goofy" ${on ? '' : 'disabled'}>Prawa (goofy)</button></span></div>
      <ol class="steps">
        <li><b>Deska płasko</b>, nie ruszaj 5 s.${mark(S.cal.flat)}</li>
        <li><b>Podnieś przód deski</b> (tam, gdzie przednia noga) o 20–40° i trzymaj 5 s.${mark(nose)}</li></ol>
      <div class="btns"><button class="btn" data-act="cal" data-step="flat" ${dis}>${busy('flat') ? 'Krok 1… nie ruszaj' : 'Krok 1: płasko'}</button>
        <button class="btn ${S.cal.flat ? 'lime' : ''}" data-act="cal" data-step="nose" ${dis}>${busy('nose') ? 'Krok 2… trzymaj' : 'Krok 2: przód w górę'}</button></div>
      ${nose ? '<p class="dim">Snow wie, gdzie jest nos deski i która krawędź to palce.</p>' : '<p class="dim">Bez kroku 2 Snow zakłada, że jest przyklejony prosto (oś X w stronę nosa).</p>'}
      ${'arm' in h ? armRow(on, h.arm || 0) : ''}
    </section>`;
}
// gdzie jest Snow wzdłuż deski: poza środkiem w obrocie czuje siłę odśrodkową (firmware 0.7 ją odejmuje)
function armRow(on, cm) {
  const P = [[0, 'Środek'], [25, 'Przednie wiązanie'], [-25, 'Tylne wiązanie']], dis = on ? '' : 'disabled';
  const known = P.some(([v]) => v === Math.round(cm));
  return `<div class="armrow"><span class="h2">Gdzie jest Snow</span>
      <div class="seg2 tri">${P.map(([v, l]) => `<button class="${Math.round(cm) === v ? 'on' : ''}" data-act="arm" data-v="${v}" ${dis}>${l}</button>`).join('')}</div>
      <div class="findrow"><input type="number" id="armCm" inputmode="numeric" step="1" min="-80" max="80" value="${Math.round(cm)}" ${dis}><span class="dim">cm od środka (+ w stronę nosa, − w stronę tyłu)</span><button class="btn" data-act="arm-set" ${dis}>Zapisz</button></div>
      <p class="dim">${Math.abs(cm) < 3 ? 'Na środku deski skoki z obrotem liczą się bez poprawek.' : `${known ? '' : 'Własne miejsce. '}Snow odejmuje siłę odśrodkową z obrotu, więc skoki z obrotem liczą się mimo ${Math.round(Math.abs(cm))} cm od środka.`}</p></div>`;
}
function fwCard() {
  const B = S.fwBundle, h = S.hello, on = S.link === 'connected' && !S.sleep;
  if (!B) return '';
  const can = h && 'fw' in h, same = can && h.fw === B.hash;
  let body;
  if (S.fwBusy) body = `<div class="upd"><div id="fwText">Przygotowuję…</div><div class="bar"><i id="fwBar"></i></div><p class="dim">Nie zamykaj apki i trzymaj telefon przy Snowie.</p></div>`;
  else if (!on) body = '<p class="dim">Połącz Snow, żeby sprawdzić i wgrać firmware.</p>';
  else if (!can) body = `<p class="dim">Ten Snow ma firmware sprzed aktualizacji z apki (${esc(h ? h.v : '?')}). Wgraj go jeszcze raz kablem przez Thonny (pliki z repo, w tym boot.py i ota.py). Potem już tylko stąd.</p>`;
  else body = `<p class="dim">${same ? 'Snow ma firmware z tej apki.' : 'W apce jest inny firmware niż w Snowie.'} Wgrywanie trwa około pół minuty, potem Snow sam się restartuje. Gdyby nowy kod nie wstał, Snow wróci do poprzedniego.</p>
      <div class="btns"><button class="btn ${same ? 'ghost' : 'lime'}" data-act="fw-flash">${same ? 'Wgraj ponownie' : `Wgraj firmware ${esc(B.version)}`}</button></div>`;
  return `<section class="card set"><span class="h">Firmware Snowa</span>
      <div class="kv"><span>W apce</span><b>${esc(B.version)} · ${esc(B.hash)}</b></div>
      ${h ? `<div class="kv"><span>W Snowie</span><b>${esc(h.v)}${can ? ' · ' + esc(h.fw || 'wgrany kablem') : ''}</b></div>` : ''}
      ${body}</section>`;
}
async function sleepSnow() {
  if (!(await link.send('sleep'))) return toast('Snow nie jest połączony');
  setSleep('asleep');
  toast('Usypiam Snow. Obudzisz go tutaj albo przyciskiem RESET.');
}
let bootOffsets = store.getSetting('bootOffsets', {});

const link = new SnowLink({
  deviceId: store.getSetting('deviceId', null),
  onMessage: (d) => onMessage(d).catch((e) => log('Błąd: ' + e.message)),
  onState: (s) => {
    S.link = s;
    if (s !== 'connected') S.live = null;
    updateLive();
    if (S.view === 'settings') render();
  },
  onLog: (t) => log(t),
});
let gpsRefresh = 0;
const gps = new GpsLogger({
  onLog: (t) => log(t),
  // nowe punkty GPS: przelicz prędkości i dystans zjazdów (najwyżej co 30 s)
  onFlush: () => {
    if (S.view === 'settings' || S.view === 'map' || Date.now() - gpsRefresh < 30000) return;
    gpsRefresh = Date.now();
    loadDay().then(render).catch(() => {});
  },
});
const coach = new Coach(() => settings.coach);

// ---------- dziennik ----------
function log(t) {
  const line = `${fmtClock(Date.now())}:${String(new Date().getSeconds()).padStart(2, '0')} ${t}`;
  S.log.push(line);
  if (S.log.length > 120) S.log.shift();
  const el = $('#logBox');
  if (el) el.textContent = S.log.slice(-60).join('\n');
}

let toastT = null;
function toast(t) {
  const el = $('#toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------- wiadomości ze Snowa ----------
async function onMessage(d) {
  switch (d.t) {
    case 'hello': {
      S.hello = d;
      if (d.start) {
        const RC = { 1: 'włączenie zasilania', 2: 'przycisk RESET', 3: 'watchdog', 4: 'pobudka ze snu', 5: 'restart z konsoli (Thonny)' };
        const why = RC[d.start.rc] || 'powód ' + d.start.rc;
        log(`Snow wstał: ${why}${d.start.sleep ? ' (był uśpiony)' : ''}`);
        if (S.sleep === 'asleep') log('Snow obudził się bez prośby z apki: ' + why);
      }
      if (S.sleep) { if (S.sleep === 'waking') toast('Snow obudzony'); setSleep(null); }
      bootOffsets[d.boot] = Date.now() - d.ms;
      const keep = Object.keys(bootOffsets).map(Number).sort((a, b) => b - a).slice(0, 30);
      bootOffsets = Object.fromEntries(keep.map((k) => [k, bootOffsets[k]]));
      store.setSetting('bootOffsets', bootOffsets);
      if (typeof d.seq === 'number' && d.seq < lastSeq) {      // Snow wyczyszczony - numeracja od nowa
        lastSeq = 0;
        store.setSetting('lastSeq', 0);
      }
      log(`Snow ${d.v}, włączenie ${d.boot}, raportów ${d.seq}`);
      if (S.view === 'settings') render();
      await link.send('time ' + Date.now());
      await link.send('sync ' + lastSeq);
      break;
    }
    case 'live':
      S.live = d;
      S.liveAt = Date.now();
      updateLive();
      break;
    case 'state':
      log('Stan: ' + d.s);
      break;
    case 'run_start':
      log(`Zjazd się zaczął${d.manual ? ' (ręcznie)' : ''}`);
      break;
    case 'turn':
      break;
    case 'run':
    case 'jump':
    case 'crash':
      await onReport(d);
      break;
    case 'run_drop':
      log('Krótki fałszywy zjazd pominięty');
      break;
    case 'msg':
      log('Snow: ' + d.msg);
      toast(d.msg);
      break;
    case 'status':
      S.status = d;
      if (S.view === 'settings') render();
      break;
    case 'sync_end':
      log(`Raporty aktualne (ostatni nr ${d.seq})`);
      break;
    case 'cal':
      S.cal.busy = null; S.cal[d.step] = !!d.ok;
      if (d.step === 'flat' && d.nose === false) S.cal.nose = null;
      if (d.step === 'nose' && d.ok && S.hello) S.hello.nose = true;
      if (S.view === 'settings') render();
      break;
    case 'arm':
      if (S.hello) S.hello.arm = d.cm;
      if (S.view === 'settings') render();
      break;
    case 'stance':
      if (S.hello) S.hello.stance = d.stance;
      if (S.view === 'settings') render();
      break;
    case 'fw':
      if (fwWait) { if (d.err) fwWait.rej(new Error(d.err)); else if (d.ok === fwWait.ok) fwWait.res(d); }
      else if (d.err) log('Firmware: ' + d.err);
      break;
    case 'sleeping':
      if (d.since != null) {          // śpiący Snow na chwilę się obudził i pyta: wstawać?
        if (d.every) { S.sleepEvery = d.every; store.setSetting('snowSleepEvery', d.every); }
        if (S.sleep === 'waking') await link.send('wake');
        else { await link.send('zzz'); if (S.sleep !== 'asleep') setSleep('asleep'); }
      } else {                        // właśnie zasypia (z apki albo sam, po długim postoju)
        log(d.why === 'auto' ? 'Snow zasnął sam (długo leżał bez ruchu)' : 'Snow zasnął');
        S.sleepEvery = 20; store.setSetting('snowSleepEvery', 20);
        setSleep('asleep');
      }
      break;
    case 'error':
      log('BŁĄD w Snow: ' + d.msg);
      toast('Błąd w Snow: ' + d.msg);
      break;
    default:
      break;
  }
}

async function onReport(d) {
  const tsr = resolveTs(d, bootOffsets);
  const rep = await store.putReport({ ...d, tsr, rx: Date.now() });
  if (typeof d.i === 'number' && d.i > lastSeq) {
    lastSeq = d.i;
    store.setSetting('lastSeq', lastSeq);
  }
  const end = tsr + (d.dur || 0) * 1000;
  const fresh = Date.now() - end < 180000;
  log(d.t === 'run' ? `Raport zjazdu: ${d.turns} skrętów, ${fmtDur(d.dur)}`
    : d.t === 'jump' ? `Skok: lot ${fmtNum(d.air, 2)} s` : `Wywrotka (${fmtNum(d.imp, 1)} g)`);
  if (rep.day === S.day) await loadDay();
  if (fresh) {
    if (d.t === 'run') {
      const run = S.sum && S.sum.runs.find((r) => r.key === rep.key);
      coach.say(coachRunText(run || rep, run ? run.no : (S.sum ? S.sum.count : 1)));
    } else if (d.t === 'jump') coach.say(coachJumpText(d));
  }
  if (S.view === 'day' || S.view === 'run') render();
}

async function loadDay() {
  const [reps, pts, days] = await Promise.all([store.reportsOfDay(S.day), store.gpsOfDay(S.day), store.allDays()]);
  S.sum = daySummary(reps, pts);
  S.days = days;
}

// ---------- widok: Dzień ----------
function snowChip() {
  const st = S.link;
  const on = st === 'connected' && !S.sleep;
  const col = on ? '#D4F56A' : S.sleep === 'waking' ? '#FFB04D' : S.sleep ? '#8B8CF8' : st === 'connecting' ? '#FFB04D' : '#5A5C63';
  const bat = S.live && S.live.bat != null ? `${S.live.bat}%` : '';
  const sub = S.sleep === 'waking' ? 'budzę…' : S.sleep ? 'śpi · dotknij, by obudzić'
    : on ? (bat || 'połączony') : st === 'connecting' ? 'łączę…' : st === 'nodevice' ? 'dotknij, aby dodać'
    : st === 'btoff' ? 'włącz Bluetooth' : st === 'noble' ? 'tylko w apce' : 'rozłączony';
  return `<button class="chip" data-act="chip" id="snowChip">
    <i class="dot" style="background:${col}"></i>
    <span class="chip-t"><b>Snow</b><small>${esc(sub)}</small></span></button>`;
}

function liveCard() {
  return `<section class="card live" id="liveCard">
    <div class="live-top"><span class="pill" id="liveState">–</span><span class="live-raw" id="liveRaw" hidden></span></div>
    <div id="gauge">${ch.gauge(0)}</div>
    <div class="live-stats">
      <div><small>zjazd</small><b id="liveRun">–</b></div>
      <div><small>skręty</small><b id="liveTurns">–</b></div>
      <div><small>prędkość</small><b id="liveSpeed">–</b></div>
    </div>
  </section>`;
}

const STATE_TXT = { jazda: 'Jazda', postoj: 'Postój', wyciag: 'Wyciąg' };

function updateLive() {
  const chip = $('#snowChip');
  if (chip) chip.outerHTML = snowChip();
  if (!$('#liveCard')) return;
  const L = S.live && Date.now() - S.liveAt < 5000 ? S.live : null;
  const stEl = $('#liveState');
  if (L) {
    stEl.textContent = STATE_TXT[L.s] || L.s;
    stEl.className = 'pill ' + L.s;
    $('#gauge').innerHTML = ch.gauge(L.e, L.g ? `${fmtNum(L.g, 1)} g` : '');
    $('#liveRun').textContent = L.run ? fmtDur(L.rt) : '–';
    $('#liveTurns').textContent = L.run ? String(L.tn) : '–';
  } else {
    stEl.textContent = S.link === 'connected' ? 'czekam na dane…' : 'brak połączenia ze Snow';
    stEl.className = 'pill off';
    $('#liveRun').textContent = '–';
    $('#liveTurns').textContent = '–';
  }
  const v = gps.speedKmh();
  $('#liveSpeed').textContent = v == null ? '–' : `${Math.round(v)} km/h`;
  const raw = $('#liveRaw');
  if (L && L.raw) {
    raw.hidden = false;
    raw.textContent = `● raw ${L.raw} min`;
  } else raw.hidden = true;
}

function dayView() {
  const s = S.sum;
  const today = S.day === dayKey(Date.now());
  const [y, m, d] = S.day.split('-').map(Number);
  const dateTs = new Date(y, m - 1, d).getTime();
  let html = `<header class="top">
      <div><span class="sub">${esc(fmtDate(dateTs))}</span><h1>${today ? 'Dzień na stoku' : 'Dzień'}</h1></div>
      ${snowChip()}
    </header>`;
  if (today) html += liveCard();
  if (!s || !s.count) {
    html += `<section class="card empty"><b>${today ? 'Jeszcze żadnego zjazdu' : 'Brak zjazdów'}</b>
      <p>${today ? 'Snow sam wykryje zjazd, kiedy ruszysz. Raport pojawi się tu po jego końcu.' : 'Tego dnia Snow niczego nie zapisał.'}</p></section>`;
  } else {
    const km = s.dist / 1000;
    html += `<section class="card day">
        <div class="day-main">
          <span class="h">${today ? 'Dzisiejsza jazda' : 'Jazda'}</span>
          <div class="day-nums">
            <span style="color:#8EC9F5">${s.count} ${plural(s.count, ['zjazd', 'zjazdy', 'zjazdów'])}</span>
            <span style="color:#D4F56A">${km >= 0.1 ? fmtNum(km, 1) + ' km' : '– km'}</span>
            <span style="color:#FF6F6F">${fmtDur(s.rideS)}</span>
          </div>
          <span class="dim">${s.turns} ${plural(s.turns, ['skręt', 'skręty', 'skrętów'])} · ${s.toe} palce · ${s.heel} pięta</span>
        </div>
        ${ch.carveDial(s.carvePct)}
      </section>
      <section class="card">
        <div class="row-end">
          <div class="col"><span class="big">${s.balance > 0 ? '+' : ''}${s.balance}°</span><span class="dim2">balans krawędzi</span></div>
          <div class="pair"><span style="color:#FF6F6F">pięta ${Math.round(s.avgH)}°</span><span style="color:#8EC9F5">palce ${Math.round(s.avgT)}°</span></div>
        </div>
        ${ch.balance(s.balance)}
        <span class="dim">średnio najmocniejszy skręt w zjeździe</span>
      </section>
      <div class="grid2">
        <section class="card rings">
          ${ch.ring(s.carvePct, '#D4F56A', 64, 'cięte')}${ch.ring(s.symmetry, '#8EC9F5', 64, 'symetria')}
          <span class="dim">cięte · symetria</span>
        </section>
        <section class="card center" ${s.record ? `data-act="open-run" data-no="${s.record.run}"` : ''}>
          ${ch.bigRing(s.record ? s.record.deg + '°' : '–', s.record ? s.record.deg / 70 : 0, '#FFB04D', 'Rekordowy kąt')}
          <div class="mini2"><div><small>max kąt</small><b>${s.record ? `zjazd ${s.record.run}` : '–'}</b></div>
          <div><small>max g</small><b>${s.gmax ? fmtNum(s.gmax, 1) + ' g' : '–'}</b></div></div>
        </section>
      </div>
      <div class="grid2">
        <section class="card center">
          <span class="h small left">Lot</span>
          <span class="big">${s.air ? fmtNum(s.air, 1) + ' s' : '–'}</span>
          <span class="dim violet">${s.jumps ? `${s.jumps} ${plural(s.jumps, ['skok', 'skoki', 'skoków'])}` : 'bez skoków'}</span>
          ${ch.airArc(s.air / 1.2)}
        </section>
        <section class="card center">
          <span class="h small left">Prędkość</span>
          <span class="big">${s.vmax ? Math.round(s.vmax) + ' km/h' : '–'}</span>
          <span class="dim">max dziś${s.crashes ? ` · ${s.crashes} ${plural(s.crashes, ['wywrotka', 'wywrotki', 'wywrotek'])}` : ''}</span>
        </section>
      </div>
      <section class="card list">
        <span class="h">Zjazdy</span>
        ${s.runs.slice().reverse().map((r) => `<button class="run-row" data-act="open-run" data-no="${r.no}">
          <span class="no">${r.no}</span>
          <span class="rr"><b>${fmtClock(r.tsr)} · ${fmtDur(r.dur)}</b><small>${r.turns} ${plural(r.turns, ['skręt', 'skręty', 'skrętów'])} · ${r.carve}% ciętych${r.vmax ? ` · ${Math.round(r.vmax)} km/h` : ''}${r.jumps ? ` · ${r.jumps} ✈` : ''}</small></span>
          <span class="tags"><i style="color:#8EC9F5">${r.maxT}°</i><i style="color:#FF6F6F">${r.maxH}°</i></span>
        </button>`).join('')}
      </section>`;
  }
  const others = S.days.filter((dd) => dd !== S.day);
  if (others.length || !today) {
    html += `<section class="card list"><span class="h">Inne dni</span><div class="days">
      ${!today ? `<button class="daybtn" data-act="day" data-day="${dayKey(Date.now())}">dziś</button>` : ''}
      ${others.slice(0, 20).map((dd) => `<button class="daybtn" data-act="day" data-day="${dd}">${esc(dd.slice(8))}.${esc(dd.slice(5, 7))}</button>`).join('')}
    </div></section>`;
  }
  return html;
}

// ---------- widok: Zjazd ----------
function runView() {
  const s = S.sum;
  if (!s || !s.count) {
    return `<header class="top"><div><span class="sub">${esc(S.day)}</span><h1>Zjazd</h1></div></header>
      <section class="card empty"><b>Jeszcze nie ma zjazdów</b><p>Pierwszy raport pojawi się po pierwszym zjeździe.</p></section>`;
  }
  let r = s.runs.find((x) => x.key === S.runKey) || s.runs[s.runs.length - 1];
  S.runKey = r.key;
  const best = Math.max(r.maxT || 0, r.maxH || 0);
  const side = (r.maxT || 0) >= (r.maxH || 0) ? 'T' : 'H';
  const prev = s.runs[r.no - 2];
  const next = s.runs[r.no];
  return `<header class="top">
      <div class="top-l">
        <button class="sq" data-act="go" data-view="day" aria-label="Wróć do dnia"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg></button>
        <div><span class="sub">${fmtClock(r.tsr)} · ${r.turns} ${plural(r.turns, ['skręt', 'skręty', 'skrętów'])}</span><h1>Zjazd ${r.no}</h1></div>
      </div>
      <div class="navpair">
        <button class="sq" data-act="run-step" data-key="${prev ? prev.key : ''}" ${prev ? '' : 'disabled'} aria-label="Poprzedni zjazd"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg></button>
        <button class="sq" data-act="run-step" data-key="${next ? next.key : ''}" ${next ? '' : 'disabled'} aria-label="Następny zjazd"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 6l6 6-6 6"/></svg></button>
      </div>
    </header>
    <section class="card hero">
      ${ch.boardSection(best, side)}
      <div class="col">
        <span class="huge">${best}°</span>
        <span class="dim2">najmocniej w tym zjeździe</span>
        <span class="badge ${side === 'T' ? 'toe' : 'heel'}">${side === 'T' ? 'PALCE' : 'PIĘTA'}</span>
      </div>
    </section>
    <section class="card">
      <div class="row-between">
        <span class="h">${S.chart === 'e' ? 'Krawędź w czasie' : 'Przeciążenia'}</span>
        <div class="seg"><button class="${S.chart === 'e' ? 'on' : ''}" data-act="chart" data-mode="e">kąt</button><button class="${S.chart === 'g' ? 'on' : ''}" data-act="chart" data-mode="g">g</button></div>
      </div>
      ${ch.runChart(r, S.chart)}
    </section>
    <div class="grid3">
      <div class="card stat"><small>v max</small><b>${r.vmax ? Math.round(r.vmax) + ' km/h' : '–'}</b></div>
      <div class="card stat"><small>max g</small><b>${r.gmax ? fmtNum(r.gmax, 1) + ' g' : '–'}</b></div>
      <div class="card stat"><small>lot</small><b>${r.air ? fmtNum(r.air, 1) + ' s' : '–'}</b></div>
      <div class="card stat"><small>czas</small><b>${fmtDur(r.dur)}</b></div>
      <div class="card stat"><small>cięte</small><b>${r.carve}%</b></div>
      <div class="card stat"><small>dystans</small><b>${r.dist > 50 ? fmtNum(r.dist / 1000, 2) + ' km' : '–'}</b></div>
    </div>
    <section class="card tip"><span class="h">Wskazówka</span><p>${esc(runTip(r))}</p></section>
    <div class="btns end">${S.delRun === r.key
      ? `<span class="dim">Usunąć zjazd ${r.no} razem z jego skokami?</span><button class="btn red" data-act="run-del-yes">Usuń</button><button class="btn ghost" data-act="run-del-no">Nie</button>`
      : '<button class="btn small ghost" data-act="run-del">Usuń ten zjazd…</button>'}</div>`;
}

// ---------- Mapa (góry) ----------
const mapa = createMapa({ toast, esc, log: (t) => log(t), rerender: () => { if (S.view === 'map') render(); } });

let ghEdit = false, ghAsk = false;   // edycja tokenu / pytanie przed odłączeniem
function ghCard() {
  const c = store.getSetting('gh', null), edit = !c || ghEdit;
  const head = `<span class="h">Góry na GitHubie</span>
      <p class="dim">Prywatne repo, przez które apka wymienia góry z edytorem na komputerze. Token tworzysz na GitHubie (fine-grained, tylko repo z górami, Contents: Read and write).</p>`;
  const link = `<p class="dim">Edytor na komputerze: <a href="${EDITOR_URL}" target="_blank" rel="noopener">${EDITOR_URL.replace('https://', '')}</a></p>`;
  if (!edit) {
    return `<section class="card set">${head}
      <div class="kv"><span>Repo</span><b>${esc(c.owner)}/${esc(c.repo)}</b></div>
      <div class="kv"><span>Stan</span><b class="ok">połączono</b></div>
      <div class="btns"><button class="btn ghost" data-act="gh-edit">Zmień token</button></div>${link}</section>`;
  }
  const forget = !c ? '' : ghAsk
    ? `<div class="danger"><p>Apka przestanie wymieniać góry z edytorem. Góry zostaną na telefonie i na GitHubie, token trzeba będzie wkleić od nowa.</p>
        <div class="btns"><button class="btn red" data-act="gh-forget-yes">Tak, odłącz</button><button class="btn ghost" data-act="gh-forget-no">Nie</button></div></div>`
    : '<div class="btns end"><button class="btn small ghost" data-act="gh-forget">Odłącz GitHuba…</button></div>';
  return `<section class="card set">${head}
      ${c ? `<div class="kv"><span>Repo</span><b>${esc(c.owner)}/${esc(c.repo)}</b></div>` : ''}
      <label class="fld"><span>Token</span><input type="password" id="ghToken" value="${esc(c ? c.token : '')}" placeholder="github_pat_…" autocomplete="off"></label>
      <label class="fld"><span>Repo</span><input type="text" id="ghRepo" value="${esc(c ? c.repo : 'snow-gory')}" autocapitalize="off"></label>
      <div class="btns"><button class="btn lime" data-act="gh-save">${c ? 'Zapisz' : 'Połącz'}</button>${c ? '<button class="btn ghost" data-act="gh-cancel">Anuluj</button>' : ''}</div>
      ${forget}${link}</section>`;
}

async function ghSave() {
  const cfg = { token: ($('#ghToken').value || '').trim(), repo: ($('#ghRepo').value || '').trim() || 'snow-gory' };
  if (!cfg.token) return toast('Wklej token z GitHuba');
  toast('Sprawdzam…');
  try {
    cfg.owner = await new window.SnowGory.GitHub(cfg).check();
    store.setSetting('gh', cfg); ghEdit = false; ghAsk = false;
    toast(`Połączono z ${cfg.owner}/${cfg.repo}`);
    render();
    mapa.sync(true);
  } catch (e) {
    toast('Nie połączono: ' + e.message);
  }
}

// ---------- widok: Ustawienia ----------
let update = null;
let updating = false;

function settingsView() {
  const st = S.link;
  const on = st === 'connected' && !S.sleep;
  const h = S.hello;
  const L = S.live && Date.now() - S.liveAt < 5000 ? S.live : null;
  const stTxt = { connected: 'połączony', connecting: 'łączę…', disconnected: 'rozłączony (łączę ponownie)', nodevice: 'nie dodany',
    btoff: 'Bluetooth wyłączony', noble: 'Bluetooth działa tylko w apce na telefonie', off: '–' }[st] || st;
  const updBox = () => {
    if (!isNative()) return '<p class="dim">Aktualizacje działają w apce na telefonie.</p>';
    if (updating) return '<div class="upd"><div id="updText">Pobieram…</div><div class="bar"><i id="updBar"></i></div></div>';
    if (update && update.newer) return `<div class="upd"><b>Jest nowa wersja 0.1.${update.build}</b><button class="btn lime" data-act="do-update">Aktualizuj</button></div>`;
    return `<div class="upd"><span class="dim" id="updText">${update ? 'Masz najnowszą wersję.' : ''}</span><button class="btn" data-act="check-update">Sprawdź aktualizacje</button></div>`;
  };
  return `<header class="top"><div><span class="sub">Snow</span><h1>Ustawienia</h1></div>${snowChip()}</header>
    <section class="card set">
      <span class="h">Urządzenie</span>
      <div class="kv"><span>Stan</span><b>${esc(S.sleep === 'waking' ? 'budzę…' : S.sleep ? 'śpi' : stTxt)}</b></div>
      ${h ? `<div class="kv"><span>Firmware</span><b>${esc(h.v)} · włączenie ${h.boot} · raportów ${h.seq}</b></div>` : ''}
      ${S.status ? `<div class="kv"><span>Pamięć</span><b>ok. ${S.status.free_min} min surowych danych</b></div>` : ''}
      ${L && L.bat != null ? `<div class="kv"><span>Bateria</span><b>${L.bat}%</b></div>` : ''}
      <div class="btns">
        ${link.deviceId ? `<button class="btn" data-act="pair">Zmień urządzenie</button><button class="btn ghost" data-act="forget">Zapomnij</button>`
          : '<button class="btn lime" data-act="pair">Dodaj Snow</button>'}
        ${on ? '<button class="btn ghost" data-act="cmd" data-cmd="status">Odśwież stan</button>' : ''}
      </div>
      ${!link.deviceId ? '' : S.sleep === 'waking' ? '<div class="btns"><button class="btn" disabled>Budzę…</button></div>'
        : S.sleep ? `<p class="dim">Śpi i co ${S.sleepEvery < 60 ? S.sleepEvery + ' s' : Math.round(S.sleepEvery / 60) + ' min'} na chwilę nasłuchuje apki. Przycisk RESET na urządzeniu budzi go od razu.</p><div class="btns"><button class="btn lime" data-act="snow-wake">Obudź</button></div>`
        : on ? '<p class="dim">Uśpiony Snow prawie nie zużywa baterii. Sam też zaśnie po 30 min leżenia bez apki.</p><div class="btns"><button class="btn" data-act="snow-sleep">Uśpij</button></div>' : ''}
    </section>
    ${fwCard()}
    ${calCard(on)}
    <section class="card set">
      <span class="h">Zjazd ręcznie</span>
      <p class="dim">Normalnie Snow sam wykrywa początek i koniec zjazdu. Tutaj możesz go wymusić.</p>
      <div class="btns"><button class="btn" data-act="cmd" data-cmd="start" ${on ? '' : 'disabled'}>Start</button><button class="btn" data-act="cmd" data-cmd="stop" ${on ? '' : 'disabled'}>Stop</button></div>
    </section>
    <section class="card set">
      <span class="h">Surowe dane z czujnika</span>
      <p class="dim">Do testów i dostrajania: Snow zapisuje wszystko z czujnika do swojej pamięci (ok. 25 min się mieści). Potem zgrywasz folder data przez Thonny.</p>
      ${L && L.raw ? `<div class="kv"><span>Nagrywa</span><b class="lime">jeszcze ok. ${L.raw} min</b></div>` : ''}
      <div class="btns">
        <label class="num"><input type="number" id="rawMin" min="1" max="120" value="${settings.rawMin}" inputmode="numeric"> min</label>
        <button class="btn" data-act="raw-start" ${on ? '' : 'disabled'}>Nagrywaj</button>
        <button class="btn ghost" data-act="cmd" data-cmd="raw off" ${on ? '' : 'disabled'}>Stop</button>
      </div>
    </section>
    <section class="card set">
      <span class="h">Telefon</span>
      <label class="sw"><span><b>Trasa GPS</b><small>Prędkość, dystans i mapa. Działa w tle, z powiadomieniem.</small></span><input type="checkbox" data-act="gps" ${settings.gps ? 'checked' : ''}></label>
      <label class="sw"><span><b>Trener w słuchawkach</b><small>Podsumowanie po każdym zjeździe i po skoku.</small></span><input type="checkbox" data-act="coach" ${settings.coach ? 'checked' : ''}></label>
      <div class="btns"><button class="btn ghost" data-act="coach-test">Test głosu</button></div>
    </section>
    ${ghCard()}
    <section class="card set">
      <span class="h">Aktualizacje</span>
      <div id="updBox">${updBox()}</div>
    </section>
    <section class="card set">
      <span class="h">Dziennik</span>
      <pre id="logBox">${esc(S.log.slice(-60).join('\n'))}</pre>
    </section>
    <p class="about" id="about"></p>`;
}

// ---------- renderowanie i akcje ----------
function render() {
  const v = $('#view');
  v.innerHTML = S.view === 'run' ? runView() : S.view === 'settings' ? settingsView() : S.view === 'map' ? mapa.view(snowChip()) : dayView();
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === S.view));
  if (S.view === 'day') updateLive();
  if (S.view === 'map') mapa.afterRender();
  if (S.view === 'settings') {
    if (S.fwBusy) updFw();
    currentBuild().then((b) => {
      const a = $('#about');
      if (a) a.innerHTML = `Snow · ${b.build ? '0.1.' + b.build : 'wersja deweloperska'}${b.sha ? ' · ' + esc(b.sha) : ''}<br>Kod: <a href="https://github.com/Loop-hash/snow" target="_blank">github.com/Loop-hash/snow</a>`;
    });
  }
}

function go(view) {
  S.view = view;
  render();
  window.scrollTo(0, 0);
  if (view === 'map') mapa.enter().catch((e) => toast(e.message));
}

async function onAct(el) {
  const a = el.dataset.act;
  if (a === 'go') return go(el.dataset.view);
  if (a.startsWith('m-')) return mapa.act(a, el);
  if (a === 'gh-save') return ghSave();
  if (a === 'gh-edit') { ghEdit = true; ghAsk = false; return render(); }
  if (a === 'gh-cancel') { ghEdit = false; ghAsk = false; return render(); }
  if (a === 'gh-forget') { ghAsk = true; return render(); }
  if (a === 'gh-forget-no') { ghAsk = false; return render(); }
  if (a === 'gh-forget-yes') { store.setSetting('gh', null); ghEdit = false; ghAsk = false; toast('Odłączono GitHuba'); return render(); }
  if (a === 'chip') {
    if (S.sleep === 'asleep') return wakeSnow();
    if (S.link === 'nodevice') return doPair();
    if (S.link === 'disconnected' || S.link === 'btoff') return link.start();
    return go('settings');
  }
  if (a === 'open-run') {
    const r = S.sum && S.sum.runs[Number(el.dataset.no) - 1];
    if (r) S.runKey = r.key;
    return go('run');
  }
  if (a === 'run-del') { S.delRun = S.runKey; return render(); }
  if (a === 'run-del-no') { S.delRun = null; return render(); }
  if (a === 'run-del-yes') {
    const s0 = S.sum, r = s0 && s0.runs.find((x) => x.key === S.delRun); S.delRun = null;
    if (!r) return render();
    const t0 = r.tsr - 5000, t1 = r.tsr + (r.dur || 0) * 1000 + 5000;
    const extra = (await store.reportsOfDay(S.day)).filter((x) => (x.t === 'jump' || x.t === 'crash') && x.tsr >= t0 && x.tsr <= t1).map((x) => x.key);
    await store.deleteReports([r.key, ...extra]);
    const i = s0.runs.indexOf(r), nb = s0.runs[i + 1] || s0.runs[i - 1];
    await loadDay();
    log(`Usunięto zjazd ${r.no}`); toast(`Usunięto zjazd ${r.no}`);
    if (nb) { S.runKey = nb.key; return render(); }
    return go('day');
  }
  if (a === 'run-step') {
    if (el.dataset.key) S.runKey = el.dataset.key;
    return render();
  }
  if (a === 'chart') {
    S.chart = el.dataset.mode;
    return render();
  }
  if (a === 'day') {
    S.day = el.dataset.day;
    S.runKey = null;
    await loadDay();
    return go('day');
  }
  if (a === 'pair') return doPair();
  if (a === 'snow-sleep') return sleepSnow();
  if (a === 'fw-flash') return flashSnow();
  if (a === 'cal') {
    const step = el.dataset.step;
    if (!(await link.send(step === 'nose' ? 'cal nose' : 'cal'))) return toast('Snow nie jest połączony');
    S.cal.busy = step; render();
    setTimeout(() => { if (S.cal.busy === step) { S.cal.busy = null; render(); } }, 12000);
    return;
  }
  if (a === 'arm' || a === 'arm-set') {
    const v = a === 'arm' ? Number(el.dataset.v) : Number(($('#armCm') || {}).value);
    if (!Number.isFinite(v) || Math.abs(v) > 80) return toast('Podaj od -80 do 80 cm');
    if (!(await link.send('arm ' + Math.round(v)))) return toast('Snow nie jest połączony');
    return;
  }
  if (a === 'stance') {
    if (!(await link.send('stance ' + el.dataset.v))) return toast('Snow nie jest połączony');
    return;
  }
  if (a === 'snow-wake') return wakeSnow();
  if (a === 'forget') {
    await link.forget();
    store.setSetting('deviceId', null);
    return render();
  }
  if (a === 'cmd') {
    const ok = await link.send(el.dataset.cmd);
    if (!ok) toast('Snow nie jest połączony');
    return;
  }
  if (a === 'raw-start') {
    const m = Math.max(1, Math.min(120, Number($('#rawMin').value) || 25));
    settings.rawMin = m;
    store.setSetting('rawMin', m);
    if (!(await link.send('raw ' + m))) toast('Snow nie jest połączony');
    return;
  }
  if (a === 'coach-test') return coach.say('Zjazd jeden. Dwie minuty, dwadzieścia sześć skrętów, siedemdziesiąt procent ciętych.', true);
  if (a === 'check-update') return doCheckUpdate();
  if (a === 'do-update') return doUpdate();
  return undefined;
}

async function onToggle(el) {
  const a = el.dataset.act;
  if (a === 'gps') {
    settings.gps = el.checked;
    store.setSetting('gps', settings.gps);
    if (settings.gps) await gps.start(); else await gps.stop();
  }
  if (a === 'coach') {
    settings.coach = el.checked;
    store.setSetting('coach', settings.coach);
  }
}

async function doPair() {
  if (!hasBle()) return toast('Bluetooth działa tylko w apce na telefonie');
  try {
    const id = await link.pair();
    if (id) {
      store.setSetting('deviceId', id);
      toast('Snow dodany');
    } else if (link.state === 'btoff') toast('Włącz Bluetooth');
  } catch (e) {
    toast(String(e.message || e).includes('cancel') ? 'Anulowano' : 'Nie znaleziono Snow: ' + (e.message || e));
  }
  render();
}

// ---------- aktualizacje ----------
async function doCheckUpdate() {
  const t = $('#updText');
  if (t) t.textContent = 'Sprawdzam…';
  try {
    update = await checkUpdate();
  } catch (e) {
    if (t) t.textContent = 'Nie udało się sprawdzić (internet?)';
    return;
  }
  render();
}

async function doUpdate() {
  if (!update) return;
  updating = true;
  render();
  try {
    const res = await applyUpdate(update, (e) => {
      if (e.type === 'progress') {
        const bar = $('#updBar');
        if (bar) bar.style.width = `${Math.round(e.pct || 0)}%`;
        const t = $('#updText');
        if (t) t.textContent = `Pobieram… ${Math.round(e.pct || 0)}%`;
      } else if (e.type === 'status' && e.message) {
        const t = $('#updText');
        if (t) t.textContent = e.message;
      }
    });
    if (res === 'need-permission') {
      updating = false;
      toast('Zezwól apce Snow na instalowanie aplikacji');
      openInstallSettings();
      render();
    }
  } catch (e) {
    updating = false;
    toast('Aktualizacja nie wyszła: ' + (e.message || e));
    render();
  }
}

async function autoCheckUpdate() {
  if (!hasUpdater()) return;
  const last = store.getSetting('updCheck', 0);
  if (Date.now() - last < 6 * 3600000) return;
  try {
    update = await checkUpdate();
    store.setSetting('updCheck', Date.now());
    if (update.newer) toast('Jest nowa wersja apki — Ustawienia → Aktualizuj');
  } catch (e) { /* bez internetu sprawdzimy później */ }
}

// ---------- start ----------
async function boot() {
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el || el.tagName === 'INPUT') return;
    onAct(el).catch((e) => toast(e.message || String(e)));
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.matches('input[type=checkbox][data-act]')) onToggle(el).catch((e) => toast(e.message || String(e)));
  });
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  markStarted();
  try {
    await loadDay();
  } catch (e) {
    log('Pamięć: ' + e.message);
  }
  render();
  setInterval(() => {
    const today = dayKey(Date.now());
    if (S.view === 'day') updateLive();
    if (S.day !== today && S.view === 'day' && !S.sum?.count) {   // po północy przeskocz na nowy dzień
      S.day = today;
      loadDay().then(render);
    }
  }, 1000);
  await link.init();
  S.fwBundle = await fw.bundle();
  if (S.sleep === 'waking') S.sleep = 'asleep';      // budzenie przerwane zamknięciem apki
  if (link.deviceId) link.start();
  else if (hasBle()) S.link = 'nodevice';
  if (settings.gps && hasBle()) await gps.start();     // hasBle = działamy w apce na telefonie
  render();
  autoCheckUpdate();
}

boot();
window.__snow = { S, link, onMessage, flashSnow };   // do testów
void RELEASE_PAGE;
