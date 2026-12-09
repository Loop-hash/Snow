// Rysunki SVG (jako tekst) w stylu projektu apki.
import { fmtDur, fmtNum } from './logic.js';

export const C = {
  bg: '#121316', card: '#1E1F23', track: '#2C2D32', line: '#3A3B40', text: '#F2F2F4', dim: '#8E9097', soft: '#C9CBD1',
  toe: '#8EC9F5', heel: '#FF6F6F', lime: '#D4F56A', violet: '#8B8CF8', orange: '#FFB04D',
};

const r1 = (x) => Math.round(x * 10) / 10;

// Półokrągły wskaźnik krawędzi: pięta po lewej, palce po prawej; łuk do ±60°, liczba bez limitu
export function gauge(e, sub = '') {
  const W = 300; const H = 172; const cx = 150; const cy = 150; const R = 120;
  const lim = 60;
  const v = Math.max(-lim, Math.min(lim, e || 0));
  const ang = (deg) => Math.PI / 2 - (deg / lim) * (Math.PI / 2); // 0° = góra, -60 lewo, +60 prawo
  const pt = (deg, r) => [cx + r * Math.cos(ang(deg)), cy - r * Math.sin(ang(deg))];
  const arc = (d0, d1, r) => {
    const [x0, y0] = pt(d0, r);
    const [x1, y1] = pt(d1, r);
    const large = 0;                  // łuk wskaźnika nigdy nie przekracza półokręgu
    const sweep = d1 > d0 ? 1 : 0;
    return `M${r1(x0)} ${r1(y0)} A${R} ${R} 0 ${large} ${sweep} ${r1(x1)} ${r1(y1)}`;
  };
  const col = v >= 0 ? C.toe : C.heel;
  const ticks = [-60, -45, -30, -15, 0, 15, 30, 45, 60].map((d) => {
    const [a, b] = pt(d, R + 14);
    const [c, dd] = pt(d, R + (d % 30 === 0 ? 24 : 20));
    return `<line x1="${r1(a)}" y1="${r1(b)}" x2="${r1(c)}" y2="${r1(dd)}" stroke="${C.line}" stroke-width="2" stroke-linecap="round"/>`;
  }).join('');
  const [nx, ny] = pt(v, R);
  const a = Math.round(Math.abs(e || 0));      // liczba prawdziwa, tylko łuk kończy się na 60°
  const side = a < 1 ? 'płasko' : v > 0 ? 'palce' : 'pięta';
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Krawędź ${a} stopni, ${side}">
    <path d="${arc(-lim, lim, R)}" fill="none" stroke="${C.track}" stroke-width="18" stroke-linecap="round"/>
    ${a >= 1 ? `<path d="${v > 0 ? arc(0, v, R) : arc(v, 0, R)}" fill="none" stroke="${col}" stroke-width="18" stroke-linecap="round"/>` : ''}
    ${ticks}
    <circle cx="${r1(nx)}" cy="${r1(ny)}" r="11" fill="${C.text}"/><circle cx="${r1(nx)}" cy="${r1(ny)}" r="5" fill="${C.card}"/>
    <text x="${cx}" y="${cy - 22}" text-anchor="middle" fill="${C.text}" font-size="54" font-weight="800" font-family="Manrope">${a}°</text>
    <text x="${cx}" y="${cy + 6}" text-anchor="middle" fill="${a < 1 ? C.dim : col}" font-size="15" font-weight="800" font-family="Manrope">${side}${sub ? ' · ' + sub : ''}</text>
    <text x="14" y="${H - 2}" fill="${C.heel}" font-size="12" font-weight="700" font-family="Manrope">pięta</text>
    <text x="${W - 14}" y="${H - 2}" text-anchor="end" fill="${C.toe}" font-size="12" font-weight="700" font-family="Manrope">palce</text>
  </svg>`;
}

// Pierścień z procentem
export function ring(pct, color, size = 64, label = '') {
  const r = 28; const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct || 0));
  return `<svg width="${size}" height="${size}" viewBox="0 0 72 72" role="img" aria-label="${label} ${p} procent">
    <circle cx="36" cy="36" r="${r}" fill="none" stroke="${C.track}" stroke-width="9"/>
    <circle cx="36" cy="36" r="${r}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round"
      stroke-dasharray="${r1((c * p) / 100)} ${r1(c)}" transform="rotate(-90 36 36)"/>
    <text x="36" y="41" text-anchor="middle" fill="${C.text}" font-size="16" font-weight="800" font-family="Manrope">${p}%</text>
  </svg>`;
}

// Duży pierścień z liczbą (rekord kąta)
export function bigRing(value, frac, color, text) {
  const r = 44; const c = 2 * Math.PI * r;
  return `<svg width="110" height="110" viewBox="0 0 110 110" role="img" aria-label="${text}">
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="${C.track}" stroke-width="10"/>
    <circle cx="55" cy="55" r="${r}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"
      stroke-dasharray="${r1(c * Math.max(0, Math.min(1, frac)))} ${r1(c)}" transform="rotate(-90 55 55)"/>
    <circle cx="55" cy="55" r="30" fill="#26272C"/>
    <text x="55" y="62" text-anchor="middle" fill="${C.text}" font-size="24" font-weight="800" font-family="Manrope">${value}</text>
  </svg>`;
}

// Wskaźnik "carving" (kreski po łuku), 0–100
export function carveDial(score) {
  const n = 31; const lit = Math.round((n * Math.max(0, Math.min(100, score || 0))) / 100);
  let s = '';
  for (let k = 0; k < n; k++) {
    const a = Math.PI * (1.17 - (1.34 * k) / (n - 1));
    const x1 = 52 + 40 * Math.cos(a); const y1 = 52 - 40 * Math.sin(a);
    const x2 = 52 + 48 * Math.cos(a); const y2 = 52 - 48 * Math.sin(a);
    s += `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" stroke="${k < lit ? C.lime : C.line}" stroke-width="2.4" stroke-linecap="round"/>`;
  }
  return `<svg width="104" height="104" viewBox="0 0 104 104" role="img" aria-label="Cięte skręty ${score} procent">${s}
    <text x="52" y="56" text-anchor="middle" fill="${C.text}" font-size="30" font-weight="800" font-family="Manrope">${score || 0}</text>
    <text x="52" y="74" text-anchor="middle" fill="${C.lime}" font-size="12" font-weight="700" font-family="Manrope">carving</text></svg>`;
}

