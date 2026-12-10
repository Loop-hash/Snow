// Czysta logika apki Snow (bez DOM i wtyczek) — testowana w test/logic.test.mjs.

// ---------- składanie linii z paczek Bluetooth ----------
// Snow wysyła linie JSON zakończone "\n", pocięte na paczki po 20–180 bajtów.
// Polskie znaki mogą zostać przecięte w połowie, więc dekodujemy strumieniowo.
export class LineSplitter {
  constructor(onLine) {
    this.onLine = onLine;
    this.reset();
  }

  reset() {
    this.buf = '';
    this.dec = new TextDecoder();
  }

  push(bytes) {
    this.buf += this.dec.decode(bytes, { stream: true });
    let k;
    while ((k = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, k).trim();
      this.buf = this.buf.slice(k + 1);
      if (line) this.onLine(line);
    }
    if (this.buf.length > 300000) this.buf = ''; // śmieci bez końca linii
  }
}

export function parseLine(line) {
  try {
    const d = JSON.parse(line);
    return d && typeof d === 'object' && typeof d.t === 'string' ? d : null;
  } catch (e) {
    return null;
  }
}

// ---------- czas ----------
// Raport ma `ts` (czas rzeczywisty), jeśli Snow znał już czas z telefonu.
// Jeśli nie, przeliczamy z zegara Snow (`ms`) przez przesunięcie zapisane po "hello" z tego samego włączenia (`b`).
export function resolveTs(rep, bootOffsets, now = Date.now()) {
  if (typeof rep.ts === 'number') return rep.ts;
  const off = bootOffsets ? bootOffsets[rep.b] : undefined;
  if (typeof off === 'number' && typeof rep.ms === 'number') return rep.ms + off;
  return now;
}

export const pad = (n) => String(n).padStart(2, '0');

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function reportKey(r) {
  return `${r.b}-${r.i}-${r.ms}`;
}

// ---------- formatowanie po polsku ----------
export function fmtNum(x, d = 1) {
  if (x == null || Number.isNaN(x)) return '–';
  return Number(x).toFixed(d).replace('.', ',');
}

