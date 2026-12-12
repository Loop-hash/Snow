// Snow — apka do trackera na deskę (i łyżwy). Ekrany: Dzień, Zjazd / Jazda, Mapa, Ustawienia.
import {
  resolveTs, dayKey, daySummary, fmtNum, fmtDur, fmtClock, fmtDate, plural, runTip, coachRunText, coachJumpText,
  skateSummary, skateTip, coachSkateText, coachLapText, SRC_TXT, SK_STRIDE, skSpeed, gLoad, dayPeakG, isImported, roastDay, roastRun,
} from './logic.js';
import { parseFile, findRuns, runReport, freshRuns, describe, imuStats } from './importer.js';
import * as store from './store.js';
import { SnowLink, hasBle } from './ble.js';
import { GpsLogger } from './gps.js';
import { Coach } from './coach.js';
import * as ch from './charts.js';
import * as rdb from './routedb.js';
import { LiveGhost, compare } from './routes.js';
import { isNative, hasUpdater, currentBuild, checkUpdate, applyUpdate, markStarted, openInstallSettings, RELEASE_PAGE } from './updater.js';
import { createMapa, EDITOR_URL } from './gory/mapa.js';
import * as fw from './fw.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  view: 'day',            // day | run | skate | map | settings
  mode: store.getSetting('mode', 'snow'),   // snow = deska, skate = łyżwy (prawdziwy stan mówi Snow w hello)
  skKey: null,            // wybrana jazda na łyżwach
  sk: null,               // podsumowanie łyżew z dnia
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
  skLap: store.getSetting('skLap', 0),            // długość kółka na lodowisku [m], 0 = nie wiem
  coachLaps: store.getSetting('coachLaps', false),
  kg: store.getSetting('kg', 0),                  // twoja masa [kg] do "co na tobie stoi", 0 = nie podano (70)
  roast: store.getSetting('roast', true),         // karta "Obelgi dnia"
  roastHard: store.getSetting('roastHard', true), // bez cenzury
  roastCoach: store.getSetting('roastCoach', false), // trener dorzuca obelgę po zjeździe
  autoGps: store.getSetting('autoGps', true),     // zjazdy z samego GPS na bieżąco (Snow w kieszeni / bez Snowa)
};
function skOpts() {
  const c = store.getSetting('skStride', null);
  return { lapM: settings.skLap, strideM: c ? c.L : 0, cadRef: c ? c.cad : 0 };
}
function setMode(m) {
  if ((m !== 'skate' && m !== 'snow') || S.mode === m) return;
  S.mode = m;
  store.setSetting('mode', m);
  if (S.view === 'run' && m === 'skate') S.view = 'skate';
  else if (S.view === 'skate' && m === 'snow') S.view = 'run';
  render();
}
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
        <li><b>Podnieś przód deski</b> (tam, gdzie przednia noga) o 20–40° i trzymaj 5 s, <b>bez stania na desce</b>: weź ją w ręce, tył zostaw na podłodze. Stojąc w wiązaniach deska się wygina i Snow przy tylnej nodze prawie się nie przechyla. Drżenie rąk nie przeszkadza; wygodnie jest oprzeć nos o schodek albo torbę.${mark(nose)}</li></ol>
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
  onPoint: (p) => ghostPoint(p),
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
      if (d.stance) store.setSetting('stance', d.stance);
      if (d.start) {
        const RC = { 1: 'włączenie zasilania', 2: 'przycisk RESET', 3: 'watchdog', 4: 'pobudka ze snu', 5: 'restart z konsoli (Thonny)' };
        const why = RC[d.start.rc] || 'powód ' + d.start.rc;
        log(`Snow wstał: ${why}${d.start.sleep ? ' (był uśpiony)' : ''}`);
        if (S.sleep === 'asleep') log('Snow obudził się bez prośby z apki: ' + why);
      }
      if (S.sleep) { if (S.sleep === 'waking') toast('Snow obudzony'); setSleep(null); }
      S.wantWake = false; link.fast = false;
      bootOffsets[d.boot] = Date.now() - d.ms;
      const keep = Object.keys(bootOffsets).map(Number).sort((a, b) => b - a).slice(0, 30);
      bootOffsets = Object.fromEntries(keep.map((k) => [k, bootOffsets[k]]));
      store.setSetting('bootOffsets', bootOffsets);
      if (typeof d.seq === 'number' && d.seq < lastSeq) {      // Snow wyczyszczony - numeracja od nowa
        lastSeq = 0;
        store.setSetting('lastSeq', 0);
      }
      log(`Snow ${d.v}, włączenie ${d.boot}, raportów ${d.seq}`);
      if (d.mode) setMode(d.mode);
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
      log(`${d.m === 'sk' ? 'Jazda na łyżwach się zaczęła' : 'Zjazd się zaczął'}${d.manual ? ' (ręcznie)' : ''}`);
      if (d.m !== 'sk') ghostStart();
      break;
    case 'lap':
      log(`Kółko ${d.n}: ${fmtNum(d.dur, 0)} s, ${d.st} ${plural(d.st, ['krok', 'kroki', 'kroków'])}`);
      if (settings.coachLaps) coach.say(coachLapText(d, settings.skLap));
      break;
    case 'fall':
      log(`Upadek (${fmtNum(d.imp, 1)} g)`);
      break;
    case 'mode':
      setMode(d.mode);
      break;
    case 'turn':
      break;
    case 'run':
    case 'jump':
    case 'crash':
    case 'skate':
      await onReport(d);
      break;
    case 'run_drop':
      log(d.m === 'sk' ? 'Krótka fałszywa jazda pominięta' : 'Krótki fałszywy zjazd pominięty');
      break;
    case 'msg':
      log('Snow: ' + d.msg);
      toast(d.msg);
      break;
    case 'status':
      S.status = d;
      if (d.mode) setMode(d.mode);
      if (S.view === 'settings') render();
      break;
    case 'sync_end':
      log(`Raporty aktualne (ostatni nr ${d.seq})`);
      break;
    case 'cal':
      if (d.step === 'gyro') toast(d.ok ? 'Żyroskop skalibrowany' : 'Snow się ruszał. Połóż go na czymś stabilnym i spróbuj jeszcze raz.');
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
      if (d.stance) store.setSetting('stance', d.stance);
      if (S.view === 'settings') render();
      break;
    case 'fw':
      if (fwWait) { if (d.err) fwWait.rej(new Error(d.err)); else if (d.ok === fwWait.ok) fwWait.res(d); }
      else if (d.err) log('Firmware: ' + d.err);
      break;
    case 'sleeping':
      if (d.since != null) {          // śpiący Snow na chwilę się obudził i pyta: wstawać?
        if (d.every) { S.sleepEvery = d.every; store.setSetting('snowSleepEvery', d.every); }
        if (S.sleep === 'waking' || S.wantWake) { S.wantWake = false; await link.send('wake'); }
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
    : d.t === 'skate' ? `Raport jazdy na łyżwach: ${d.st} ${plural(d.st, ['krok', 'kroki', 'kroków'])}, ${d.lapn || 0} ${plural(d.lapn || 0, ['kółko', 'kółka', 'kółek'])}, ${fmtDur(d.dur)}`
    : d.t === 'jump' ? `Skok: lot ${fmtNum(d.air, 2)} s` : `Wywrotka (${fmtNum(d.imp, 1)} g)`);
  if (d.t === 'run') ghostEnd();
  if (rep.day === S.day) await loadDay();
  if (fresh) {
    if (d.t === 'run') {
      const run = S.sum && S.sum.runs.find((r) => r.key === rep.key);
      coach.say(coachRunText(run || rep, run ? run.no : (S.sum ? S.sum.count : 1)) + (settings.roastCoach ? ' ' + roastRun(run || rep, settings.roastHard) : ''));
    } else if (d.t === 'skate') {
      const sk = S.sk && S.sk.ses.find((r) => r.key === rep.key);
      coach.say(coachSkateText(sk || rep, sk ? sk.no : 1));
    } else if (d.t === 'jump') coach.say(coachJumpText(d));
  }
  if (S.view === 'day' || S.view === 'run' || S.view === 'skate') render();
}

async function loadDay() {
  const [reps, pts, days] = await Promise.all([store.reportsOfDay(S.day), store.gpsOfDay(S.day), store.allDays()]);
  routeEvents(rdb.indexRuns(reps.filter((r) => r.t === 'run').sort((a, b) => a.tsr - b.tsr), pts, S.day));
  if (store.getSetting('routeDirty', false)) rdb.rebuild().then((x) => { if (x) render(); }).catch((e) => log('Trasy: ' + e.message));
  S.pts = pts;
  S.sum = daySummary(reps, pts);
  S.sk = skateSummary(reps, pts, skOpts());
  S.peak = dayPeakG(reps);
  S.days = days;
  if (S.sk.strideCal) {           // długość kroku z kółek / GPS: przyda się w hali bez znanego kółka
    const L = Math.round(S.sk.strideCal * 100) / 100;
    const old = store.getSetting('skStride', null);
    if (!old || old.L !== L) store.setSetting('skStride', { L, cad: Math.round(S.sk.cadCal || 0) });
  }
}