// Suwak balansu krawędzi (palce - pięta), ±20°
export function balance(b) {
  const v = Math.max(-20, Math.min(20, b || 0));
  const x = 6 + ((v + 20) / 40) * 310;
  return `<svg viewBox="0 0 322 58" width="100%" role="img" aria-label="Balans krawędzi ${b} stopni">
    <defs><linearGradient id="bal" x1="0" x2="1"><stop offset="0" stop-color="${C.heel}"/><stop offset="0.5" stop-color="${C.lime}"/><stop offset="1" stop-color="${C.toe}"/></linearGradient></defs>
    <rect x="6" y="8" width="310" height="12" rx="6" fill="url(#bal)"/>
    <circle cx="${r1(x)}" cy="14" r="11" fill="${C.text}"/><circle cx="${r1(x)}" cy="14" r="5" fill="${C.card}"/>
    <g stroke="${C.line}" stroke-width="1.5"><line x1="6" y1="32" x2="6" y2="38"/><line x1="83" y1="32" x2="83" y2="38"/><line x1="161" y1="32" x2="161" y2="38"/><line x1="238" y1="32" x2="238" y2="38"/><line x1="316" y1="32" x2="316" y2="38"/></g>
    <g fill="${C.dim}" font-size="12" font-weight="600" font-family="Manrope" text-anchor="middle"><text x="14" y="54">-20°</text><text x="83" y="54">-10°</text><text x="161" y="54">0</text><text x="238" y="54">+10°</text><text x="306" y="54">+20°</text></g>
  </svg>`;
}

// Przekrój deski położonej pod kątem
export function boardSection(deg, side) {
  const d = Math.max(0, Math.min(80, deg || 0));
  const col = side === 'H' ? C.heel : C.toe;
  const a = (d * Math.PI) / 180;
  const ex = 30 + 60 * Math.cos(a); const ey = 100 - 60 * Math.sin(a);
  return `<svg width="150" height="112" viewBox="0 0 150 112" role="img" aria-label="Deska na krawędzi pod kątem ${d} stopni">
    <rect x="0" y="100" width="150" height="12" rx="6" fill="#26272C"/>
    <g transform="rotate(${-d} 30 100)"><rect x="30" y="94" width="104" height="12" rx="6" fill="${C.text}"/><rect x="30" y="94" width="14" height="12" rx="6" fill="${col}"/></g>
    <path d="M90 100 A60 60 0 0 0 ${r1(ex)} ${r1(ey)}" fill="none" stroke="${C.lime}" stroke-width="3" stroke-linecap="round"/>
    <text x="98" y="88" fill="${C.lime}" font-size="14" font-weight="800" font-family="Manrope">${d}°</text>
  </svg>`;
}

