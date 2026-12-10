// Testy czystej logiki apki: node test/logic.test.mjs
import assert from 'node:assert/strict';
import {
  LineSplitter, parseLine, resolveTs, daySummary, gpsStats, plural, fmtDur, fmtNum, runTip, coachRunText, dayKey,
  skateSummary, skSpeed, rinkLap, skateTip, coachSkateText, coachLapText,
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

// łyżwy: raport z symulatora (6 kółek po ~42 s, sprint, przerwa w 4. kółku)
{
  const r = { t: 'skate', tsr: 1000, dur: 321, st: 352, mv: 277, cadmax: 170, cad: 76, spr: 1, tl: 1, tr: 1, falls: 1,
    laps: [[0, 409, 48, 1], [409, 419, 50, 1], [828, 425, 52, 1], [1253, 719, 50, 1], [1972, 418, 50, 1], [2390, 418, 50, 1]] };
  assert.equal(rinkLap(60, 30), 140);
  // znana długość kółka: krok z kółek, prędkość kółka = 140 m / czas
  const a = skateSummary([r, { t: 'run', tsr: 5 }], [], { lapM: 140 });
  assert.equal(a.count, 1);
  assert.equal(a.laps, 6);
  assert.equal(a.src, 'lap');
  assert.ok(Math.abs(a.strideCal - 2.8) < 0.01);              // 6 × 140 m / 300 kroków
  assert.ok(Math.abs(a.ses[0].laps[1].v - 12.0) < 0.1);       // 140 m w 41,9 s
  assert.equal(a.best.no, 1);
  assert.ok(a.vmax > 20 && a.vmax < 25);                       // sprint: krótsze kroki, nie 170/min × 2,8 m
  assert.ok(Math.abs(a.dist - 352 * 2.8) < 1);
  // bez długości kółka i bez GPS: domyślny krok 2,5 m albo wyuczony
  const b = skateSummary([r], [], {});
  assert.equal(b.src, 'def');
  assert.equal(b.dist, 880);
  assert.equal(skateSummary([r], [], { strideM: 3 }).dist, 1056);
  // GPS pod chmurką (dobry): dystans z GPS, krok z niego
  const pts = [];
  for (let i = 0; i <= 320; i++) pts.push({ t: 1000 + i * 1000, lat: 50 + (i * 3.1) / 111320, lon: 19, acc: 6, spd: 3.1 });
  const c = skateSummary([r], pts, {});
  assert.equal(c.src, 'gps');
  assert.ok(Math.abs(c.dist - 3.1 * 320) < 15);
  assert.equal(skSpeed(0, 2.5, 70), 0);
  assert.ok(Math.abs(skSpeed(72, 2.8, 72) - 12.1) < 0.1);
  assert.match(skateTip(a.ses[0]), /Wszystkie 6 kółek w jedną stronę/);
  assert.match(skateTip({ tl: 9, tr: 2, laps: [] }), /zwroty w prawo/);
  assert.equal(coachSkateText(a.ses[0], 1), 'Jazda 1. 5 minut, 352 kroki, 6 kółek. Najszybsze kółko 41 sekund. 1 upadek.');
  assert.equal(coachLapText({ n: 3, dur: 42 }, 140), 'Kółko 3, 42 sekundy. 12 kilometrów na godzinę.');
  assert.equal(coachLapText({ n: 4, dur: 23 }, 140), 'Kółko 4, 23 sekundy. 22 kilometry na godzinę.');
}

console.log('logic: OK');

{
  const { gLoad, dayPeakG } = await import('../www/js/logic.js');
  assert.equal(gLoad(1.0).n, 0);
  assert.equal(gLoad(2.0).label, '1 człowiek');                 // 2 g przy 70 kg: drugi człowiek
  assert.equal(gLoad(3.0).label, '2 osoby');                    // 140 kg
  assert.equal(gLoad(50, 70).label, '3 samochody');             // 3430 kg
  assert.equal(gLoad(50, 110).obj.id, 'slon');                  // 5390 kg
  assert.equal(gLoad(10).label, '1 koń');
  assert.equal(dayPeakG([{ t: 'run', gmax: 2.1, key: 'a' }, { t: 'jump', imp: 4.5, key: 'b' }]).src, 'przy lądowaniu skoku');
  console.log('gLoad: OK');
}

// Obelgi dnia
{
  const { roastDay, roastRun } = await import('../www/js/logic.js');
  const s = { count: 8, imu: 8, turns: 120, carved: 20, carvePct: 17, avgT: 34, avgH: 24, maxT: 48, maxH: 31, crashes: 2, vmax: 28, jumps: 0, air: 0, dist: 5400, gmax: 2.1, symmetry: 70, record: { deg: 48, run: 3 } };
  const a = roastDay(s, '2026-12-12', 0, true);
  assert.equal(a.length, 3);
  assert.deepEqual(roastDay(s, '2026-12-12', 0, true), a, 'ten sam dzień = te same obelgi');
  assert.notDeepEqual(roastDay(s, '2026-12-12', 1, true), a, 'jeszcze raz = inne');
  const soft = roastDay(s, '2026-12-12', 0, false).join(' ');
  assert.ok(!/kurw|chuj|jeb|gnoj|dup|gówno|pierd|sra|kibl/i.test(soft), 'łagodnie bez przekleństw: ' + soft);
  assert.equal(roastDay({ count: 0 }, 'x').length, 0);
  assert.ok(roastRun({ maxT: 50, maxH: 30, turns: 10, carve: 10, tsr: 5000 }).length > 5);
  for (let k = 0; k < 30; k++) for (const t of roastDay(s, 'd' + k, k, false)) assert.ok(!/kurw|chuj|jeb/i.test(t));
  console.log('roast: OK', a);
}