// ---------- trasy, rekordy, duch ----------
function routeEvents(evs) {
  for (const e of evs) {
    const t = fmtSec(e.time);
    if (e.first) log(`Nowa trasa: ${e.route.name} (${t})`);
    else if (e.record) {
      log(`Rekord trasy ${e.route.name}: ${t}`);
      toast(`Rekord trasy ${e.route.name}: ${t}`);
      if (Date.now() - e.run.tsr < 10 * 60000) coach.say(`Nowy rekord trasy ${e.route.name}! ${secSay(e.time)}, o ${secSay(e.prevBest - e.time)} szybciej.`);
    } else log(`${e.route.name}: ${t} (rekord ${fmtSec(e.route.best.time)})`);
  }
}
const fmtSec = (x) => (x >= 60 ? `${Math.floor(x / 60)}:${fmtNum(x % 60, 1).padStart(4, '0')}` : `${fmtNum(x, 1)} s`);
const secSay = (x) => (x >= 60 ? `${Math.floor(x / 60)} minuta ${Math.round(x % 60)} sekund` : `${fmtNum(x, 1)} sekundy`);
const dtTxt = (d) => `${d > 0 ? '+' : d < 0 ? '−' : '±'}${fmtNum(Math.abs(d), 1)} s`;

let ghost = null;
let ghostSaid = 0;
function ghostStart() {
  const rs = rdb.routes();
  ghost = rs.some((r) => r.best) ? new LiveGhost(rs) : null;
  S.ghost = null;
  ghostSaid = Date.now();
}
function ghostPoint(p) {
  if (!ghost) return;
  const st = ghost.push(p);
  if (!st) return;
  const first = !S.ghost;
  S.ghost = st;
  if (first) log(`Duch: ${st.route.name}, rekord ${fmtSec(st.best)}`);
  updateGhost();
  if (settings.coach && st.dt != null && Date.now() - ghostSaid > 20000) {
    ghostSaid = Date.now();
    const a = Math.abs(st.dt);
    coach.say(a < 0.5 ? 'Równo z rekordem.' : `${fmtNum(a, a < 10 ? 1 : 0)} sekundy ${st.dt < 0 ? 'przed rekordem' : 'za rekordem'}.`);
  }
}
function ghostEnd() {
  ghost = null;
  S.ghost = null;
  updateGhost();
}
function updateGhost() {
  const el = $('#ghostRow');
  if (!el) return;
  const g = S.ghost;
  if (!g) { el.hidden = true; return; }
  el.hidden = false;
  const pct = Math.max(0, Math.min(100, (100 * g.s) / g.L));
  el.innerHTML = `<span class="gh-n">${esc(g.route.name)}</span>
    <span class="gh-bar"><i style="width:${pct.toFixed(0)}%"></i></span>
    <b class="${g.dt == null ? '' : g.dt <= 0 ? 'ok' : 'bad'}">${g.dt == null ? 'start…' : dtTxt(g.dt)}</b>`;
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
    <div class="ghost-row" id="ghostRow" hidden></div>
  </section>`;
}

function liveCardSk() {
  return `<section class="card live" id="liveCard">
    <div class="live-top"><span class="pill" id="liveState">–</span><span class="live-raw" id="liveRaw" hidden></span></div>
    <div class="sk-live">
      <div id="skRing">${ch.bigRing('0', 0, '#8EC9F5', 'kółka')}</div>
      <div class="col"><span class="huge" id="skSteps">–</span><span class="dim2">kroków</span><span class="dim" id="skLapT">kółko w trakcie</span></div>
    </div>
    <div class="live-stats">
      <div><small>jazda</small><b id="liveRun">–</b></div>
      <div><small>kroki/min</small><b id="skCad">–</b></div>
      <div><small>prędkość</small><b id="liveSpeed">–</b></div>
    </div>
  </section>`;
}

// prędkość na łyżwach: GPS (pod chmurką, dokładny) albo kadencja × długość kroku
function skLiveSpeed(cad) {
  const g = gps.last;
  if (g && Date.now() - g.t < 5000 && g.spd != null && g.acc != null && g.acc <= 20) return [g.spd * 3.6, ''];
  if (!cad) return [null, ''];
  const k = S.sk && S.sk.strideCal ? { L: S.sk.strideCal, cad: S.sk.cadCal } : store.getSetting('skStride', null);
  return [skSpeed(cad, k ? k.L : SK_STRIDE, k ? k.cad : 0), '~'];
}

function updateLiveSk(L) {
  const stEl = $('#liveState');
  if (L) {
    stEl.textContent = STATE_TXT[L.s] || L.s;
    stEl.className = 'pill ' + L.s;
    const hd = Math.abs(L.hd || 0) % 360;
    $('#skRing').innerHTML = ch.bigRing(String(L.run ? L.lap || 0 : 0), L.run ? hd / 360 : 0, '#8EC9F5', 'kółka');
    $('#skSteps').textContent = L.run ? String(L.st || 0) : '–';
    $('#skLapT').textContent = L.run ? `kółko ${(L.lap || 0) + 1}: ${fmtDur(L.lt || 0)}` : 'jazda zacznie się sama';
    $('#liveRun').textContent = L.run ? fmtDur(L.rt) : '–';
    $('#skCad').textContent = L.cad ? String(L.cad) : '–';
  } else {
    stEl.textContent = S.link === 'connected' ? 'czekam na dane…' : 'brak połączenia ze Snow';
    stEl.className = 'pill off';
    $('#liveRun').textContent = '–';
    $('#skCad').textContent = '–';
  }
  const [v, pre] = skLiveSpeed(L ? L.cad : 0);
  $('#liveSpeed').textContent = v == null || !v ? '–' : `${pre}${Math.round(v)} km/h`;
  const raw = $('#liveRaw');
  if (L && L.raw) { raw.hidden = false; raw.textContent = `● raw ${L.raw} min`; } else raw.hidden = true;
}

const STATE_TXT = { jazda: 'Jazda', postoj: 'Postój', wyciag: 'Wyciąg' };

function updateLive() {
  const chip = $('#snowChip');
  if (chip) chip.outerHTML = snowChip();
  if (!$('#liveCard')) return;
  const L = S.live && Date.now() - S.liveAt < 5000 ? S.live : null;
  if (L && (L.m === 'sk') !== (S.mode === 'skate')) return setMode(L.m === 'sk' ? 'skate' : 'snow');
  if ($('#skSteps')) return updateLiveSk(L);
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
  const k = S.sk;
  const skate = S.mode === 'skate';
  const hasSk = k && k.count;
  const hasSn = s && s.count;
  let html = `<header class="top">
      <div><span class="sub">${esc(fmtDate(dateTs))}</span><h1>${today ? (skate ? 'Dzień na lodzie' : 'Dzień na stoku') : 'Dzień'}</h1></div>
      ${snowChip()}
    </header>`;
  if (today) html += skate ? liveCardSk() : liveCard();
  if (!hasSn && !hasSk) {
    html += skate
      ? `<section class="card empty"><b>${today ? 'Jeszcze żadnej jazdy' : 'Brak jazd'}</b>
      <p>${today ? 'Snow w kieszeni sam zacznie liczyć po kilku krokach na lodzie. Raport pojawi się tu, gdy zejdziesz z lodu.' : 'Tego dnia Snow niczego nie zapisał.'}</p></section>`
      : `<section class="card empty"><b>${today ? 'Jeszcze żadnego zjazdu' : 'Brak zjazdów'}</b>
      <p>${today ? 'Snow sam wykryje zjazd, kiedy ruszysz. Raport pojawi się tu po jego końcu.' : 'Tego dnia Snow niczego nie zapisał.'}</p></section>`;
  }
  if (hasSk && skate) html += skateDay(k, today);
  if (hasSn) {
    const km = s.dist / 1000;
    html += `<section class="card day">
        <div class="day-main">
          <span class="h">${today ? 'Dzisiejsza jazda' : 'Jazda'}</span>
          <div class="day-nums">
            <span style="color:#8EC9F5">${s.count} ${plural(s.count, ['zjazd', 'zjazdy', 'zjazdów'])}</span>
            <span style="color:#D4F56A">${km >= 0.1 ? fmtNum(km, 1) + ' km' : '– km'}</span>
            <span style="color:#FF6F6F">${fmtDur(s.rideS)}</span>
          </div>
          <span class="dim">${s.imu ? `${s.turns} ${plural(s.turns, ['skręt', 'skręty', 'skrętów'])} · ${s.toe} palce · ${s.heel} pięta` : 'zjazdy z telefonu, bez Snowa na desce'}</span>
        </div>
        ${s.imu ? ch.carveDial(s.carvePct) : ''}
      </section>
      ${s.imu ? `<section class="card">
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
      </div>` : ''}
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
          <span class="dim">${today ? 'max dziś' : 'max dnia'}${s.crashes ? ` · ${s.crashes} ${plural(s.crashes, ['wywrotka', 'wywrotki', 'wywrotek'])}` : ''}</span>
        </section>
      </div>
      <section class="card list">
        <span class="h">Zjazdy</span>
        ${s.runs.slice().reverse().map((r) => (isImported(r) ? `<button class="run-row" data-act="open-run" data-no="${r.no}">
          <span class="no">${r.no}</span>
          <span class="rr"><b>${fmtClock(r.tsr)} · ${fmtDur(r.dur)}</b><small>${r.phone ? `${r.turns || 0} ${plural(r.turns || 0, ['skręt', 'skręty', 'skrętów'])} · ` : ''}${r.dist > 50 ? fmtNum(r.dist / 1000, 2) + ' km' : ''}${r.drop ? ` · ${Math.round(r.drop)} m w dół` : ''}${r.vmax ? ` · ${Math.round(r.vmax)} km/h` : ''}</small></span>
          <span class="tags"><i class="gps-tag">${r.phone ? 'TELEFON' : 'GPS'}</i></span>
        </button>` : `<button class="run-row" data-act="open-run" data-no="${r.no}">
          <span class="no">${r.no}</span>
          <span class="rr"><b>${fmtClock(r.tsr)} · ${fmtDur(r.dur)}</b><small>${r.turns} ${plural(r.turns, ['skręt', 'skręty', 'skrętów'])} · ${r.carve}% ciętych${r.vmax ? ` · ${Math.round(r.vmax)} km/h` : ''}${r.jumps ? ` · ${r.jumps} ✈` : ''}</small></span>
          <span class="tags"><i style="color:#8EC9F5">${r.maxT}°</i><i style="color:#FF6F6F">${r.maxH}°</i></span>
        </button>`)).join('')}
      </section>`;
  }
  if (!skate) html += '<div class="btns end"><button class="btn small" data-act="imp-open">Importuj zjazd</button></div>';
  if (hasSk && !skate) html += skateDay(k, today);
  if (S.peak && S.peak.g >= 1.3) html += peakCard(S.peak, today);
  if (!skate && settings.roast && S.sum && S.sum.count) html += roastCard();
  const others = S.days.filter((dd) => dd !== S.day);
  if (others.length || !today) {
    html += `<section class="card list"><span class="h">Inne dni</span><div class="days">
      ${!today ? `<button class="daybtn" data-act="day" data-day="${dayKey(Date.now())}">dziś</button>` : ''}
      ${others.slice(0, 20).map((dd) => `<button class="daybtn" data-act="day" data-day="${dd}">${esc(dd.slice(8))}.${esc(dd.slice(5, 7))}</button>`).join('')}
    </div></section>`;
  }
  return html;
}

// ---------- przeciążenie dnia: co na tobie stoi ----------
// proste rysunki kreską (viewBox 64×40, dół rysunku na y=38, żeby stały jeden na drugim)
const LOAD_SVG = {
  plecak: '<rect x="20" y="10" width="24" height="28" rx="6"/><path d="M26 10V7a6 6 0 0 1 12 0v3M24 25h16v8H24z"/>',
  pies: '<path d="M14 22h26l6-8h6l2 4-4 4v16M14 22v16M22 30v8M40 30v8M14 22l-6-6"/><path d="M48 14l-2-5"/>',
  czlowiek: '<circle cx="32" cy="7" r="5"/><path d="M32 12v14M32 26l-6 12M32 26l6 12M22 16l10 3 10-3"/>',
  kon: '<path d="M12 18h30l6-12 8 4-2 4-4-1-4 9v16M12 18v20M20 28v10M36 28v10M12 18l-6 10"/>',
  auto: '<path d="M6 30v-8l8-2 8-8h20l8 8 8 2v8z"/><circle cx="18" cy="32" r="5"/><circle cx="46" cy="32" r="5"/><path d="M24 20l4-5h12l6 5z"/>',
  slon: '<path d="M8 38V20a12 12 0 0 1 12-12h18a12 12 0 0 1 12 12v18M20 38V28M38 38V28"/><path d="M50 18c6 2 8 8 6 16l-3 2"/><path d="M44 12c-6 0-8 8-2 12"/>',
  autobus: '<rect x="4" y="6" width="56" height="26" rx="4"/><path d="M4 18h56M12 10h8v6h-8zM24 10h8v6h-8zM36 10h8v6h-8zM48 10h8v6h-8z"/><circle cx="16" cy="34" r="4"/><circle cx="48" cy="34" r="4"/>',
  wieloryb: '<path d="M4 26c4-12 20-16 34-12 8 2 14 6 16 12-8 8-30 10-44 6zM54 26l6-8M54 26l8 4"/><circle cx="14" cy="24" r="1.5"/><path d="M20 30h14M24 13V5M24 7l-4-4M24 7l4-4"/>',
};
const loadSvg = (id, i) => `<svg class="pk-o" style="animation-delay:${(i * 0.18).toFixed(2)}s" viewBox="0 0 64 40" width="58" height="36"
  fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${LOAD_SVG[id] || ''}</svg>`;

function roastCard() {
  const lines = roastDay(S.sum, S.day, S.roastRoll || 0, settings.roastHard);
  if (!lines.length) return '';
  return `<section class="card roast">
    <div class="row-between"><span class="h">Obelgi dnia</span><span class="roast-by">Snow ocenia</span></div>
    <ol>${lines.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
    <div class="btns"><button class="btn small" data-act="roast-more">Jeszcze raz</button><button class="btn small ghost" data-act="roast-say">Przeczytaj na głos</button></div>
  </section>`;
}

function peakCard(p, today) {
  const kg = settings.kg || 70;
  const L = gLoad(p.g, kg);
  const n = Math.min(L.n, 4);
  const stack = L.obj ? Array.from({ length: n }, (_, i) => loadSvg(L.obj.id, i)).join('') : '';
  const t = L.extra >= 1000 ? `${fmtNum(L.extra / 1000, 1)} t` : `${Math.round(L.extra)} kg`;
  return `<section class="card peak">
      <div class="pk-txt">
        <span class="h">${today ? 'Max przeciążenie dziś' : 'Max przeciążenie dnia'}</span>
        <span class="huge">${fmtNum(p.g, p.g >= 10 ? 1 : 2)} g</span>
        <span class="dim">${esc(p.src)}${p.tsr ? ' · ' + fmtClock(p.tsr) : ''}</span>
        <p>Nogi czuły to tak, jakby stało na tobie <b>${esc(L.label)}</b>${L.obj ? ` (ok. ${t})` : ''}.</p>
        <small class="dim">${p.phone ? 'Zmierzone telefonem w kieszeni, średnio z pół sekundy.' : 'Szczyt zmierzony na desce, trwał ułamek sekundy; ciało dostaje mniej.'}${settings.kg ? '' : ' Przyjąłem 70 kg, swoją wagę ustawisz w Ustawieniach.'}</small>
      </div>
      <div class="pk-pic" aria-hidden="true">
        <div class="pk-stack">${stack}${L.n > 4 ? `<span class="pk-more">×${L.n}</span>` : ''}</div>
        <svg viewBox="0 0 40 70" width="44" height="77"><circle cx="20" cy="9" r="7" fill="none" stroke="#D4F56A" stroke-width="3"/>
          <path d="M20 16v26M20 42l-9 24M20 42l9 24M6 22l14 4 14-4" fill="none" stroke="#D4F56A" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </div>
    </section>`;
}

// ---------- łyżwy: dzień ----------
const kmTxt = (m, src) => (m >= 100 ? `${src === 'def' || src === 'learn' ? '~' : ''}${fmtNum(m / 1000, m >= 10000 ? 1 : 2)} km` : '– km');
const kmhTxt = (v, src) => (v ? `${src === 'def' || src === 'learn' ? '~' : ''}${Math.round(v)} km/h` : '–');

function skateDay(k, today) {
  const b = k.best;
  return `<section class="card day">
        <div class="day-main">
          <span class="h">${today ? 'Dziś na lodzie' : 'Na lodzie'}</span>
          <div class="day-nums">
            <span style="color:#8EC9F5">${k.st} ${plural(k.st, ['krok', 'kroki', 'kroków'])}</span>
            <span style="color:#D4F56A">${kmTxt(k.dist, k.src)}</span>
            <span style="color:#FF6F6F">${fmtDur(k.dur)}</span>
          </div>
          <span class="dim">${k.count} ${plural(k.count, ['jazda', 'jazdy', 'jazd'])} · średnio ${kmhTxt(k.vavg, k.src)} · prędkość ${SRC_TXT[k.src] || ''}</span>
        </div>
        ${ch.bigRing(String(k.laps), k.laps ? 1 : 0, '#8EC9F5', 'kółka')}
      </section>
      <div class="grid2">
        <section class="card center" ${b ? `data-act="open-sk" data-key="${esc(k.ses[b.ses - 1].key)}"` : ''}>
          <span class="h small left">Najszybsze kółko</span>
          <span class="big">${b ? fmtDur(b.dur) : '–'}</span>
          <span class="dim">${b ? `${kmhTxt(b.v, settings.skLap ? 'lap' : k.src)} · jazda ${b.ses}` : `${k.laps} ${plural(k.laps, ['kółko', 'kółka', 'kółek'])}`}</span>
        </section>
        <section class="card center">
          <span class="h small left">Prędkość max</span>
          <span class="big">${kmhTxt(k.vmax, k.src)}</span>
          <span class="dim">${k.cadmax ? `${k.cadmax} kroków/min` : '–'}${k.falls ? ` · ${k.falls} ${plural(k.falls, ['upadek', 'upadki', 'upadków'])}` : ''}</span>
        </section>
      </div>
      <div class="grid3">
        <div class="card stat"><small>sprinty</small><b>${k.spr || 0}</b></div>
        <div class="card stat"><small>zwroty L / P</small><b>${k.tl} / ${k.tr}</b></div>
        <div class="card stat"><small>w ruchu</small><b>${fmtDur(k.mv)}</b></div>
      </div>
      <section class="card list">
        <span class="h">Jazdy na łyżwach</span>
        ${k.ses.slice().reverse().map((x) => `<button class="run-row" data-act="open-sk" data-key="${esc(x.key)}">
          <span class="no">${x.no}</span>
          <span class="rr"><b>${fmtClock(x.tsr)} · ${fmtDur(x.dur)}</b><small>${x.st} ${plural(x.st, ['krok', 'kroki', 'kroków'])} · ${x.laps.length} ${plural(x.laps.length, ['kółko', 'kółka', 'kółek'])}${x.vavg ? ` · ${kmhTxt(x.vavg, x.src)}` : ''}</small></span>
          <span class="tags"><i style="color:#8EC9F5">${x.cad || 0}/min</i></span>
        </button>`).join('')}
      </section>`;
}

// ---------- widok: Jazda na łyżwach ----------
function skateView() {
  const k = S.sk;
  if (!k || !k.count) {
    return `<header class="top"><div><span class="sub">${esc(S.day)}</span><h1>Jazda</h1></div></header>
      <section class="card empty"><b>Jeszcze nie ma jazd na łyżwach</b><p>Raport pojawi się, gdy zejdziesz z lodu (po ok. 45 s bez kroków).</p></section>`;
  }
  const s = k.ses.find((x) => x.key === S.skKey) || k.ses[k.ses.length - 1];
  S.skKey = s.key;
  const prev = k.ses[s.no - 2];
  const next = k.ses[s.no];
  const best = s.best ? s.best.dur : 0;
  const lapV = settings.skLap ? 'lap' : s.src;
  return `<header class="top">
      <div class="top-l">
        <button class="sq" data-act="go" data-view="day" aria-label="Wróć do dnia"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg></button>
        <div><span class="sub">${fmtClock(s.tsr)} · łyżwy</span><h1>Jazda ${s.no}</h1></div>
      </div>
      <div class="navpair">
        <button class="sq" data-act="sk-step" data-key="${prev ? esc(prev.key) : ''}" ${prev ? '' : 'disabled'} aria-label="Poprzednia jazda"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg></button>
        <button class="sq" data-act="sk-step" data-key="${next ? esc(next.key) : ''}" ${next ? '' : 'disabled'} aria-label="Następna jazda"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 6l6 6-6 6"/></svg></button>
      </div>
    </header>
    <section class="card hero">
      ${ch.bigRing(String(s.laps.length), s.laps.length ? 1 : 0, '#8EC9F5', 'kółka')}
      <div class="col">
        <span class="huge">${s.st}</span>
        <span class="dim2">${plural(s.st, ['krok', 'kroki', 'kroków'])} · ${s.laps.length} ${plural(s.laps.length, ['kółko', 'kółka', 'kółek'])}</span>
        <span class="dim">średnio ${s.cad || 0} kroków/min w ruchu</span>
      </div>
    </section>
    <section class="card">
      <span class="h">Kroki na minutę</span>
      ${ch.cadChart(s)}
    </section>
    <div class="grid3">
      <div class="card stat"><small>czas</small><b>${fmtDur(s.dur)}</b></div>
      <div class="card stat"><small>w ruchu</small><b>${fmtDur(s.mv)}</b></div>
      <div class="card stat"><small>dystans</small><b>${kmTxt(s.dist, s.src)}</b></div>
      <div class="card stat"><small>v śr.</small><b>${kmhTxt(s.vavg, s.src)}</b></div>
      <div class="card stat"><small>v max</small><b>${kmhTxt(s.vmax, s.src)}</b></div>
      <div class="card stat"><small>max/min</small><b>${s.cadmax || '–'}</b></div>
      <div class="card stat"><small>sprinty</small><b>${s.spr || 0}${s.sprs ? ` · ${Math.round(s.sprs)} s` : ''}</b></div>
      <div class="card stat"><small>zwroty L / P</small><b>${s.tl || 0} / ${s.tr || 0}</b></div>
      <div class="card stat"><small>upadki</small><b>${s.falls || 0}</b></div>
    </div>
    <p class="dim">Prędkość ${SRC_TXT[s.src] || ''}: krok ok. ${fmtNum(s.stride, 1)} m.${s.src === 'def' ? ' Podaj długość kółka w Ustawieniach, a apka policzy ją dokładniej.' : ''}</p>
    ${s.laps.length ? `<section class="card list">
      <span class="h">Kółka</span>
      ${s.laps.map((x) => `<div class="lap-row${x.dur === best ? ' best' : ''}">
        <span class="no">${x.no}</span>
        <span class="rr"><b>${fmtDur(x.dur)}${x.d < 0 ? ' ↻' : ''}</b><small>${x.st} ${plural(x.st, ['krok', 'kroki', 'kroków'])} · ${kmhTxt(x.v, lapV)}</small></span>
        <span class="lapbar"><i style="width:${Math.round((100 * best) / x.dur)}%"></i></span>
      </div>`).join('')}
    </section>` : ''}
    <section class="card tip"><span class="h">Wskazówka</span><p>${esc(skateTip(s))}</p></section>
    <div class="btns end">${S.delSk === s.key
      ? `<span class="dim">Usunąć jazdę ${s.no}?</span><button class="btn red" data-act="sk-del-yes">Usuń</button><button class="btn ghost" data-act="sk-del-no">Nie</button>`
      : '<button class="btn small ghost" data-act="sk-del">Usuń tę jazdę…</button>'}</div>`;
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
  const gpsOnly = isImported(r);
  const on3d = r.dist > 50 ? '<button class="btn wide" data-act="run-3d">Pokaż zjazd na górze 3D</button>' : '';
  const body = gpsOnly ? `<section class="card imp">
      <span class="h">${r.phone ? 'Zjazd z telefonu' : 'Zjazd z samego GPS'}</span>
      <div class="imp-big"><span class="huge">${r.vmax ? Math.round(r.vmax) : '–'}</span><span class="dim2">km/h max</span></div>
      <p class="dim">${r.src === 'gps' ? 'Wycięty ze śladu GPS telefonu' : `Z pliku ${esc(r.file || 'GPX')}`}. ${r.phone
        ? 'Skręty i przeciążenia z czujników telefonu w kieszeni: skręt to obrót ciała, a g to szczyt z pół sekundy. Kąty krawędzi mierzy tylko Snow na desce.'
        : 'Kąty krawędzi, skręty, przeciążenia i skoki mierzy tylko Snow na desce, więc ich tu nie ma.'}</p>
    </section>
    ${r.phone ? `<div class="grid3">
      <div class="card stat"><small>skręty</small><b>${r.turns || 0}</b></div>
      <div class="card stat"><small>palce · pięta</small><b><span style="color:#8EC9F5">${r.toe || 0}</span> · <span style="color:#FF6F6F">${r.heel || 0}</span></b></div>
      <div class="card stat"><small>rytm</small><b>${r.turns && r.dur ? Math.round(r.turns / r.dur * 60) + '/min' : '–'}</b></div>
    </div>
    ${r.g1 && r.g1.length ? `<section class="card"><div class="row-between"><span class="h">Przeciążenia (telefon)</span><b>${fmtNum(r.gmax, 1)} g</b></div>${ch.runChart(r, 'g')}</section>` : ''}` : ''}
    <div class="grid3">
      <div class="card stat"><small>czas</small><b>${fmtDur(r.dur)}</b></div>
      <div class="card stat"><small>dystans</small><b>${r.dist > 50 ? fmtNum(r.dist / 1000, 2) + ' km' : '–'}</b></div>
      <div class="card stat"><small>w pionie</small><b>${r.drop ? Math.round(r.drop) + ' m' : '–'}</b></div>
      <div class="card stat"><small>średnio</small><b>${r.dist > 50 && r.dur ? Math.round(r.dist / r.dur * 3.6) + ' km/h' : '–'}</b></div>
      <div class="card stat"><small>nachylenie</small><b>${r.drop && r.dist > 50 ? Math.round(Math.atan2(r.drop, r.dist) * 180 / Math.PI) + '°' : '–'}</b></div>
      <div class="card stat"><small>start</small><b>${fmtClock(r.tsr)}</b></div>
    </div>
    ${on3d}
    ${routeSection(r)}` : null;
  return `<header class="top">
      <div class="top-l">
        <button class="sq" data-act="go" data-view="day" aria-label="Wróć do dnia"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg></button>
        <div><span class="sub">${fmtClock(r.tsr)} · ${gpsOnly ? (r.phone ? 'z telefonu' : 'tylko GPS') : `${r.turns} ${plural(r.turns, ['skręt', 'skręty', 'skrętów'])}`}</span><h1>Zjazd ${r.no}</h1></div>
      </div>
      <div class="navpair">
        <button class="sq" data-act="run-step" data-key="${prev ? prev.key : ''}" ${prev ? '' : 'disabled'} aria-label="Poprzedni zjazd"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg></button>
        <button class="sq" data-act="run-step" data-key="${next ? next.key : ''}" ${next ? '' : 'disabled'} aria-label="Następny zjazd"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 6l6 6-6 6"/></svg></button>
      </div>
    </header>
    ${body !== null ? body : `<section class="card hero">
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
    ${on3d}
    ${routeSection(r)}
    <section class="card tip"><span class="h">Wskazówka</span><p>${esc(runTip(r))}</p></section>`}
    <div class="btns end">${S.delRun === r.key
      ? `<span class="dim">Usunąć zjazd ${r.no} razem z jego skokami?</span><button class="btn red" data-act="run-del-yes">Usuń</button><button class="btn ghost" data-act="run-del-no">Nie</button>`
      : '<button class="btn small ghost" data-act="run-del">Usuń ten zjazd…</button>'}</div>`;
}

// ---------- trasa zjazdu: czas, miejsce, porównanie ----------
function routeSection(r) {
  const rt = rdb.routeOf(r.key);
  if (!rt) {
    return `<section class="card"><span class="h">Trasa</span><p class="dim">${settings.gps
      ? 'Ten zjazd nie ma czasu na trasie: to tylko jej kawałek (przerwany w połowie, dziura w GPS), jest za krótki albo GPS był za słaby.'
      : 'Trasy i rekordy liczą się ze śladu GPS. Włącz „Trasa GPS” w Ustawieniach.'}</p></section>`;
  }
  const me = rt.runs.find((x) => x.key === r.key);
  const n = rt.runs.length;
  const place = rdb.rank(rt, r.key);
  const isBest = rt.best && rt.best.key === r.key;
  // z kim porównać: domyślnie rekord, a jeśli to rekord - drugi najlepszy; albo poprzedni przejazd
  const sorted = rt.runs.slice().sort((a, b) => a.time - b.time);
  const before = rt.runs.filter((x) => x.tsr < r.tsr).sort((a, b) => b.tsr - a.tsr)[0];
  const opts = [];
  if (!isBest && rt.best) opts.push(['best', 'rekord', rt.runs.find((x) => x.key === rt.best.key)]);
  if (isBest && sorted[1]) opts.push(['second', 'drugi wynik', sorted[1]]);
  if (before) opts.push(['prev', 'poprzedni', before]);
  const sel = opts.find((o) => o[0] === S.cmpWith) || opts[0];
  const other = sel && sel[2];
  const cmp = other ? compare(me.tt, other.tt) : [];
  const end = cmp.length ? cmp[cmp.length - 1][1] : 0;
  return `<section class="card route">
      <div class="row-between"><span class="h">Trasa</span><button class="btn small ghost" data-act="routes">Wszystkie trasy</button></div>
      <div class="rt-head">
        <div><b class="rt-name" data-act="rt-rename" data-id="${esc(rt.id)}">${esc(rt.name)} ✎</b>
          <small class="dim">${fmtNum(rdb.routeLen(rt) / 1000, 2)} km · ${n} ${plural(n, ['przejazd', 'przejazdy', 'przejazdów'])}</small></div>
        <div class="rt-time"><span class="big">${fmtSec(me.time)}</span>
          <small class="${isBest ? 'ok' : 'dim'}">${isBest ? (n > 1 ? '★ rekord trasy' : 'pierwszy przejazd') : `${place}. miejsce · rekord ${fmtSec(rt.best.time)}`}</small></div>
      </div>
      ${other ? `<div class="row-between cmp-head"><span class="dim">Porównanie z:</span>
        <div class="seg">${opts.map((o) => `<button class="${o === sel ? 'on' : ''}" data-act="cmp" data-v="${o[0]}">${o[1]}</button>`).join('')}</div></div>
        ${ch.ghostChart(cmp, rdb.routeLen(rt))}
        <p class="dim">${end < 0 ? `Szybciej o ${fmtNum(-end, 1)} s` : end > 0 ? `Wolniej o ${fmtNum(end, 1)} s` : 'Równo'} niż ${sel[1]} (${fmtSec(other.time)}, ${esc(other.day.slice(8))}.${esc(other.day.slice(5, 7))}). Zielone to odcinki, na których zyskiwałeś.</p>` : ''}
    </section>`;
}

// ---------- import zjazdów nagranych samym telefonem ----------
function gpsCandidates() {   // zjazdy w śladzie GPS tego dnia, których jeszcze nie ma w apce
  if (!S.pts || S.pts.length < 30) return [];
  const have = S.sum ? S.sum.runs : [];
  return freshRuns(findRuns(S.pts.filter((p) => p.src !== 'gpx')), have);
}
// Zjazdy z samego GPS telefonu na bieżąco: gdy Snow ich nie łapie (w kieszeni, rozładowany, w domu).
// Zjazd dodajemy dopiero ponad 3,5 min po jego końcu, żeby krótki postój na stoku nie pociął go na dwa.
let autoBusy = false;
async function autoGpsRuns() {
  if (!settings.autoGps || !settings.gps || autoBusy) return;
  autoBusy = true;
  try {
    const day = dayKey(Date.now());
    const pts = (await store.gpsOfDay(day)).filter((p) => p.src !== 'gpx');
    if (pts.length < 60) return;
    const reps = (await store.reportsOfDay(day)).filter((r) => r.t === 'run');
    const runs = freshRuns(findRuns(pts).filter((r) => Date.now() - r.t1 > 210000), reps);
    if (!runs.length) return;
    await saveImported(runs, 'gps', null);
    if (S.day === day) await loadDay();
    const n = (S.day === day && S.sum) ? S.sum.count : reps.length + runs.length;
    const r = runs[runs.length - 1];
    log(`GPS: dodano ${runs.length} ${plural(runs.length, ['zjazd', 'zjazdy', 'zjazdów'])} z samego GPS`);
    toast(`Zjazd z GPS dodany: ${fmtDur(r.dur)}, ${Math.round(r.vmax)} km/h`);
    coach.say(`Zjazd ${n} z GPS. ${Math.round(r.dur / 60) ? Math.round(r.dur / 60) + ' minut, ' : ''}${fmtNum(r.dist / 1000, 1).replace('.', ',')} kilometra, maksymalnie ${Math.round(r.vmax)} na godzinę.${settings.roastCoach ? ' ' + roastRun({ vmax: r.vmax, tsr: r.t0 }, settings.roastHard) : ''}`);
    render();
  } finally { autoBusy = false; }
}

function importSheet() {
  document.querySelectorAll('.sheet').forEach((x) => x.remove());
  const n = gpsCandidates().length;
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-in"><b>Importuj zjazd</b>
    <p class="dim">Plik z apki, która nagrywała jazdę: phyphox (Excel albo CSV), GPX, KML, TCX (Slopes, Strava, zegarek…). Sam znajdę w nim zjazdy i pominę wyciągi i postoje. Z GPS będą prędkość, trasa, rekordy tras i widok na górze 3D. Kątów i skrętów nie będzie, to mierzy tylko Snow.</p>
    <label class="btn lime fpick-btn" id="impPick">Wybierz plik<input type="file" id="impFile"></label>
    ${n ? `<button class="btn" data-act="imp-gps">Ze śladu GPS z tego dnia: ${n} ${plural(n, ['zjazd', 'zjazdy', 'zjazdów'])}</button>` : ''}
    <div class="btns"><button class="btn ghost" data-act="imp-close">Anuluj</button></div></div>`;
  document.body.appendChild(box);
}
function impBusy(on) {
  const b = $('#impPick');
  if (b) { b.classList.toggle('busy', on); b.firstChild.textContent = on ? 'Czytam plik…' : 'Wybierz plik'; }
}
async function saveImported(runs, src, name, imu) {
  const days = new Set();
  const stance = store.getSetting('stance', 'regular');
  for (const r of runs) {
    const st = imu ? imuStats(imu, r.t0, r.t1, stance) : null;   // czujniki telefonu (np. phyphox): skręty i przeciążenia
    const rep = await store.putReport({ ...runReport(r, src, name), ...(st || {}), phone: !!st, rx: Date.now() });
    days.add(rep.day);
  }
  await rdb.rebuild(true);   // trasy i rekordy od nowa: import mógł dodać dłuższy przejazd albo starsze dni
  return [...days].sort();
}
async function importFile(file) {
  impBusy(true);
  const { pts, approx, imu } = await parseFile(file.name, await file.arrayBuffer(), file.lastModified);
  const runs = findRuns(pts);
  if (!runs.length) {
    const d = describe(pts);
    log('Import bez zjazdów: ' + d);
    throw new Error(`nie znalazłem zjazdu. W pliku: ${d}.`);
  }
  const d0 = dayKey(runs[0].t0);
  const d1 = dayKey(runs[runs.length - 1].t0);
  let have = [];
  for (const d of new Set([d0, d1])) have = have.concat(await store.reportsOfDay(d));
  // wcześniej zaimportowane zjazdy z tego samego czasu zastępujemy nowymi (np. lepiej pocięte po poprawce)
  const old = have.filter((e) => e.t === 'run' && e.src === 'gpx' && runs.some((r) => Math.min(e.tsr + (e.dur || 0) * 1000, r.t1) > Math.max(e.tsr, r.t0)));
  if (old.length) {
    await store.deleteReports(old.map((e) => e.key));
    rdb.removeRuns(old.map((e) => e.key));
    have = have.filter((e) => !old.includes(e));
  }
  const fresh = freshRuns(runs, have);
  if (!fresh.length) { impBusy(false); toast('Te zjazdy już są w apce.'); return; }
  // punkty GPS tylko z samych zjazdów; gdzie telefon nagrywał już sam, zostaje jego ślad
  const add = [];
  for (const r of fresh) {
    const own = (await store.gpsRange(r.t0 - 10000, r.t1 + 10000)).filter((p) => p.src !== 'gpx');
    if (own.length > r.dur * 0.3) continue;
    for (const p of pts) if (p.t >= r.t0 - 5000 && p.t <= r.t1 + 5000) add.push({ t: p.t, lat: p.lat, lon: p.lon, alt: p.alt, spd: p.spd, src: 'gpx' });
  }
  await store.addGps(add);
  const days = await saveImported(fresh, 'gpx', file.name, imu);
  document.querySelectorAll('.sheet').forEach((x) => x.remove());
  S.day = days[days.length - 1];
  await loadDay();
  const n = fresh.length;
  log(`Import ${file.name}: ${n} ${plural(n, ['zjazd', 'zjazdy', 'zjazdów'])} (${days.join(', ')})`);
  toast(`${old.length ? 'Zaimportowano od nowa: ' : 'Dodano '}${n} ${plural(n, ['zjazd', 'zjazdy', 'zjazdów'])}${runs.length > n ? `, ${runs.length - n} już było` : ''}${approx ? '. Godziny przybliżone: w pliku nie było czasu startu, liczę od zapisu pliku' : ''}`);
  go('day');
}
async function importFromGps() {
  const runs = gpsCandidates();
  document.querySelectorAll('.sheet').forEach((x) => x.remove());
  if (!runs.length) return;
  await saveImported(runs, 'gps', null);
  await loadDay();
  toast(`Dodano ${runs.length} ${plural(runs.length, ['zjazd', 'zjazdy', 'zjazdów'])} ze śladu GPS`);
  go('day');
}

function routesView() {
  const rs = rdb.routes().slice().sort((a, b) => b.runs.length - a.runs.length);
  const open = rs.find((x) => x.id === S.routeId);
  const head = `<header class="top"><div class="top-l">
        <button class="sq" data-act="${open ? 'route-close' : 'go'}" data-view="run" aria-label="Wróć"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg></button>
        <div><span class="sub">${open ? 'trasa' : 'ze śladu GPS'}</span><h1>${open ? esc(open.name) : 'Trasy i rekordy'}</h1></div></div></header>`;
  if (!rs.length) return head + '<section class="card empty"><b>Jeszcze nie ma tras</b><p>Trasa powstaje z pierwszego zjazdu z dobrym GPS (od 250 m). Każdy kolejny przejazd tą samą drogą trafia do niej i walczy o rekord.</p></section>';
  if (open) {
    const runs = open.runs.slice().sort((a, b) => a.time - b.time);
    return head + `<section class="card list">
      <div class="row-between"><span class="h">${fmtNum(rdb.routeLen(open) / 1000, 2)} km · ${runs.length} ${plural(runs.length, ['przejazd', 'przejazdy', 'przejazdów'])}</span>
        <button class="btn small ghost" data-act="rt-rename" data-id="${esc(open.id)}">Zmień nazwę</button></div>
      ${runs.map((x, i) => `<button class="run-row" data-act="open-route-run" data-key="${esc(x.key)}" data-day="${esc(x.day)}">
        <span class="no">${i + 1}</span>
        <span class="rr"><b>${fmtSec(x.time)}${i === 0 ? ' ★' : ''}</b><small>${esc(x.day.slice(8))}.${esc(x.day.slice(5, 7))} · ${fmtClock(x.tsr)}</small></span>
        <span class="tags"><i style="color:${i ? '#FF6F6F' : '#D4F56A'}">${i ? '+' + fmtNum(x.time - runs[0].time, 1) + ' s' : 'rekord'}</i></span>
      </button>`).join('')}</section>`;
  }
  return head + `<section class="card list">${rs.map((x) => `<button class="run-row" data-act="route-open" data-id="${esc(x.id)}">
      <span class="no">${x.runs.length}</span>
      <span class="rr"><b>${esc(x.name)}</b><small>${fmtNum(rdb.routeLen(x) / 1000, 2)} km · ostatnio ${esc(x.runs[x.runs.length - 1].day.slice(8))}.${esc(x.runs[x.runs.length - 1].day.slice(5, 7))}</small></span>
      <span class="tags"><i style="color:#D4F56A">${x.best ? fmtSec(x.best.time) : '–'}</i></span>
    </button>`).join('')}</section>`;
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

// ---------- ustawienia: sport i łyżwy ----------
function sportCard(on) {
  const h = S.hello, old = h && !('mode' in h), dis = on && !old ? '' : 'disabled';
  return `<section class="card set"><span class="h">Sport</span>
      <div class="seg2 mini2s"><button class="${S.mode === 'snow' ? 'on' : ''}" data-act="mode" data-v="snow" ${dis}>Deska</button><button class="${S.mode === 'skate' ? 'on' : ''}" data-act="mode" data-v="skate" ${dis}>Łyżwy</button></div>
      <p class="dim">${S.mode === 'skate' ? 'Snow w kieszeni spodni, ułożony byle jak. Liczy kroki, kółka, sprinty, ostre zwroty i upadki.' : 'Snow na desce: skręty, krawędzie, skoki i wywrotki.'}</p>
      ${old ? '<p class="dim">Łyżwy potrzebują firmware 0.8: wgraj go w karcie Firmware Snowa.</p>' : !on ? '<p class="dim">Połącz Snow, żeby zmienić sport.</p>' : ''}
    </section>`;
}

function skateCard(on) {
  const P = [[0, 'Nie wiem'], [140, '60×30 m'], [85, '40×20 m']], lap = settings.skLap || 0;
  const c = store.getSetting('skStride', null);
  const dis = on ? '' : 'disabled';
  return `<section class="card set"><span class="h">Łyżwy</span>
      <span class="h2">Długość kółka</span>
      <div class="seg2 tri">${P.map(([v, l]) => `<button class="${lap === v ? 'on' : ''}" data-act="sk-lap" data-v="${v}">${l}</button>`).join('')}</div>
      <div class="findrow"><input type="number" id="skLapM" inputmode="numeric" min="0" max="1000" step="1" value="${lap || ''}" placeholder="np. 140"><span class="dim">m na kółko</span><button class="btn" data-act="sk-lap-set">Zapisz</button></div>
      <p class="dim">Snow sam liczy kółka, ale nie wie, jak długie. Znając długość, apka liczy prędkość z czasu kółka (hokejowe 60×30 m to ok. 140 m przy jeździe 4 m od band). Pod chmurką pomaga też GPS.</p>
      <div class="kv"><span>Długość kroku</span><b>${c ? `${fmtNum(c.L, 1)} m (z poprzednich jazd)` : `ok. ${fmtNum(SK_STRIDE, 1)} m (szacunek)`}</b></div>
      <span class="h2">Żyroskop</span>
      <p class="dim">Kółka liczą się z obrotu, więc dryf żyroskopu je psuje. Przed wejściem na lód połóż Snow na 3 s na ławce i dotknij. Snow odświeża go też sam, gdy chwilę leży bez ruchu.</p>
      <div class="btns"><button class="btn" data-act="cal-gyro" ${dis}>${S.cal.busy === 'gyro' ? 'Nie ruszaj…' : 'Kalibruj żyroskop'}</button>${S.cal.gyro ? '<span class="dim">✓ skalibrowany</span>' : ''}</div>
      <label class="sw"><span><b>Czas każdego kółka</b><small>Trener czyta go w słuchawkach.</small></span><input type="checkbox" data-act="coach-laps" ${settings.coachLaps ? 'checked' : ''}></label>
    </section>`;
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
      <div class="kv"><span>Stan</span><b>${esc(S.finding ? 'szukam…' : S.sleep === 'waking' ? 'budzę…' : S.sleep ? 'śpi' : stTxt)}</b></div>
      ${h ? `<div class="kv"><span>Firmware</span><b>${esc(h.v)} · włączenie ${h.boot} · raportów ${h.seq}</b></div>` : ''}
      ${S.status ? `<div class="kv"><span>Pamięć</span><b>ok. ${S.status.free_min} min surowych danych</b></div>` : ''}
      ${L && L.bat != null ? `<div class="kv"><span>Bateria</span><b>${L.bat}%</b></div>` : ''}
      ${S.finding ? `<p class="dim">Szukam Snowa: <b id="findT">${fmtDur(S.finding.t / 1000)}</b> z ${fmtDur(S.finding.max / 1000)}. Jeśli śpi, odezwie się przy najbliższym nasłuchu: co 20 s, po godzinie snu co minutę, po dobie co 5 min. Przycisk RESET na urządzeniu budzi go od razu.</p>` : ''}
      <div class="btns">
        ${S.finding ? '<button class="btn ghost" data-act="find-stop">Przerwij</button>'
          : link.deviceId ? `<button class="btn" data-act="pair">Zmień urządzenie</button>${S.forgetAsk ? '' : '<button class="btn ghost" data-act="forget">Zapomnij</button>'}`
          : '<button class="btn lime" data-act="find">Dodaj Snow</button>'}
        ${on ? '<button class="btn ghost" data-act="cmd" data-cmd="status">Odśwież stan</button>' : ''}
      </div>
      ${S.forgetAsk ? `<div class="danger"><p>${S.sleep ? 'Snow śpi. Po zapomnieniu apka znajdzie go znowu dopiero, gdy się obudzi (najszybciej: RESET). ' : ''}Zapomnieć Snowa?</p>
        <div class="btns"><button class="btn red" data-act="forget-yes">Tak, zapomnij</button><button class="btn ghost" data-act="forget-no">Nie</button></div></div>` : ''}
      ${!link.deviceId ? '' : S.sleep === 'waking' ? '<div class="btns"><button class="btn" disabled>Budzę…</button></div>'
        : S.sleep ? `<p class="dim">Śpi i co ${S.sleepEvery < 60 ? S.sleepEvery + ' s' : Math.round(S.sleepEvery / 60) + ' min'} na chwilę nasłuchuje apki. Przycisk RESET na urządzeniu budzi go od razu.</p><div class="btns"><button class="btn lime" data-act="snow-wake">Obudź</button></div>`
        : on ? '<p class="dim">Uśpiony Snow prawie nie zużywa baterii. Sam też zaśnie po 30 min leżenia bez apki.</p><div class="btns"><button class="btn" data-act="snow-sleep">Uśpij</button></div>' : ''}
    </section>
    ${sportCard(on)}
    ${fwCard()}
    ${S.mode === 'skate' ? skateCard(on) : calCard(on)}
    <section class="card set">
      <span class="h">${S.mode === 'skate' ? 'Jazda ręcznie' : 'Zjazd ręcznie'}</span>
      <p class="dim">${S.mode === 'skate' ? 'Normalnie Snow sam zaczyna jazdę po kilku krokach i kończy ją po ok. 45 s bez kroków. Tutaj możesz to wymusić.' : 'Normalnie Snow sam wykrywa początek i koniec zjazdu. Tutaj możesz go wymusić.'}</p>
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
      <label class="sw"><span><b>Zjazdy z samego GPS</b><small>Gdy Snow ich nie łapie (np. w kieszeni), apka sama wycina zjazdy z trasy GPS, kilka minut po każdym.</small></span><input type="checkbox" data-act="autoGps" ${settings.autoGps ? 'checked' : ''}></label>
      <label class="sw"><span><b>Obelgi dnia</b><small>Snow analizuje, co zjebałeś, i cię bluzga. Karta na ekranie dnia.</small></span><input type="checkbox" data-act="roast" ${settings.roast ? 'checked' : ''}></label>
      <label class="sw"><span><b>Bez cenzury</b><small>Wyłączone: ta sama złośliwość, bez przekleństw.</small></span><input type="checkbox" data-act="roastHard" ${settings.roastHard ? 'checked' : ''}></label>
      <label class="sw"><span><b>Trener też bluzga</b><small>Po każdym zjeździe w słuchawkach jedna obelga.</small></span><input type="checkbox" data-act="roastCoach" ${settings.roastCoach ? 'checked' : ''}></label>
      <div class="findrow"><span class="dim">Twoja waga</span><input type="number" id="kgIn" inputmode="numeric" min="25" max="200" value="${settings.kg || ''}" placeholder="70"><span class="dim">kg</span><button class="btn" data-act="kg-set">Zapisz</button></div>
      <p class="dim">Do karty „Max przeciążenie”: ile musiałoby na tobie stać, żeby nogi czuły to samo.</p>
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
  if (S.view === 'run' && S.mode === 'skate' && S.sk && S.sk.count) S.view = 'skate';
  v.innerHTML = S.view === 'run' ? runView() : S.view === 'routes' ? routesView() : S.view === 'skate' ? skateView() : S.view === 'settings' ? settingsView() : S.view === 'map' ? mapa.view(snowChip()) : dayView();
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === S.view || (b.dataset.view === 'run' && (S.view === 'skate' || S.view === 'routes'))));
  const tl = document.querySelector('.tabs button[data-view="run"] span');
  if (tl) tl.textContent = S.mode === 'skate' ? 'Jazda' : 'Zjazd';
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
  if (a === 'open-sk') { S.skKey = el.dataset.key; return go('skate'); }
  if (a === 'routes') { S.routeId = null; return go('routes'); }
  if (a === 'run-3d') {
    const r = S.sum && S.sum.runs.find((x) => x.key === S.runKey);
    if (!r) return undefined;
    const pts = (S.pts || []).filter((p) => p.t >= r.tsr && p.t <= r.tsr + (r.dur || 0) * 1000);
    const m = await mapa.mountainAt(pts);
    if (!m) { toast('Nie masz jeszcze góry, na której leży ten zjazd. Dodaj ją w zakładce Mapa: Importuj górę.'); return undefined; }
    mapa.open3d(m.id, r.key);
    return undefined;
  }
  if (a === 'imp-open') return importSheet();
  if (a === 'roast-more') { S.roastRoll = (S.roastRoll || 0) + 1; render(); return undefined; }
  if (a === 'roast-say') { coach.say(roastDay(S.sum, S.day, S.roastRoll || 0, settings.roastHard).join(' '), true); return undefined; }
  if (a === 'imp-close') { document.querySelectorAll('.sheet').forEach((x) => x.remove()); return undefined; }
  if (a === 'imp-gps') return importFromGps();
  if (a === 'route-open') { S.routeId = el.dataset.id; return render(); }
  if (a === 'route-close') { S.routeId = null; return render(); }
  if (a === 'cmp') { S.cmpWith = el.dataset.v; return render(); }
  if (a === 'rt-rename') {
    S.renaming = el.dataset.id;
    const r = rdb.routes().find((x) => x.id === S.renaming);
    const box = document.createElement('div');
    box.className = 'sheet';
    box.innerHTML = `<div class="sheet-in"><b>Nazwa trasy</b><input id="rtName" type="text" maxlength="40" value="${esc(r ? r.name : '')}">
      <div class="btns"><button class="btn lime" data-act="rt-name-ok">Zapisz</button><button class="btn ghost" data-act="rt-name-no">Anuluj</button></div></div>`;
    document.body.appendChild(box);
    setTimeout(() => { const i = $('#rtName'); if (i) { i.focus(); i.select(); } }, 50);
    return undefined;
  }
  if (a === 'rt-name-ok' || a === 'rt-name-no') {
    const v = ($('#rtName') || {}).value;
    if (a === 'rt-name-ok' && v && v.trim()) rdb.rename(S.renaming, v.trim());
    document.querySelectorAll('.sheet').forEach((x) => x.remove());
    return render();
  }
  if (a === 'open-route-run') {
    S.day = el.dataset.day; S.runKey = el.dataset.key; S.routeId = null;
    await loadDay();
    return go('run');
  }
  if (a === 'sk-step') { if (el.dataset.key) S.skKey = el.dataset.key; return render(); }
  if (a === 'sk-del') { S.delSk = S.skKey; return render(); }
  if (a === 'sk-del-no') { S.delSk = null; return render(); }
  if (a === 'sk-del-yes') {
    const k0 = S.sk, x = k0 && k0.ses.find((y) => y.key === S.delSk); S.delSk = null;
    if (!x) return render();
    await store.deleteReports([x.key]);
    const i = k0.ses.indexOf(x), nb = k0.ses[i + 1] || k0.ses[i - 1];
    await loadDay();
    log(`Usunięto jazdę ${x.no}`); toast(`Usunięto jazdę ${x.no}`);
    if (nb) { S.skKey = nb.key; return render(); }
    return go('day');
  }
  if (a === 'mode') {
    if (!(await link.send('mode ' + el.dataset.v))) return toast('Snow nie jest połączony');
    return;
  }
  if (a === 'sk-lap' || a === 'sk-lap-set') {
    const v = a === 'sk-lap' ? Number(el.dataset.v) : Number(($('#skLapM') || {}).value || 0);
    if (!Number.isFinite(v) || v < 0 || v > 1000 || (v > 0 && v < 30)) return toast('Podaj od 30 do 1000 m (albo 0, jeśli nie wiesz)');
    settings.skLap = Math.round(v);
    store.setSetting('skLap', settings.skLap);
    await loadDay();
    toast(settings.skLap ? `Kółko: ${settings.skLap} m` : 'Długość kółka: nie wiem (prędkość z kroków)');
    return render();
  }
  if (a === 'cal-gyro') {
    if (!(await link.send('cal gyro'))) return toast('Snow nie jest połączony');
    S.cal.busy = 'gyro'; render();
    setTimeout(() => { if (S.cal.busy === 'gyro') { S.cal.busy = null; render(); } }, 10000);
    return;
  }
  if (a === 'run-del') { S.delRun = S.runKey; return render(); }
  if (a === 'run-del-no') { S.delRun = null; return render(); }
  if (a === 'run-del-yes') {
    const s0 = S.sum, r = s0 && s0.runs.find((x) => x.key === S.delRun); S.delRun = null;
    if (!r) return render();
    const t0 = r.tsr - 5000, t1 = r.tsr + (r.dur || 0) * 1000 + 5000;
    const extra = (await store.reportsOfDay(S.day)).filter((x) => (x.t === 'jump' || x.t === 'crash') && x.tsr >= t0 && x.tsr <= t1).map((x) => x.key);
    await store.deleteReports([r.key, ...extra]);
    rdb.removeRuns([r.key]);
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
  if (a === 'forget') { S.forgetAsk = true; return render(); }
  if (a === 'forget-no') { S.forgetAsk = false; return render(); }
  if (a === 'forget-yes') {
    S.forgetAsk = false;
    await link.forget();
    store.setSetting('deviceId', null);
    S.wantWake = false;
    setSleep(null);
    return render();
  }
  if (a === 'find') return doFind();
  if (a === 'find-stop') { if (link.cancelFind) link.cancelFind(); return undefined; }
  if (a === 'cmd') {
    const ok = await link.send(el.dataset.cmd);
    if (!ok) toast('Snow nie jest połączony');
    return;
  }
  if (a === 'kg-set') {
    const v = Math.round(Number(($('#kgIn') || {}).value || 0));
    if (!(v >= 25 && v <= 200)) return toast('Podaj wagę od 25 do 200 kg');
    settings.kg = v;
    store.setSetting('kg', v);
    return toast(`Waga: ${v} kg`);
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
  if (a === 'roast' || a === 'roastHard' || a === 'roastCoach' || a === 'autoGps') {
    settings[a] = el.checked;
    store.setSetting(a, el.checked);
    render();
  }
  if (a === 'coach-laps') {
    settings.coachLaps = el.checked;
    store.setSetting('coachLaps', settings.coachLaps);
  }
}

// Dodaj Snow: szukamy sami i czekamy też na śpiącego (nasłuchuje 2,5 s co 20 s - 5 min)
async function doFind() {
  if (!hasBle()) return toast('Bluetooth działa tylko w apce na telefonie');
  if (S.finding) return undefined;
  const max = 320 * 1000;      // śpi ponad dobę: nasłuchuje co 5 min
  S.finding = { t: 0, max };
  render();
  const dev = await link.find(max, (t) => {
    if (!S.finding) return;
    S.finding.t = t;
    const el = $('#findT');
    if (el) el.textContent = fmtDur(t / 1000);
  });
  S.finding = null;
  if (dev === 'picker') return doPair();
  if (!dev) {
    if (link.state === 'btoff') toast('Włącz Bluetooth');
    else toast('Nie znalazłem Snowa. Wciśnij RESET na urządzeniu i spróbuj jeszcze raz.');
    return render();
  }
  S.wantWake = true;          // jeśli śpi, od razu go budzimy
  link.fast = true;           // trafić w jego krótkie okienko
  store.setSetting('deviceId', dev.deviceId);
  toast('Znalazłem Snow, łączę…');
  render();
  await link.use(dev.deviceId);
  render();
  return undefined;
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
        if (/INSTALL_FAILED|not allowed/i.test(e.message)) {   // zwykle Play Protect: cicha instalacja zablokowana
          updating = false;
          render();
          const t2 = $('#updText');
          if (t2) t2.innerHTML = `Android nie pozwolił zainstalować w tle (${esc(e.message.split(':')[0])}). Pobierz Snow.apk ze strony wydania i zainstaluj ręcznie; dane w apce zostaną. <a href="${RELEASE_PAGE}" target="_blank" rel="noopener">Strona wydania</a>`;
        } else if (t) t.textContent = e.message;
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
    if (el.id === 'impFile' && el.files && el.files[0]) importFile(el.files[0]).catch((e) => { impBusy(false); toast('Import: ' + (e.message || e)); });
  });
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.view;
    // druga zakładka: zjazd na desce albo jazda na łyżwach (zależnie od sportu i tego, co jest w dniu)
    if (v === 'run' && (S.mode === 'skate' ? (S.sk && S.sk.count) || !(S.sum && S.sum.count) : !(S.sum && S.sum.count) && S.sk && S.sk.count)) return go('skate');
    return go(v);
  }));
  markStarted();
  try {
    await loadDay();
  } catch (e) {
    log('Pamięć: ' + e.message);
  }
  render();
  rdb.rebuild().then((ch2) => { if (ch2) { log(`Trasy przeliczone: ${rdb.routes().length}`); render(); } }).catch((e) => log('Trasy: ' + e.message));
  setInterval(() => { autoGpsRuns().catch((e) => log('GPS zjazdy: ' + e.message)); }, 45000);
  let lastToday = dayKey(Date.now());
  setInterval(() => {
    const today = dayKey(Date.now());
    if (S.view === 'day') updateLive();
    // po północy przeskocz na nowy dzień, ale tylko jeśli oglądasz właśnie ten, który się skończył
    // (wcześniej przeskakiwało z każdego starego dnia bez zjazdów)
    if (today !== lastToday) {
      if (S.day === lastToday && S.view === 'day' && !S.sum?.count) {
        S.day = today;
        loadDay().then(render);
      }
      lastToday = today;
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
window.__snow = { S, link, onMessage, flashSnow, ghostStart, ghostPoint, render, go };   // do testów
void RELEASE_PAGE;
