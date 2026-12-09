"""Import zjazdów z pliku GPX w Chrome (tylko do rozwoju, nie w CI).
Użycie: python3 test/ui_import.py <katalog_na_zrzuty>"""
import math
import os
import random
import subprocess
import sys
import time
from datetime import datetime, timezone

from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "www")
PORT = 8144

# dzień w Szczyrku 05.12: wyciąg, zjazd, wyciąg, zjazd (GPS co 1 s)
random.seed(4)
LAT0, LON0 = 49.70, 19.03
kx, ky = math.cos(math.radians(LAT0)) * 111320, 111320
t = datetime(2026, 12, 5, 9, 0, tzinfo=timezone.utc).timestamp()
x = y = 0.0
z = 900.0
nx = ny = nz = 0.0
pts = []
def go(sec, vx, vy, vz):
    global t, x, y, z, nx, ny, nz
    for i in range(sec):
        x += vx; y += vy; z += vz; t += 1
        nx = 0.8 * nx + random.uniform(-1, 1); ny = 0.8 * ny + random.uniform(-1, 1); nz = 0.9 * nz + random.uniform(-1, 1)
        wig = 3 * math.sin(i / 3) if vz < 0 else 0
        pts.append((t, LAT0 + (y + ny) / ky, LON0 + (x + nx + wig) / kx, z + nz))
for k in range(2):
    go(420, 0, 2.4, 0.95); go(60, 0.3, 0, 0); go(150, 1, -7, -2.6); go(90, 0, 0, 0)
gpx = os.path.join(OUT, "szczyrk.gpx")
XLSX = os.environ.get("XLSX")
with open(gpx, "w") as f:
    f.write('<?xml version="1.0"?><gpx version="1.1" creator="Slopes"><trk><trkseg>\n')
    for (tt, la, lo, al) in pts:
        f.write(f'<trkpt lat="{la:.7f}" lon="{lo:.7f}"><ele>{al:.1f}</ele><time>{datetime.fromtimestamp(tt, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}</time></trkpt>\n')
    f.write('</trkseg></trk></gpx>')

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
        pg.click("[data-act=imp-open]")
        pg.wait_for_timeout(300)
        pg.screenshot(path=f"{OUT}/1_arkusz.png")
        pg.set_input_files("#impFile", XLSX or gpx)
        pg.wait_for_timeout(2000)
        pg.screenshot(path=f"{OUT}/2_dzien.png", full_page=True)
        print("toast:", pg.evaluate("(document.querySelector('#toast')||{}).textContent"))
        pg.click("[data-act=open-run][data-no='2']")
        pg.wait_for_timeout(600)
        pg.screenshot(path=f"{OUT}/3_zjazd.png", full_page=True)
        pg.click("[data-act=run-3d]")
        pg.wait_for_timeout(500)
        print("toast 3d:", pg.evaluate("(document.querySelector('#toast')||{}).textContent"))
        # drugi import tego samego pliku: bez dubli
        pg.click("[data-view=day]") if pg.query_selector("[data-view=day]") else None
        pg.wait_for_timeout(400)
        pg.click("[data-act=imp-open]")
        pg.set_input_files("#impFile", gpx)
        pg.wait_for_timeout(1500)
        print("toast 2:", pg.evaluate("(document.querySelector('#toast')||{}).textContent"))
        print("trasy:", pg.evaluate("JSON.parse(localStorage.getItem('snow.routes') || '[]').map(r => [r.name, r.runs.length])"))
        b.close()
finally:
    srv.terminate()
print("błędy:", errors)