export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${pad(m)} h` : `${m}:${pad(s)}`;
}

export function fmtClock(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const DAYS = ['Nd', 'Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob'];
const MONTHS = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia',
  'września', 'października', 'listopada', 'grudnia'];

export function fmtDate(ts) {
  const d = new Date(ts);
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

// plural(5, ['zjazd', 'zjazdy', 'zjazdów']) -> 'zjazdów'
export function plural(n, forms) {
  n = Math.abs(Math.round(n));
  if (n === 1) return forms[0];
  const d = n % 10;
  const t = n % 100;
  if (d >= 2 && d <= 4 && !(t >= 12 && t <= 14)) return forms[1];
  return forms[2];
}

// ---------- GPS ----------
export function haversine(a, b) {
  const R = 6371000;
  const toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR;
  const dLon = (b.lon - a.lon) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Punkty GPS {t, lat, lon, alt, spd (m/s), acc} posortowane po t -> prędkość max [km/h], dystans [m], spadek [m]
export function gpsStats(points, t0, t1) {
  let vmax = 0;
  let dist = 0;
  let prev = null;
  let altMax = -Infinity;
  let altMin = Infinity;
  for (const p of points) {
    if (p.t < t0 || p.t > t1) continue;
    if (p.acc != null && p.acc > 35) continue;
    if (p.spd != null && p.spd * 3.6 > vmax && p.spd * 3.6 < 150) vmax = p.spd * 3.6;
    if (p.alt != null) {
      altMax = Math.max(altMax, p.alt);
      altMin = Math.min(altMin, p.alt);
    }
    if (prev && p.t - prev.t <= 10000) {
      const d = haversine(prev, p);
      if (d < 120) dist += d;
    }
    prev = p;
  }
  return { vmax, dist, drop: altMax > altMin ? altMax - altMin : 0 };
}

// zjazd zaimportowany z samego GPS (plik z innej apki albo ślad z telefonu bez Snowa): bez danych z deski
export const isImported = (r) => r.src === 'gpx' || r.src === 'gps';

// ---------- podsumowanie dnia ----------
// reports: raporty z dnia (z polem tsr = czas rzeczywisty), gps: punkty z dnia
export function daySummary(reports, gps = []) {
  const runs = reports.filter((r) => r.t === 'run').sort((a, b) => a.tsr - b.tsr);
  const jumps = reports.filter((r) => r.t === 'jump').sort((a, b) => a.tsr - b.tsr);
  const crashes = reports.filter((r) => r.t === 'crash');
  const out = {
    runs: [], count: runs.length, rideS: 0, dist: 0, turns: 0, toe: 0, heel: 0, carved: 0,
    maxT: 0, maxH: 0, record: null, gmax: 0, vmax: 0, air: 0, jumps: jumps.length, crashes: crashes.length,
    carvePct: 0, balance: 0, symmetry: 0, avgT: 0, avgH: 0, imu: 0,
  };
  let sumT = 0; let nT = 0; let sumH = 0; let nH = 0;
  runs.forEach((r, k) => {
    const t1 = r.tsr + (r.dur || 0) * 1000;
    const g = gpsStats(gps, r.tsr, t1);
    const runJumps = jumps.filter((j) => j.tsr >= r.tsr - 5000 && j.tsr <= t1 + 5000);
    const item = { ...r, no: k + 1, vmax: g.vmax, dist: g.dist, drop: g.drop, jumpList: runJumps };
    out.runs.push(item);
    if (!isImported(r)) out.imu += 1;
    out.rideS += r.dur || 0;
    out.dist += g.dist;
    out.turns += r.turns || 0;
    out.toe += r.toe || 0;
    out.heel += r.heel || 0;
    out.carved += Math.round(((r.carve || 0) * (r.turns || 0)) / 100);
    if ((r.maxT || 0) > out.maxT) out.maxT = r.maxT;
    if ((r.maxH || 0) > out.maxH) out.maxH = r.maxH;
    const best = Math.max(r.maxT || 0, r.maxH || 0);
    if (best > 0 && (!out.record || best > out.record.deg)) {
      out.record = { deg: best, side: (r.maxT || 0) >= (r.maxH || 0) ? 'T' : 'H', run: k + 1 };
    }
    if ((r.gmax || 0) > out.gmax) out.gmax = r.gmax;
    if (g.vmax > out.vmax) out.vmax = g.vmax;
    if (r.toe) { sumT += r.maxT || 0; nT += 1; }
    if (r.heel) { sumH += r.maxH || 0; nH += 1; }
  });
  for (const j of jumps) if ((j.air || 0) > out.air) out.air = j.air;
  out.carvePct = out.turns ? Math.round((100 * out.carved) / out.turns) : 0;
  out.avgT = nT ? sumT / nT : 0;
  out.avgH = nH ? sumH / nH : 0;
  out.balance = Math.round(out.avgT - out.avgH);
  const hi = Math.max(out.avgT, out.avgH);
  out.symmetry = hi > 0 ? Math.round(100 * (1 - Math.abs(out.avgT - out.avgH) / hi)) : 0;
  return out;
}

// ---------- wskazówka do zjazdu (prosta, na regułach) ----------
export function runTip(run) {
  const T = run.maxT || 0;
  const H = run.maxH || 0;
  if (!run.turns) return 'Ten zjazd bez wyraźnych skrętów: prosto albo bardzo płasko na krawędziach.';
  if ((run.carve || 0) < 40) {
    return `Tylko ${run.carve || 0}% skrętów wygląda na cięte. Wchodź na krawędź wcześniej i trzymaj ją przez cały łuk, zamiast dokręcać deskę biodrami.`;
  }
  if (Math.abs(T - H) >= 10) {
    const weak = T < H ? 'palcach' : 'pięcie';
    const strong = T < H ? 'pięcie' : 'palcach';
    return `Na ${weak} kładziesz deskę o ${Math.abs(T - H)}° płycej niż na ${strong}. Popracuj nad skrętami na ${weak}.`;
  }
  if (Math.max(T, H) < 30) {
    return `Krawędź do ${Math.max(T, H)}°. Przy większej prędkości możesz mocniej położyć deskę i pochylić się do środka skrętu.`;
  }
  return `Równo na obu krawędziach (palce ${T}°, pięta ${H}°) i ${run.carve}% ciętych skrętów. Tak trzymaj.`;
}

// ---------- trener w słuchawkach ----------
export function coachRunText(run, no) {
  const parts = [];
  const min = Math.round((run.dur || 0) / 60);
  parts.push(min >= 1 ? `${min} ${plural(min, ['minuta', 'minuty', 'minut'])}` : `${Math.round(run.dur || 0)} sekund`);
  parts.push(`${run.turns || 0} ${plural(run.turns || 0, ['skręt', 'skręty', 'skrętów'])}`);
  if (run.turns) parts.push(`${run.carve || 0} procent ciętych`);
  let txt = `Zjazd ${no}. ${parts.join(', ')}.`;
  if (run.turns) txt += ` Palce ${run.maxT || 0} stopni, pięta ${run.maxH || 0}.`;
  if (run.vmax) txt += ` Prędkość maksymalna ${Math.round(run.vmax)} kilometrów na godzinę.`;
  if (run.jumps) txt += ` ${run.jumps} ${plural(run.jumps, ['skok', 'skoki', 'skoków'])}, najdłuższy lot ${fmtNum(run.air, 1)} sekundy.`;
  return txt;
}

export function coachJumpText(j) {
  let t = `Lot ${fmtNum(j.air, 1)} sekundy.`;
  if (Math.abs(j.spin || 0) >= 150) t += ` Obrót ${Math.round(Math.abs(j.spin) / 90) * 90} stopni.`;
  return t;
}

// ---------- łyżwy ----------
// Snow w kieszeni liczy kroki (odepchnięcia) i kółka. Prędkości IMU sama nie zmierzy (całkowanie
// przyspieszenia ucieka po kilku sekundach), więc prędkość = kroki/min × długość kroku.
// Długość kroku bierzemy z kółek (jeśli znamy długość kółka), z GPS (lodowisko pod chmurką)
// albo z poprzednich jazd; na początek 2,5 m.
export const SK_STRIDE = 2.5;

// Długość kółka po lodowisku L×W [m], jadąc ok. 4 m od band (narożniki R 8,5 m jak na hokejowym).
export function rinkLap(L, W, inset = 4) {
  const r = Math.max(0, Math.min(8.5, W / 3.5) - inset);
  const a = L - 2 * inset;
  const b = W - 2 * inset;
  return Math.round(2 * (a + b) - (8 - 2 * Math.PI) * r);
}

// Prędkość [km/h] z kadencji [kroki/min]: przy szybszych krokach odjazd z każdego jest krótszy
// (sprint), więc długość kroku L zmierzona przy kadencji ref maleje jak (cad/ref)^-0,3.
export function skSpeed(cad, L, ref) {
  if (!(cad > 0) || !(L > 0)) return 0;
  const k = ref > 0 ? Math.pow(cad / ref, -0.3) : 1;
  return (cad / 60) * L * Math.max(0.6, Math.min(1.4, k)) * 3.6;
}

// Czy GPS w czasie jazdy był dobry (lodowisko pod chmurką): punkty z dokładnością ≤ 20 m przez większość czasu
function gpsGood(points, t0, t1) {
  const n = points.filter((p) => p.t >= t0 && p.t <= t1 && p.acc != null && p.acc <= 20).length;
  return n >= Math.max(20, 0.5 * (t1 - t0) / 1000);
}

// opts: { lapM: długość kółka [m] albo 0, strideM: wyuczona długość kroku [m] albo 0 }
export function skateSession(r, gps = [], opts = {}) {
  const t1 = r.tsr + (r.dur || 0) * 1000;
  const laps = (r.laps || []).map((x, k) => ({ no: k + 1, t: r.tsr + x[0] * 100, dur: x[1] / 10, st: x[2], d: x[3] }));
  const lapSt = laps.reduce((a, x) => a + x.st, 0);
  let L = 0; let src = '';
  const g = gpsGood(gps, r.tsr, t1) ? gpsStats(gps, r.tsr, t1) : null;
  if (opts.lapM > 0 && laps.length && lapSt > 0) {
    L = (opts.lapM * laps.length) / lapSt; src = 'lap';
  } else if (g && g.dist > 150 && r.st > 0) {
    L = g.dist / r.st; src = 'gps';
  }
  if (!(L > 0.8 && L < 8)) { L = opts.strideM > 0 ? opts.strideM : SK_STRIDE; src = opts.strideM > 0 ? 'learn' : 'def'; }
  const st = r.st || 0;
  const dist = src === 'gps' ? g.dist : st * L;
  const mv = r.mv || r.dur || 0;
  const vavg = mv > 0 ? (dist / mv) * 3.6 : 0;
  const ref = src === 'learn' ? opts.cadRef || r.cad : r.cad;
  let vmax = skSpeed(r.cadmax || 0, L, ref);
  if (src === 'gps' && g.vmax) vmax = g.vmax;
  for (const x of laps) {
    x.v = opts.lapM > 0 ? (opts.lapM / x.dur) * 3.6 : ((x.st * L) / x.dur) * 3.6;
    if (src === 'lap' && x.v > vmax) vmax = x.v;
  }
  const best = laps.length ? laps.reduce((a, x) => (x.dur < a.dur ? x : a)) : null;
  return { ...r, laps, stride: L, src, dist, vavg, vmax, best, cw: laps.filter((x) => x.d < 0).length };
}

export function skateSummary(reports, gps = [], opts = {}) {
  const list = reports.filter((r) => r.t === 'skate').sort((a, b) => a.tsr - b.tsr);
  const out = {
    ses: [], count: list.length, st: 0, laps: 0, dur: 0, mv: 0, dist: 0, vmax: 0, cadmax: 0,
    spr: 0, tl: 0, tr: 0, falls: 0, best: null, cw: 0, strideCal: 0, src: '',
  };
  let calSt = 0; let calD = 0;
  list.forEach((r, k) => {
    const s = skateSession(r, gps, opts);
    s.no = k + 1;
    out.ses.push(s);
    out.st += s.st || 0;
    out.laps += s.laps.length;
    out.cw += s.cw;
    out.dur += s.dur || 0;
    out.mv += s.mv || 0;
    out.dist += s.dist;
    out.spr += s.spr || 0;
    out.tl += s.tl || 0;
    out.tr += s.tr || 0;
    out.falls += s.falls || 0;
    if (s.vmax > out.vmax) out.vmax = s.vmax;
    if ((s.cadmax || 0) > out.cadmax) out.cadmax = s.cadmax;
    if (s.best && (!out.best || s.best.dur < out.best.dur)) out.best = { ...s.best, ses: s.no };
    if (s.src === 'lap' || s.src === 'gps') { calSt += s.st; calD += s.st * s.stride; }
    if (!out.src || s.src === 'lap' || (s.src === 'gps' && out.src !== 'lap')) out.src = s.src;
  });
  if (calSt >= 100) {
    out.strideCal = calD / calSt;
    const mvs = out.ses.filter((x) => x.src === 'lap' || x.src === 'gps').reduce((a, x) => a + (x.mv || 0), 0);
    out.cadCal = mvs > 0 ? (calSt * 60) / mvs : 0;
  }
  out.vavg = out.mv > 0 ? (out.dist / out.mv) * 3.6 : 0;
  return out;
}

export const SRC_TXT = { lap: 'z kółek', gps: 'z GPS', learn: 'z kroków (długość z poprzednich jazd)', def: 'szacowana z kroków' };

export function skateTip(s) {
  const turns = (s.tl || 0) + (s.tr || 0);
  if (turns >= 6 && Math.min(s.tl, s.tr) * 2 < Math.max(s.tl, s.tr)) {
    const weak = s.tl < s.tr ? 'w lewo' : 'w prawo';
    return `Ostre zwroty: ${s.tl} w lewo, ${s.tr} w prawo. Poćwicz zwroty ${weak}, żeby obie strony szły tak samo.`;
  }
  const n = s.laps ? s.laps.length : 0;
  if (n >= 6 && (s.cw === 0 || s.cw === n)) {
    return `Wszystkie ${n} ${plural(n, ['kółko', 'kółka', 'kółek'])} w jedną stronę. Jak będzie luźniej, pojedź kilka w drugą, żeby przekładanka szła obiema nogami.`;
  }
  if (s.spr) return `${s.spr} ${plural(s.spr, ['sprint', 'sprinty', 'sprintów'])}, najszybciej ${s.cadmax} kroków na minutę. Krótkie, mocne odepchnięcia, potem odpoczynek przy bandzie.`;
  if ((s.cad || 0) && s.cad < 60) return `Średnio ${s.cad} kroków na minutę: dużo jazdy na jednej nodze. Dłuższy, mocniejszy wyjazd w bok da więcej prędkości z każdego kroku.`;
  return `Równa jazda: średnio ${s.cad || 0} kroków na minutę${n ? `, ${n} ${plural(n, ['kółko', 'kółka', 'kółek'])}` : ''}.`;
}

export function coachSkateText(s, no) {
  const min = Math.round((s.dur || 0) / 60);
  let t = `Jazda ${no}. ${min >= 1 ? `${min} ${plural(min, ['minuta', 'minuty', 'minut'])}` : `${Math.round(s.dur || 0)} sekund`}, ${s.st || 0} ${plural(s.st || 0, ['krok', 'kroki', 'kroków'])}`;
  const n = s.laps ? s.laps.length : 0;
  if (n) t += `, ${n} ${plural(n, ['kółko', 'kółka', 'kółek'])}`;
  t += '.';
  if (s.best) t += ` Najszybsze kółko ${secTxt(s.best.dur)}.`;
  if (s.falls) t += ` ${s.falls} ${plural(s.falls, ['upadek', 'upadki', 'upadków'])}.`;
  return t;
}

const secTxt = (x) => `${Math.round(x)} ${plural(Math.round(x), ['sekunda', 'sekundy', 'sekund'])}`;

export function coachLapText(lap, lapM) {
  let t = `Kółko ${lap.n}, ${secTxt(lap.dur)}.`;
  if (lapM > 0 && lap.dur > 0) {
    const v = Math.round((lapM / lap.dur) * 3.6);
    t += ` ${v} ${plural(v, ['kilometr', 'kilometry', 'kilometrów'])} na godzinę.`;
  }
  return t;
}

// ---------- przeciążenie dnia: "co na tobie stoi" ----------
// Dodatkowy ciężar przy n g to (n - 1) × twoja masa: tyle musiałoby na tobie stać, żeby nogi czuły to samo.
export const LOADS = [
  { kg: 8, id: 'plecak', f: ['plecak', 'plecaki', 'plecaków'] },
  { kg: 30, id: 'pies', f: ['pies', 'psy', 'psów'] },
  { kg: 70, id: 'czlowiek', f: ['człowiek', 'osoby', 'osób'] },
  { kg: 500, id: 'kon', f: ['koń', 'konie', 'koni'] },
  { kg: 1300, id: 'auto', f: ['samochód', 'samochody', 'samochodów'] },
  { kg: 5000, id: 'slon', f: ['słoń', 'słonie', 'słoni'] },
  { kg: 12000, id: 'autobus', f: ['autobus', 'autobusy', 'autobusów'] },
  { kg: 100000, id: 'wieloryb', f: ['płetwal błękitny', 'płetwale błękitne', 'płetwali błękitnych'] },
];

export function gLoad(g, kg = 70) {
  const extra = Math.max(0, (g - 1) * kg);
  if (extra < LOADS[0].kg * 0.5) return { extra, n: 0, obj: null, label: 'nic, zwykłe stanie' };
  let obj = LOADS[0];
  for (const o of LOADS) if (o.kg <= extra * 1.15) obj = o;
  const n = Math.max(1, Math.round(extra / obj.kg));
  return { extra, n, obj, label: `${n} ${plural(n, obj.f)}` };
}

// Najwyższe przeciążenie dnia i skąd: skręt / szczyt w zjeździe, lądowanie, wywrotka, upadek na łyżwach
export function dayPeakG(reports) {
  let best = null;
  const take = (g, src, r) => { if (g > 0 && (!best || g > best.g)) best = { g, src, key: r.key, tsr: r.tsr, phone: !!r.phone }; };
  for (const r of reports) {
    if (r.t === 'run') take(r.gmax || 0, r.phone ? 'w zjeździe (telefon)' : 'w zjeździe', r);
    else if (r.t === 'jump') take(r.imp || 0, 'przy lądowaniu skoku', r);
    else if (r.t === 'crash') take(r.imp || 0, 'przy wywrotce', r);
  }
  return best;
}

// ---------- Obelgi dnia: Snow analizuje, co zjebałeś, i cię bluzga ----------
// Każda reguła patrzy na dane z dnia; [bez cenzury, łagodnie]. Wybór stały dla dnia (ziarno), "jeszcze raz" losuje dalej.
const R = (n) => Math.round(n);
// [bez cenzury, łagodnie]
const ROASTS = [
  // --- seria "ma piec" ---
  { w: 6, ok: (s) => s.imu && s.avgT && s.avgH && s.avgT - s.avgH >= 5, t: (s) => [
    ['Na pięcie wypinasz dupę jak pijany wujek na weselu, co szuka krzesła. Zegnij te jebane kolana.', 'Na pięcie wypinasz się jak wujek na weselu, co szuka krzesła. Zegnij kolana.'],
    [`Pięta ${R(s.avgH)}°. Twoja pięta to jakiś kurwa żart. Deska kładzie się mocniej, jak ją rzucisz na parking.`, `Pięta ${R(s.avgH)}°. Deska kładzie się mocniej, jak ją rzucisz na parking.`],
    ['Palce jeszcze jakoś, pięta to dramat. Jeździsz jak pół snowboardzisty i pół worka ziemniaków.', 'Palce jeszcze jakoś, pięta to dramat. Pół snowboardzisty, pół worka ziemniaków.'],
  ] },
  { w: 5, ok: (s) => s.imu && s.turns >= 20 && s.carvePct < 40, t: (s) => [
    ['Nie umiesz ciąć, umiesz zamiatać. Weź miotłę, przynajmniej będziesz pożyteczny.', 'Nie umiesz ciąć, umiesz zamiatać. Weź miotłę, będziesz pożyteczny.'],
    ['Kurwa, deska ma krawędzie. Stalowe. Za które zapłaciłeś. A ty dalej jeździsz na płasko jak na jebanej tacy.', 'Deska ma stalowe krawędzie, za które zapłaciłeś. A ty jeździsz na płasko jak na tacy.'],
    [`Carving ${s.carvePct}%. To obraza dla słowa carving. I dla deski. I dla mnie, bo muszę to kurwa liczyć.`, `Carving ${s.carvePct}%. To obraza dla słowa carving. I dla mnie, bo muszę to liczyć.`],
  ] },
  { w: 5, ok: (s) => s.vmax > 5 && s.vmax < 45, t: (s) => [
    [`${R(s.vmax)} km/h i myślisz, że jesteś szybki. Ja jestem zrobiony z ESP za 30 zł i mam więcej jaj.`, `${R(s.vmax)} km/h i myślisz, że jesteś szybki. Ja jestem z ESP za 30 zł i mam więcej odwagi.`],
    ['Tak wolno, że GPS zgłupiał i zaczął pytać, czy żyjesz.', 'Tak wolno, że GPS zaczął pytać, czy żyjesz.'],
    ['Ruszałeś się na tym stoku jak mucha w miodzie. Tylko mucha ma wymówkę.', 'Ruszałeś się jak mucha w miodzie. Tylko mucha ma wymówkę.'],
  ] },
  { w: 6, ok: (s) => s.crashes >= 1, t: (s) => [
    [`${s.crashes} ${plural(s.crashes, ['gleba', 'gleby', 'gleb'])}. Spierdoliłeś się tyle razy, że śnieg ma już odcisk twojego ryja.`, `${s.crashes} ${plural(s.crashes, ['upadek', 'upadki', 'upadków'])}. Śnieg ma już odcisk twojej twarzy.`],
    ['Twoja dupa przejechała dziś więcej stoku niż deska.', 'Twoje siedzenie przejechało dziś więcej stoku niż deska.'],
    ['Jak ktoś pyta, co robisz na stoku, mów, że testujesz grawitację. Brzmi lepiej niż „wypierdalam się”.', 'Jak ktoś pyta, co robisz na stoku, mów, że testujesz grawitację. Brzmi lepiej niż „ciągle się przewracam”.'],
  ] },
  { w: 5, ok: (s) => s.jumps >= 1, t: (s) => [
    ['Twoje 180 to w praktyce 90 i modlitwa. Modlitwy nikt nie wysłuchał.', 'Twoje 180 to w praktyce 90 i modlitwa. Nikt jej nie wysłuchał.'],
    ['Odbiłeś się na trzy centymetry. Krawężnik pod blokiem to dla ciebie big air.', 'Odbiłeś się na trzy centymetry. Krawężnik pod blokiem to dla ciebie big air.'],
    ['Ten skok wyglądał jak pierdnięcie: głośno, krótko i wszyscy udają, że nie widzieli.', 'Ten skok był jak kichnięcie: krótko, głośno i wszyscy udają, że nie widzieli.'],
  ] },
  { w: 5, ok: (s) => s.count >= 1 && s.count <= 6, t: (s) => [
    [`Karnet za 200 zł, a ty zjechałeś ${s.count} ${plural(s.count, ['raz', 'razy', 'razy'])}. Gratuluję, właśnie przepierdoliłeś ${R(200 / s.count)} zł za zjazd.`, `Karnet za 200 zł, a ty zjechałeś ${s.count} ${plural(s.count, ['raz', 'razy', 'razy'])}. To ${R(200 / s.count)} zł za zjazd.`],
  ] },
  { w: 4, ok: (s) => s.gapMin >= 30 || (s.dayMin > 0 && s.rideMin / s.dayMin < 0.2 && s.count >= 3), t: () => [
    ['Więcej siedziałeś na dupie w knajpie niż stałeś na desce, ty leniwy kawałku chuja.', 'Więcej siedziałeś w knajpie niż stałeś na desce, leniu.'],
  ] },
  { w: 4, ok: (s) => s.imu >= 1, t: () => [
    ['Zbudowałeś mnie, żeby się dowiedzieć, że jesteś cienki. Mogłem ci to powiedzieć za darmo.', 'Zbudowałeś mnie, żeby się dowiedzieć, że jesteś cienki. Powiedziałbym ci za darmo.'],
    ['Deska wybacza wszystko. Ciebie już nie.', 'Deska wybacza wszystko. Ciebie już nie.'],
    ['Lutowałeś mnie kilka godzin, żebym oglądał takie gówno. Jestem rozczarowany swoim twórcą.', 'Lutowałeś mnie kilka godzin, żebym oglądał takie coś. Jestem rozczarowany swoim twórcą.'],
  ] },
  { w: 3, ok: (s) => s.imu && s.turns >= 20 && s.carvePct >= 65 && !s.crashes, t: () => [
    ['Dziś było dobrze. Aż się wkurwiłem, że nie mam się do czego przyczepić.', 'Dziś było dobrze. Aż się zdenerwowałem, że nie mam się do czego przyczepić.'],
    ['Czysto. Kto jechał na twojej desce i gdzie zakopałeś ciało?', 'Czysto. Kto jechał na twojej desce zamiast ciebie?'],
  ] },
  { w: 6, ok: (s) => s.imu && s.avgT && s.avgH && s.avgT - s.avgH >= 5, t: (s) => [
    [`Pięta ${R(s.avgH)}°, palce ${R(s.avgT)}°. Na pięcie siadasz jak dziadek na sedesie po bigosie. Kolana zginaj, kurwa, nie dupę wypinaj.`, `Pięta ${R(s.avgH)}°, palce ${R(s.avgT)}°. Na pięcie siadasz jak dziadek na leżaku. Kolana, nie biodra.`],
    [`${R(s.avgT - s.avgH)}° różnicy między palcami a piętą. Masz jedną nogę od snowboardzisty, a drugą od manekina z Decathlonu.`, `${R(s.avgT - s.avgH)}° różnicy między stronami. Jedna noga jeździ, druga się przygląda.`],
    [`Pięta ${R(s.avgH)}°. Tak płasko to leżą tylko twoje szanse na sponsora.`, `Pięta ${R(s.avgH)}°. Tak płasko leżą tylko twoje szanse na sponsora.`],
  ] },
  { w: 3, ok: (s) => s.imu && s.avgT && s.avgH && s.avgH - s.avgT >= 5, t: (s) => [
    [`Palce ${R(s.avgT)}°, pięta ${R(s.avgH)}°. Odwrotnie niż wszyscy. Nawet słabą stronę masz pojebaną.`, `Palce słabsze od pięty o ${R(s.avgH - s.avgT)}°. Nawet słabą stronę masz nietypową.`],
  ] },
  { w: 5, ok: (s) => s.imu && s.turns >= 20 && s.carvePct < 30, t: (s) => [
    [`${s.carvePct}% ciętych skrętów. Reszta to ślizganie jak mop po stołówce w podstawówce.`, `${s.carvePct}% ciętych skrętów. Reszta to zamiatanie stoku.`],
    [`${s.turns - s.carved} skrętów ześlizgniętych. Ratrak dzwonił, pyta, czy chcesz etat, bo i tak robisz za niego robotę, kurwa.`, `${s.turns - s.carved} skrętów ześlizgniętych. Ratrak pyta, czy chcesz etat.`],
    [`Carving ${s.carvePct}%. Tyle to ma zawartość mięsa parówka z Biedronki.`, `Carving ${s.carvePct}%. Tyle mięsa jest w tanich parówkach.`],
    [`${s.carvePct}% ciętych. Zbudowałeś własny tracker z żyroskopem, żeby się dowiedzieć, że nie umiesz jeździć. Inżynieria, kurwa.`, `${s.carvePct}% ciętych. Zbudowałeś tracker, żeby się dowiedzieć, że nie umiesz jeździć. Inżynieria.`],
  ] },
  { w: 2, ok: (s) => s.imu && s.turns >= 20 && s.carvePct >= 70, t: (s) => [
    [`${s.carvePct}% ciętych. Kurwa. Nie mam się do czego przyczepić. Na razie. Jutro i tak spierdolisz.`, `${s.carvePct}% ciętych. Nie mam się do czego przyczepić. Na razie.`],
  ] },
  { w: 6, ok: (s) => s.crashes >= 1, t: (s) => [
    [`${s.crashes} ${plural(s.crashes, ['gleba', 'gleby', 'gleb'])}. Śnieg zna cię już po imieniu i złożył zakaz zbliżania się.`, `${s.crashes} ${plural(s.crashes, ['upadek', 'upadki', 'upadków'])}. Śnieg zna cię już po imieniu.`],
    [`${s.crashes} ${plural(s.crashes, ['wywrotka', 'wywrotki', 'wywrotek'])}. Jeździsz na desce czy na dupie? Bo dupa ma lepsze statystyki.`, `${s.crashes} ${plural(s.crashes, ['wywrotka', 'wywrotki', 'wywrotek'])}. Deska czy sanki? Sanki mają lepsze statystyki.`],
    [`${s.crashes} ${plural(s.crashes, ['gleba', 'gleby', 'gleb'])}. Ludzie z wyciągu nagrywali. Jesteś contentem, tylko nie takim, jak myślisz.`, `${s.crashes} ${plural(s.crashes, ['upadek', 'upadki', 'upadków'])}. Ludzie z wyciągu nagrywali. Jesteś contentem.`],
  ] },
  { w: 4, ok: (s) => !s.crashes && s.count >= 5, t: () => [
    ['Zero gleb przez cały dzień. Czyli niczego nie próbowałeś, cykorze. Jeździsz jak ktoś, kto czyta regulamin stoku dla przyjemności.', 'Zero upadków przez cały dzień. Czyli niczego nowego nie spróbowałeś.'],
    ['Ani jednej gleby. Bezpiecznie, nudno, przewidywalnie. Jak twoje życie.', 'Ani jednego upadku. Bezpiecznie, nudno, przewidywalnie.'],
  ] },
  { w: 5, ok: (s) => s.vmax > 5 && s.vmax < 32, t: (s) => [
    [`Max ${R(s.vmax)} km/h. Wyprzedził cię przedszkolak w kasku z uszami i jeszcze ci pomachał.`, `Max ${R(s.vmax)} km/h. Wyprzedził cię przedszkolak w kasku z uszami.`],
    [`${R(s.vmax)} km/h. Hulajnogą elektryczną po chodniku jeździsz szybciej, gnoju.`, `${R(s.vmax)} km/h. Hulajnogą jeździsz szybciej.`],
    [`${R(s.vmax)} km/h. Krzesełko na wyciągu jedzie z tobą łeb w łeb, a ono się nawet nie stara.`, `${R(s.vmax)} km/h. Krzesełko na wyciągu jedzie z tobą łeb w łeb.`],
  ] },
  { w: 3, ok: (s) => s.vmax >= 32 && s.vmax < 60, t: (s) => [
    [`${R(s.vmax)} km/h max. Ani szybko, ani wolno. Idealnie przeciętnie, jak wszystko, co robisz.`, `${R(s.vmax)} km/h max. Idealnie przeciętnie.`],
  ] },
  { w: 3, ok: (s) => s.vmax >= 60, t: (s) => [
    [`${R(s.vmax)} km/h. Odważnie jak na kogoś, kto na pięcie siada jak na kiblu. Ortopeda w Szczyrku już grzeje gips.`, `${R(s.vmax)} km/h. Odważnie jak na kogoś z taką piętą. Ortopeda już grzeje gips.`],
  ] },
  { w: 4, ok: (s) => s.count >= 3 && !s.jumps, t: () => [
    ['Ani jednego skoku. Grawitacja wygrała walkowerem, a ty nawet nie wyszedłeś z szatni.', 'Ani jednego skoku. Grawitacja wygrała walkowerem.'],
    ['Zero skoków. Twoja deska jeszcze nigdy nie widziała nieba. Smutne życie ma ta deska.', 'Zero skoków. Twoja deska jeszcze nie widziała nieba.'],
  ] },
  { w: 5, ok: (s) => s.jumps && s.air > 0 && s.air < 0.35, t: (s) => [
    [`Najdłuższy lot ${fmtNum(s.air, 2)} s. Pierdnięcie trwa dłużej i wyżej leci.`, `Najdłuższy lot ${fmtNum(s.air, 2)} s. Kichnięcie trwa dłużej.`],
    [`${s.jumps} ${plural(s.jumps, ['skok', 'skoki', 'skoków'])}, max ${fmtNum(s.air, 2)} s w powietrzu. To nie skoki, to czkawka.`, `${s.jumps} ${plural(s.jumps, ['skok', 'skoki', 'skoków'])}, max ${fmtNum(s.air, 2)} s. To nie skoki, to czkawka.`],
  ] },
  { w: 3, ok: (s) => s.jumps && s.air >= 0.35 && s.air < 0.8, t: (s) => [
    [`Lot ${fmtNum(s.air, 2)} s. Ptaki się nie boją, spokojnie.`, `Lot ${fmtNum(s.air, 2)} s. Ptaki się nie boją.`],
  ] },
  { w: 4, ok: (s) => s.count >= 1 && s.count <= 3, t: (s) => [
    [`${s.count} ${plural(s.count, ['zjazd', 'zjazdy', 'zjazdów'])} na cały dzień. Dłużej siedziałeś na kiblu w knajpie niż na desce.`, `${s.count} ${plural(s.count, ['zjazd', 'zjazdy', 'zjazdów'])} na cały dzień. Karnet się nie zwrócił.`],
    [`${s.count} ${plural(s.count, ['zjazd', 'zjazdy', 'zjazdów'])}. Za karnet zapłaciłeś więcej za zjazd niż za kebaba z frytkami. Gratuluję zarządzania finansami.`, `${s.count} ${plural(s.count, ['zjazd', 'zjazdy', 'zjazdów'])}. Jeden zjazd kosztował cię więcej niż kebab.`],
  ] },
  { w: 2, ok: (s) => s.count >= 15, t: (s) => [
    [`${s.count} zjazdów. Jutro nogi będą cię nienawidzić i mają rację.`, `${s.count} zjazdów. Jutro nogi będą cię nienawidzić.`],
  ] },
  { w: 4, ok: (s) => s.imu && s.maxH > 0 && s.maxH < 25, t: (s) => [
    [`Najmocniej na pięcie ${R(s.maxH)}°. Tyle to się przechyla szafka z Ikei, jak ją skręcasz bez instrukcji. Czyli tak jak jeździsz.`, `Najmocniej na pięcie ${R(s.maxH)}°. Tyle przechyla się krzywo skręcona szafka.`],
  ] },
  { w: 2, ok: (s) => s.record && s.record.deg >= 40, t: (s) => [
    [`Rekord ${R(s.record.deg)}° w zjeździe ${s.record.run}. Ślepej kurze ziarno. Nie przyzwyczajaj się, frajerze.`, `Rekord ${R(s.record.deg)}° w zjeździe ${s.record.run}. Ślepej kurze ziarno.`],
  ] },
  { w: 3, ok: (s) => s.gmax >= 2.5, t: (s) => [
    [`${fmtNum(s.gmax, 1)} g. Deska to przeżyła. Twoje kolana napiszą o tym wspomnienia, rozdział „Dlaczego on”.`, `${fmtNum(s.gmax, 1)} g. Deska przeżyła. Kolana zapamiętają.`],
  ] },
  { w: 2, ok: (s) => s.gmax > 0 && s.gmax < 1.6, t: (s) => [
    [`Max ${fmtNum(s.gmax, 1)} g. Mocniej cię wgniata w fotel, jak tramwaj rusza.`, `Max ${fmtNum(s.gmax, 1)} g. Tramwaj przy ruszaniu daje więcej.`],
  ] },
  { w: 4, ok: (s) => s.count >= 1 && !s.imu, t: () => [
    ['Snowa dziś na desce nie było. Wstydził się, że go z tobą zobaczą. Rozumiem go.', 'Snowa dziś na desce nie było. Pewnie się wstydził.'],
    ['Jechałeś z samym telefonem. Snow siedział w domu i oglądał lepszych riderów na YouTubie.', 'Jechałeś z samym telefonem. Snow został w domu i oglądał lepszych.'],
  ] },
  { w: 2, ok: (s) => s.imu && s.symmetry >= 90 && s.turns >= 20, t: (s) => [
    [`Symetria ${s.symmetry}%. Równo chujowo na obie strony. To też jakaś umiejętność.`, `Symetria ${s.symmetry}%. Równo przeciętnie na obie strony.`],
  ] },
  { w: 3, ok: (s) => s.avgV > 0 && s.avgV < 18, t: (s) => [
    [`Średnio ${R(s.avgV)} km/h. Spacer z psem ma lepsze tempo, a pies przynajmniej ma frajdę.`, `Średnio ${R(s.avgV)} km/h. Spacer z psem ma lepsze tempo.`],
  ] },
  { w: 3, ok: (s) => s.tpm > 0 && s.tpm < 12 && s.turns >= 10, t: (s) => [
    [`${R(s.tpm)} skrętów na minutę. Jedziesz na krechę jak ktoś, komu zepsuły się hamulce i rozum.`, `${R(s.tpm)} skrętów na minutę. Jedziesz prosto jak po sznurku.`],
  ] },
  { w: 3, ok: (s) => s.tpm >= 35, t: (s) => [
    [`${R(s.tpm)} skrętów na minutę. Wiercisz się jak pies, co chce srać. Zdecyduj się na jedną stronę.`, `${R(s.tpm)} skrętów na minutę. Wiercisz się jak pies przed spacerem.`],
  ] },
  { w: 3, ok: (s) => s.firstH >= 12, t: (s) => [
    [`Pierwszy zjazd o ${s.firstH}:${String(s.firstM).padStart(2, '0')}. Rano śnieg był idealny. Ty byłeś w łóżku, leniwy chuju.`, `Pierwszy zjazd o ${s.firstH}:${String(s.firstM).padStart(2, '0')}. Najlepszy śnieg przespałeś.`],
  ] },
  { w: 3, ok: (s) => s.firstH >= 16, t: (s) => [
    [`Jazda przy lampach od ${s.firstH}:${String(s.firstM).padStart(2, '0')}. Liczyłeś, że po ciemku nikt nie zobaczy twojego krzywego ryja? Widać. Lampy są mocne.`, `Jazda przy lampach od ${s.firstH}:${String(s.firstM).padStart(2, '0')}. Liczyłeś, że po ciemku nie widać, jak jeździsz? Widać.`],
  ] },
  { w: 3, ok: (s) => s.gapMin >= 45, t: (s) => [
    [`Najdłuższa przerwa ${R(s.gapMin)} min. Przyjechałeś na stok czy na grzańca?`, `Najdłuższa przerwa ${R(s.gapMin)} min. Przyjechałeś na stok czy do knajpy?`],
  ] },
  { w: 2, ok: (s) => s.rideMin > 0 && s.dayMin > 0 && s.rideMin / s.dayMin < 0.15 && s.count >= 3, t: (s) => [
    [`Jechałeś ${R(s.rideMin)} min z ${R(s.dayMin)}. Resztę dnia stałeś w kolejce, siedziałeś na krzesełku albo wypinałeś dupę na śniegu, zapinając wiązania.`, `Jechałeś ${R(s.rideMin)} min z ${R(s.dayMin)}. Reszta to kolejki i zapinanie wiązań.`],
  ] },
  { w: 2, ok: (s) => s.count >= 1, t: (s) => [
    [`${fmtNum(s.dist / 1000, 1)} km zjazdu. Uber Eats zrobił dziś więcej kilometrów z twoim jedzeniem.`, `${fmtNum(s.dist / 1000, 1)} km zjazdu. Mogło być gorzej. Nie wiem jak, ale mogło.`],
    ['Widziałem gorszych. Na filmach „najgorsze wypadki na stoku”, w komentarzach pod spodem.', 'Widziałem gorszych. W filmach instruktażowych, w części „błędy”.'],
    ['Deska kosztowała cię tyle, co tygodniowe zakupy. Była to najgorsza inwestycja od czasu kryptowalut twojego kolegi.', 'Deska kosztowała tyle, co zakupy na tydzień. Inwestycja się nie broni.'],
  ] },
];

// temat reguły: żeby jednego dnia nie dostać dwóch obelg o pięcie
function topic(r) {
  const f = r.ok.toString();
  if (/avgT - s\.avgH|maxH/.test(f)) return 'heel';
  if (/carvePct </.test(f)) return 'carve';
  if (/vmax > 5/.test(f)) return 'slow';
  if (/crashes >= 1/.test(f)) return 'crash';
  if (/gapMin|rideMin/.test(f)) return 'lazy';
  if (/jumps/.test(f)) return 'jump';
  return f;
}

function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}

// -> [tekst, ...] (do 3 obelg). day: klucz dnia (stały wybór), roll: numer losowania, hard: bez cenzury
export function roastDay(s, day = '', roll = 0, hard = true) {
  if (!s || !s.count) return [];
  s = { ...s };   // dodatkowe liczby do obelg
  const runs = s.runs || [];
  if (runs.length) {
    const f = new Date(runs[0].tsr);
    s.firstH = f.getHours(); s.firstM = f.getMinutes();
    let gap = 0;
    for (let k = 1; k < runs.length; k++) gap = Math.max(gap, (runs[k].tsr - runs[k - 1].tsr - (runs[k - 1].dur || 0) * 1000) / 60000);
    s.gapMin = gap;
    const last = runs[runs.length - 1];
    s.dayMin = (last.tsr + (last.dur || 0) * 1000 - runs[0].tsr) / 60000;
  }
  s.rideMin = (s.rideS || 0) / 60;
  s.avgV = s.rideS > 0 && s.dist > 0 ? s.dist / s.rideS * 3.6 : 0;
  s.tpm = s.rideS > 0 && s.turns ? s.turns / (s.rideS / 60) : 0;
  let seed = roll * 7919;
  for (const ch of String(day)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = rng(seed + 1);
  const pool = [];
  for (const r of ROASTS) if (r.ok(s)) for (const v of r.t(s)) pool.push({ w: r.w, txt: v[hard ? 0 : 1], rule: r });
  const out = [];
  const used = new Set();
  while (out.length < 3 && pool.length) {
    const tot = pool.reduce((a, p) => a + p.w, 0);
    let x = rnd() * tot;
    let k = 0;
    while (k < pool.length - 1 && (x -= pool[k].w) > 0) k++;
    const p = pool.splice(k, 1)[0];
    const key = topic(p.rule);
    if (used.has(key)) continue;   // jedna obelga na temat
    used.add(key);
    out.push(p.txt);
  }
  return out;
}

// krótka obelga do słuchawek po zjeździe
export function roastRun(r, hard = true) {
  const c = [];
  const pick = (a, b) => c.push(hard ? a : b);
  if ((r.maxT || 0) - (r.maxH || 0) >= 10) { pick('Na pięcie znowu siadłeś jak na kiblu.', 'Na pięcie znowu siadłeś.'); pick('Pięta płaska jak twoje żarty.', 'Pięta płaska jak twoje żarty.'); }
  if ((r.turns || 0) >= 6 && (r.carve || 0) < 25) { pick('Ślizgałeś się jak gówno po linoleum.', 'Więcej ślizgu niż jazdy.'); pick('To nie był carving, to było zamiatanie. Weź jeszcze szufelkę.', 'To było zamiatanie, nie carving.'); }
  if ((r.turns || 0) >= 6 && (r.carve || 0) >= 75) pick('No dobra, to było nawet niezłe. Nie podniecaj się, kurwa.', 'To było nawet niezłe. Nie podniecaj się.');
  if (r.vmax && r.vmax < 25) { pick('Ślimak by cię wyprzedził i jeszcze pokazał środkowy palec.', 'Ślimak by cię wyprzedził.'); pick('Babcia z chodzikiem właśnie wysłała ci zaproszenie do wyścigu.', 'Babcia z chodzikiem chce się ścigać.'); }
  if ((r.jumps || 0) && (r.air || 0) < 0.3) pick('To miał być skok? Kurwa, potknąłeś się o powietrze.', 'To miał być skok? Potknąłeś się o powietrze.');
  if ((r.maxT || 0) - (r.maxH || 0) >= 10) pick('Zegnij te jebane kolana na pięcie.', 'Zegnij kolana na pięcie.');
  if ((r.turns || 0) >= 6 && (r.carve || 0) < 35) pick('Weź miotłę, przynajmniej będziesz pożyteczny.', 'Weź miotłę, będziesz pożyteczny.');
  if (r.vmax && r.vmax < 30) pick('GPS pyta, czy żyjesz.', 'GPS pyta, czy żyjesz.');
  if (!c.length) { pick('Przeżyłeś. Gratulacje, minimum osiągnięte.', 'Przeżyłeś. Minimum osiągnięte.'); pick('Nie było tragicznie. Było po prostu chujowo.', 'Nie było tragicznie. Było przeciętnie.'); }
  return c[Math.floor(((r.tsr || 0) / 1000) % c.length)];
}