// Wykres krawędzi w czasie (mode 'e') albo przeciążeń (mode 'g')
export function runChart(run, mode = 'e') {
  const W = 330; const top = 4; const mid = 82; const bot = 160;
  const e5 = run.e5 || [];
  const dur = run.dur || e5.length / 5 || 1;
  const off = (run.tl0 || 0) / 1000;            // wykres zaczyna się tyle s po starcie zjazdu
  const X = (s) => r1(Math.max(0, Math.min(W, (s / dur) * W)));
  let body = '';
  if (mode === 'e') {
    const k = (mid - top) / 60;
    const pts = [`${X(off)},${mid}`];
    e5.forEach((v, i) => pts.push(`${X(off + i / 5)},${r1(mid - Math.max(-60, Math.min(60, v)) * k)}`));
    pts.push(`${X(off + e5.length / 5)},${mid}`);
    const P = pts.join(' ');
    body = `<defs>
        <clipPath id="ct"><rect x="0" y="0" width="${W}" height="${mid}"/></clipPath>
        <clipPath id="cb"><rect x="0" y="${mid}" width="${W}" height="${bot - mid}"/></clipPath>
        <linearGradient id="gt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.toe}" stop-opacity="0.9"/><stop offset="1" stop-color="${C.toe}" stop-opacity="0.15"/></linearGradient>
        <linearGradient id="gb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.heel}" stop-opacity="0.15"/><stop offset="1" stop-color="${C.heel}" stop-opacity="0.9"/></linearGradient>
      </defs>
      <polygon clip-path="url(#ct)" fill="url(#gt)" points="${P}"/>
      <polygon clip-path="url(#cb)" fill="url(#gb)" points="${P}"/>
      <g fill="${C.dim}" font-size="9" font-weight="700" font-family="Manrope"><text x="2" y="12">palce</text><text x="2" y="${bot - 4}">pięta</text></g>`;
    // najmocniej położony skręt
    let best = null;
    for (const t of run.tl || []) if (!best || t[2] > best[2]) best = t;
    if (best) {
      const y = mid - best[1] * Math.min(60, best[2]) * k;
      body += `<circle cx="${X(best[0] / 1000 + best[3] / 20)}" cy="${r1(y)}" r="5" fill="${C.text}" stroke="${best[1] > 0 ? C.toe : C.heel}" stroke-width="2.5"/>`;
    }
  } else {
    const g1 = run.g1 || [];
    const gmax = Math.max(2.5, ...g1.map((v) => v / 10));
    const bw = Math.max(1.5, W / Math.max(1, dur) - 1);
    body = g1.map((v, i) => {
      const h = ((v / 10) / gmax) * (bot - top);
      const c = v >= 30 ? C.orange : v >= 18 ? C.lime : C.violet;
      return `<rect x="${X(off + i)}" y="${r1(bot - h)}" width="${r1(bw)}" height="${r1(h)}" rx="1" fill="${c}"/>`;
    }).join('') + `<text x="2" y="12" fill="${C.dim}" font-size="9" font-weight="700" font-family="Manrope">max ${fmtNum(gmax, 1)} g</text>`;
  }
  // skoki
  for (const j of run.jumpList || []) {
    const s = (j.tsr - run.tsr) / 1000;
    body += `<rect x="${X(s) - 1}" y="${top}" width="3" height="${bot - top}" rx="1.5" fill="${C.lime}" opacity=".85"/>`;
  }
  // znaczniki skrętów
  const ticks = (run.tl || []).map((t) => `<line x1="${X(t[0] / 1000)}" y1="170" x2="${X(t[0] / 1000)}" y2="178" stroke="${t[1] > 0 ? C.toe : C.heel}" stroke-width="2" stroke-linecap="round"/>`).join('');
  return `<svg viewBox="0 0 ${W} 198" width="100%" role="img" aria-label="${mode === 'e' ? 'Kąt krawędzi w czasie' : 'Przeciążenia w czasie'}">
    ${body}
    ${mode === 'e' ? `<line x1="0" y1="${mid}" x2="${W}" y2="${mid}" stroke="${C.line}" stroke-width="1"/>` : ''}
    ${ticks}
    <text x="0" y="194" fill="${C.dim}" font-size="10" font-weight="600" font-family="Manrope">0:00</text>
    <text x="${W}" y="194" text-anchor="end" fill="${C.dim}" font-size="10" font-weight="600" font-family="Manrope">${fmtDur(dur)}</text>
  </svg>`;
}

// Mały łuk "lot"
export function airArc(frac) {
  const f = Math.max(0, Math.min(1, frac));
  const a = Math.PI * (1 - f);
  const x = 60 + 54 * Math.cos(a); const y = 40 - 34 * Math.sin(a);
  return `<svg width="120" height="44" viewBox="0 0 120 44" aria-hidden="true">
    <path d="M6 40 A54 34 0 0 1 114 40" fill="none" stroke="${C.track}" stroke-width="10" stroke-linecap="round"/>
    ${f > 0.01 ? `<path d="M6 40 A54 34 0 0 1 ${r1(x)} ${r1(y)}" fill="none" stroke="${C.violet}" stroke-width="10" stroke-linecap="round"/>` : ''}
  </svg>`;
}

