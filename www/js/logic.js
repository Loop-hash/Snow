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

// ---------- podsumowanie dnia ----------
// reports: raporty z dnia (z polem tsr = czas rzeczywisty), gps: punkty z dnia
export function daySummary(reports, gps = []) {
  const runs = reports.filter((r) => r.t === 'run').sort((a, b) => a.tsr - b.tsr);
  const jumps = reports.filter((r) => r.t === 'jump').sort((a, b) => a.tsr - b.tsr);
  const crashes = reports.filter((r) => r.t === 'crash');
  const out = {
    runs: [], count: runs.length, rideS: 0, dist: 0, turns: 0, toe: 0, heel: 0, carved: 0,
    maxT: 0, maxH: 0, record: null, gmax: 0, vmax: 0, air: 0, jumps: jumps.length, crashes: crashes.length,
    carvePct: 0, balance: 0, symmetry: 0, avgT: 0, avgH: 0,
  };
  let sumT = 0; let nT = 0; let sumH = 0; let nH = 0;
  runs.forEach((r, k) => {
    const t1 = r.tsr + (r.dur || 0) * 1000;
    const g = gpsStats(gps, r.tsr, t1);
    const runJumps = jumps.filter((j) => j.tsr >= r.tsr - 5000 && j.tsr <= t1 + 5000);
    const item = { ...r, no: k + 1, vmax: g.vmax, dist: g.dist, drop: g.drop, jumpList: runJumps };
    out.runs.push(item);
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
