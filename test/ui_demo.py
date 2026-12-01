"""Podgląd apki w Chrome z udawanym Snowem i GPS (tylko do rozwoju, nie w CI).
Użycie: python3 test/ui_demo.py <events.jsonl z symulatora firmware> <katalog_na_zrzuty>
Udawany Snow: po połączeniu wysyła hello, odpowiada na sync raportami z symulacji
(przesuniętymi w czasie na "teraz") i co sekundę wysyła stan na żywo."""
import json
import os
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

EVENTS = sys.argv[1]
OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "www")
PORT = 8137

events = [json.loads(l) for l in open(EVENTS) if l.strip()]

MOCK = r"""
(() => {
  const EVENTS = __EVENTS__;
  const SIM_END = 226000;                     // ms zegara Snow na końcu symulacji
  const now0 = Date.now();
  const off = now0 - SIM_END;                 // zegar Snow -> czas rzeczywisty
  window.__spoken = [];
  window.__sent = [];
  let notify = null;
  const enc = new TextEncoder();
  const sendLine = (o) => {
    const b = enc.encode(JSON.stringify(o) + '\n');
    for (let i = 0; i < b.length; i += 20) {   // paczki po 20 B jak w BLE
      const c = b.slice(i, i + 20);
      notify && notify(new DataView(c.buffer));
    }
  };
  const fix = (e) => { const o = { ...e }; if ('ts' in o) o.ts = o.ms + off; return o; };
  let liveT = 0;
  const BleClient = {
    initialize: async () => {},
    isEnabled: async () => true,
    requestEnable: async () => {},
    requestDevice: async () => ({ deviceId: 'AA:BB', name: 'Snow' }),
    connect: async () => {},
    disconnect: async () => {},
    startNotifications: async (id, s, c, cb) => {
      notify = cb;
      setTimeout(() => sendLine({ t: 'hello', v: '0.3', boot: 1, ms: SIM_END + (Date.now() - now0), seq: EVENTS.length, imu: 'LSM6DS3TR-C' }), 100);
      setInterval(() => {
        liveT += 1;
        const e = Math.round(38 * Math.sin(liveT / 1.6));
        sendLine({ t: 'live', ms: SIM_END + (Date.now() - now0), s: 'jazda', e, g: 1.3, run: 3, rt: 40 + liveT, tn: 18 + Math.floor(liveT / 2), raw: 12, bat: 81, ts: Date.now() });
      }, 1000);
    },
    write: async (id, s, c, dv) => {
      const cmd = new TextDecoder().decode(dv).trim();
      window.__sent.push(cmd);
      if (cmd.startsWith('sync')) {
        const from = Number(cmd.split(' ')[1] || 0);
        EVENTS.filter((e) => e.i > from).forEach((e, k) => setTimeout(() => sendLine(fix(e)), 50 * k));
        setTimeout(() => sendLine({ t: 'sync_end', seq: EVENTS.length }), 50 * EVENTS.length + 50);
      } else if (cmd.startsWith('raw ')) {
        sendLine({ t: 'msg', msg: 'Surowe dane: nagrywam ' + cmd.split(' ')[1] + ' min do raw_002' });
      }
    },
  };
  const BackgroundGeolocation = {
    addWatcher: async (opts, cb) => {
      // ślad w dół stoku podczas obu zjazdów (ok. 10 m/s)
      const pts = [];
      for (let t = 10000; t <= 200000; t += 1000) {
        const riding = (t > 15000 && t < 58000) || (t > 160000 && t < 192000);
        pts.push({ time: t + off, latitude: 49.83 + t * 1e-7, longitude: 19.55 + (riding ? t * 2e-7 : 0), altitude: 900 - t / 1000, speed: riding ? 8 + 4 * Math.sin(t / 7000) : 0.3, accuracy: 6 });
      }
      setTimeout(() => pts.forEach((p) => cb(p)), 300);
      return 'w1';
    },
    removeWatcher: async () => {},
  };
  window.SnowNative = {
    Capacitor: { isNativePlatform: () => true, Plugins: {} },
    BleClient,
    textToDataView: (s) => new DataView(new TextEncoder().encode(s).buffer),
    TextToSpeech: { speak: async (o) => { window.__spoken.push(o.text); } },
    BackgroundGeolocation,
  };
  localStorage.setItem('snow.deviceId', JSON.stringify('AA:BB'));
})();
""".replace("__EVENTS__", json.dumps(events))

srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        pg.add_init_script(MOCK)
        pg.goto(f"http://localhost:{PORT}/index.html")
        pg.wait_for_timeout(11500)          # połączenie, sync, GPS zapisany (co 10 s)
        pg.evaluate("window.__snow && document.querySelector('[data-view=day]').click()")
        pg.wait_for_timeout(600)
        pg.screenshot(path=f"{OUT}/1_dzien.png", full_page=True)
        print("po starcie:", errors, pg.evaluate("JSON.stringify({link: window.__snow && window.__snow.S.link, runs: window.__snow && window.__snow.S.sum && window.__snow.S.sum.count, log: window.__snow && window.__snow.S.log})"))
        pg.click(".run-row >> nth=-1")      # najstarszy zjazd (lista od najnowszego)
        pg.wait_for_timeout(500)
        pg.screenshot(path=f"{OUT}/2_zjazd.png", full_page=True)
        pg.click("[data-act=chart][data-mode=g]")
        pg.wait_for_timeout(300)
        pg.screenshot(path=f"{OUT}/3_zjazd_g.png", full_page=True)
        pg.click("[data-view=settings]")
        pg.wait_for_timeout(400)
        pg.fill("#rawMin", "20")
        pg.click("[data-act=raw-start]")
        pg.wait_for_timeout(700)
        pg.screenshot(path=f"{OUT}/4_ustawienia.png", full_page=True)
        info = pg.evaluate("({sent: window.__sent, spoken: window.__spoken, last: localStorage.getItem('snow.lastSeq'), runs: window.__snow.S.sum && window.__snow.S.sum.count, vmax: window.__snow.S.sum && window.__snow.S.sum.vmax, dist: window.__snow.S.sum && window.__snow.S.sum.dist})")
        print(json.dumps(info, ensure_ascii=False, indent=1))
        b.close()
finally:
    srv.terminate()
print("BŁĘDY:", errors if errors else "brak")
