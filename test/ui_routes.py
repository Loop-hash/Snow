"""Podgląd tras i ducha w Chrome (tylko do rozwoju, nie w CI).
Wstrzykuje 3 zjazdy tą samą trasą z GPS (różne prędkości), potem jedzie czwarty "na żywo" z duchem.
Użycie: python3 test/ui_routes.py <katalog_na_zrzuty>"""
import json
import os
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "www")
PORT = 8143

SETUP = r"""
async () => {
  const store = await import('/js/store.js');
  const LAT0 = 49.68, LON0 = 19.03, kx = Math.cos(LAT0 * Math.PI / 180) * 111320, ky = 111320;
  let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const at = (s) => [s, 60 * Math.sin(s / 90)];
  const ride = (v, t0, slow) => { const pts = []; let s = -40;
    for (let t = 0; s <= 900; t++) { const vv = slow && s > 300 && s < 500 ? v * 0.6 : v; s += vv; const [x, y] = at(s);
      pts.push({ t: t0 + t * 1000, lat: LAT0 + (y + rnd() * 6) / ky, lon: LON0 + (x + rnd() * 6) / kx, acc: 5, spd: vv }); }
    return pts; };
  const now = Date.now(); const day0 = new Date(); day0.setHours(9, 0, 0, 0);
  const runs = [[10, false], [11.5, false], [10.5, true]];
  let i = 0;
  for (const [v, slow] of runs) {
    const t0 = day0.getTime() + i * 15 * 60000;
    const pts = ride(v, t0, slow);
    await store.addGps(pts);
    const dur = (pts[pts.length - 1].t - t0) / 1000;
    await store.putReport({ t: 'run', b: 1, i: 10 + i, ms: 1000 + i, tsr: t0, dur, turns: 12 + i, toe: 6, heel: 6, maxT: 40, maxH: 38,
      carve: 60, gmax: 1.8, e5: [], g1: [], v1: [] });
    i++;
  }
  return 'ok';
}
"""

srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(f"http://localhost:{PORT}/index.html")
        pg.wait_for_timeout(1500)
        print(pg.evaluate(SETUP))
        pg.reload()
        pg.wait_for_timeout(2500)
        info = pg.evaluate("JSON.parse(localStorage.getItem('snow.routes') || '[]').map(r => ({name: r.name, n: r.runs.length, best: r.best && r.best.time, times: r.runs.map(x => x.time)}))")
        print("trasy:", info)
        pg.click("[data-view=run]")
        pg.wait_for_timeout(600)
        pg.screenshot(path=f"{OUT}/1_zjazd.png", full_page=True)
        pg.click("[data-act=cmp][data-v=prev]") if pg.query_selector("[data-act=cmp][data-v=prev]") else None
        pg.wait_for_timeout(300)
        pg.click("[data-act=routes]")
        pg.wait_for_timeout(400)
        pg.click("[data-act=route-open]")
        pg.wait_for_timeout(400)
        pg.screenshot(path=f"{OUT}/2_trasa.png", full_page=True)
        # duch na żywo: czwarty przejazd, szybszy od rekordu
        pg.click("[data-view=day]")
        pg.wait_for_timeout(400)
        res = pg.evaluate(r"""() => {
          const LAT0 = 49.68, LON0 = 19.03, kx = Math.cos(LAT0 * Math.PI / 180) * 111320, ky = 111320;
          __snow.S.live = { t: 'live', s: 'jazda', e: 20, g: 1.2, run: 4, rt: 30, tn: 5 }; __snow.S.liveAt = Date.now() + 1e7;
          __snow.ghostStart(); let s = -40; const t0 = Date.now(); const out = [];
          for (let t = 0; s <= 600; t++) { s += 12; const x = s, y = 60 * Math.sin(s / 90);
            __snow.ghostPoint({ t: t0 + t * 1000, lat: LAT0 + y / ky, lon: LON0 + x / kx, acc: 5 });
            if (__snow.S.ghost) out.push(__snow.S.ghost.dt); }
          return { route: __snow.S.ghost && __snow.S.ghost.route.name, last: out[out.length - 1], n: out.length };
        }""")
        print("duch:", res)
        pg.wait_for_timeout(300)
        pg.screenshot(path=f"{OUT}/3_duch.png")
        b.close()
finally:
    srv.terminate()
print("BŁĘDY:", errors if errors else "brak")