// Łyżwy: kroki na minutę co 5 s (słupki) i znaczniki końca kółek
export function cadChart(s) {
  const W = 330; const top = 16; const bot = 150;
  const k5 = s.k5 || [];
  const dur = Math.max(5, s.dur || k5.length * 5);
  const X = (sec) => r1(Math.max(0, Math.min(W, (sec / dur) * W)));
  const cmax = Math.max(120, ...k5.map((v) => v * 12));
  const bw = Math.max(1.5, (5 / dur) * W - 1);
  let body = k5.map((v, i) => {
    const c = v * 12;
    const h = (c / cmax) * (bot - top);
    const col = c >= 130 ? C.orange : c >= 80 ? C.lime : C.violet;
    return c ? `<rect x="${X(i * 5)}" y="${r1(bot - h)}" width="${r1(bw)}" height="${r1(h)}" rx="1" fill="${col}"/>` : '';
  }).join('');
  for (const x of s.laps || []) {
    const e = (x.t - s.tsr) / 1000 + x.dur;
    body += `<line x1="${X(e)}" y1="158" x2="${X(e)}" y2="168" stroke="${C.toe}" stroke-width="2" stroke-linecap="round"/>`;
  }
  return `<svg viewBox="0 0 ${W} 190" width="100%" role="img" aria-label="Kroki na minutę w czasie jazdy">
    ${body}
    <text x="2" y="10" fill="${C.dim}" font-size="9" font-weight="700" font-family="Manrope">max ${Math.round(cmax)} kroków/min</text>
    <line x1="0" y1="${bot}" x2="${W}" y2="${bot}" stroke="${C.line}" stroke-width="1"/>
    <text x="0" y="186" fill="${C.dim}" font-size="10" font-weight="600" font-family="Manrope">0:00</text>
    <text x="${W / 2}" y="186" text-anchor="middle" fill="${C.toe}" font-size="10" font-weight="700" font-family="Manrope">| koniec kółka</text>
    <text x="${W}" y="186" text-anchor="end" fill="${C.dim}" font-size="10" font-weight="600" font-family="Manrope">${fmtDur(dur)}</text>
  </svg>`;
}

// Porównanie przejazdów: różnica czasu wzdłuż trasy (ujemna = szybciej niż porównywany)
export function ghostChart(cmp, L) {
  const W = 330; const top = 14; const bot = 150; const mid = (top + bot) / 2;
  if (!cmp.length) return '';
  const m = Math.max(1, ...cmp.map((p) => Math.abs(p[1])));
  const X = (s) => r1((s / Math.max(1, L)) * W);
  const Y = (d) => r1(mid - (d / m) * (mid - top));            // wolniej (plus) w górę
  const line = cmp.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join(' ');
  const area = (sign) => `M${X(cmp[0][0])} ${mid} ` + cmp.map((p) => `L${X(p[0])} ${Y(sign * p[1] > 0 ? p[1] : 0)}`).join(' ') + ` L${X(cmp[cmp.length - 1][0])} ${mid} Z`;
  const end = cmp[cmp.length - 1][1];
  return `<svg viewBox="0 0 ${W} 186" width="100%" role="img" aria-label="Różnica czasu wzdłuż trasy">
    <path d="${area(-1)}" fill="${C.lime}" opacity=".22"/>
    <path d="${area(1)}" fill="${C.heel}" opacity=".22"/>
    <line x1="0" y1="${mid}" x2="${W}" y2="${mid}" stroke="${C.line}" stroke-width="1"/>
    <path d="${line}" fill="none" stroke="${end <= 0 ? C.lime : C.heel}" stroke-width="2.5" stroke-linejoin="round"/>
    <text x="2" y="${top + 2}" fill="${C.heel}" font-size="10" font-weight="700" font-family="Manrope">+${fmtNum(m, 1)} s wolniej</text>
    <text x="2" y="${bot + 2}" fill="${C.lime}" font-size="10" font-weight="700" font-family="Manrope">−${fmtNum(m, 1)} s szybciej</text>
    <text x="0" y="182" fill="${C.dim}" font-size="10" font-weight="600" font-family="Manrope">start</text>
    <text x="${W}" y="182" text-anchor="end" fill="${C.dim}" font-size="10" font-weight="600" font-family="Manrope">meta · ${fmtNum(L / 1000, 2)} km</text>
  </svg>`;
}
