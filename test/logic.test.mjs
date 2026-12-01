// Testy czystej logiki apki: node test/logic.test.mjs
import assert from 'node:assert/strict';
import {
  LineSplitter, parseLine, resolveTs, daySummary, gpsStats, plural, fmtDur, fmtNum, runTip, coachRunText, dayKey,
} from '../www/js/logic.js';

// składanie linii z paczek, także z przeciętym polskim znakiem
{
  const got = [];
  const s = new LineSplitter((l) => got.push(l));
  const bytes = new TextEncoder().encode('{"t":"msg","msg":"Zażółć"}\n{"t":"live","e":12}\n');
  for (let i = 0; i < bytes.length; i += 7) s.push(bytes.slice(i, i + 7));
  assert.equal(got.length, 2);
  assert.equal(parseLine(got[0]).msg, 'Zażółć');
  assert.equal(parseLine(got[1]).e, 12);
  assert.equal(parseLine('{zepsute'), null);
  assert.equal(parseLine('{"bez_t":1}'), null);
}

// czas raportu
{
  assert.equal(resolveTs({ ts: 5, ms: 1, b: 1 }, {}), 5);
  assert.equal(resolveTs({ ms: 1000, b: 2 }, { 2: 1764590000000 }), 1764590001000);
  assert.equal(resolveTs({ ms: 1000, b: 3 }, { 2: 1 }, 42), 42);
}

// polskie liczebniki i formaty
{
  assert.equal(plural(1, ['zjazd', 'zjazdy', 'zjazdów']), 'zjazd');
  assert.equal(plural(3, ['zjazd', 'zjazdy', 'zjazdów']), 'zjazdy');
  assert.equal(plural(12, ['zjazd', 'zjazdy', 'zjazdów']), 'zjazdów');
  assert.equal(plural(22, ['zjazd', 'zjazdy', 'zjazdów']), 'zjazdy');
  assert.equal(fmtDur(133), '2:13');
  assert.equal(fmtDur(3725), '1:02 h');
  assert.equal(fmtNum(1.94, 1), '1,9');
}

// GPS: prędkość i dystans tylko z czasu zjazdu
{
  const pts = [];
  for (let k = 0; k < 60; k++) pts.push({ t: 1000 * k, lat: 49.8 + k * 0.0001, lon: 19.5, alt: 900 - k, spd: 10, acc: 5 });
  const g = gpsStats(pts, 10000, 20000);
  assert.ok(Math.abs(g.vmax - 36) < 0.01);
  assert.ok(g.dist > 100 && g.dist < 120, `dystans ${g.dist}`);
  assert.equal(g.drop, 10);
}

// podsumowanie dnia
{
  const t0 = new Date(2026, 11, 5, 10, 0, 0).getTime();
  const reps = [
    { t: 'run', tsr: t0, dur: 60, turns: 10, toe: 5, heel: 5, maxT: 40, maxH: 30, carve: 80, gmax: 1.8 },
    { t: 'run', tsr: t0 + 600000, dur: 90, turns: 20, toe: 10, heel: 10, maxT: 50, maxH: 35, carve: 50, gmax: 2.2 },
    { t: 'jump', tsr: t0 + 30000, air: 0.6 },
    { t: 'crash', tsr: t0 + 650000, imp: 5 },
  ];
  const s = daySummary(reps, []);
  assert.equal(s.count, 2);
  assert.equal(s.turns, 30);
  assert.equal(s.carvePct, 60); // (8 + 10) / 30
  assert.equal(s.record.deg, 50);
  assert.equal(s.record.run, 2);
  assert.equal(s.balance, 13); // 45 - 32,5
  assert.equal(s.runs[0].jumpList.length, 1);
  assert.equal(s.air, 0.6);
  assert.equal(s.crashes, 1);
  assert.equal(dayKey(t0), '2026-12-05');
  assert.match(runTip(s.runs[1]), /pięcie/);
  assert.match(coachRunText({ ...s.runs[0], vmax: 41.6 }, 1), /Zjazd 1\. 1 minuta, 10 skrętów, 80 procent ciętych\. Palce 40 stopni, pięta 30\. Prędkość maksymalna 42/);
}

console.log('logic: OK');
