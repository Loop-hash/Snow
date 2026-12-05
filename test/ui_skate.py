"""Podgląd trybu łyżew w Chrome z udawanym Snowem (tylko do rozwoju, nie w CI).
Użycie: python3 test/ui_skate.py <events.jsonl z symulatora, scenariusz K> <katalog_na_zrzuty>
Udawany Snow 0.8 w trybie łyżew: hello z mode, raport jazdy z symulacji (przesunięty na "teraz"),
co sekundę stan na żywo, co kilka sekund kółko; odpowiada na mode / cal gyro."""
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
PORT = 8139

events = [json.loads(l) for l in open(EVENTS) if l.strip()]

MOCK = r"""
(() => {
  const EVENTS = __EVENTS__;
  const SIM_END = 392000;
  const now0 = Date.now();
  const off = now0 - SIM_END - 600000;        // jazda skończyła się 10 min temu
  window.__spoken = [];
  window.__sent = [];
  let notify = null;
  let mode = 'skate';
  const enc = new TextEncoder();
  const sendLine = (o) => {
    const b = enc.encode(JSON.stringify(o) + '\n');
    for (let i = 0; i < b.length; i += 20) {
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
      setTimeout(() => sendLine({ t: 'hello', v: '0.8', boot: 1, ms: SIM_END, seq: EVENTS.length, imu: 'LSM6DS3TR-C', fw: 'abcd1234', stance: 'regular', nose: true, arm: 0, mode }), 100);
      setInterval(() => {
        liveT += 1;
        const ms = SIM_END + (Date.now() - now0);
        if (mode === 'skate') {
          sendLine({ t: 'live', m: 'sk', ms, s: 'jazda', cad: 74 + (liveT % 5), run: 2, rt: 95 + liveT, st: 118 + 2 * liveT, lap: 2, hd: (liveT * 9) % 360, lt: liveT % 40, bat: 77, ts: Date.now() });
          if (liveT === 3) sendLine({ t: 'lap', ms, n: 3, dur: 38.4, st: 46, d: 1, ts: Date.now() });
        } else {
          sendLine({ t: 'live', ms, s: 'postoj', e: 0, g: 1.0, run: 0, rt: 0, tn: 0, bat: 77, ts: Date.now() });
        }
      }, 1000);
    },
    write: async (id, s, c, dv) => {
      const cmd = new TextDecoder().decode(dv).trim();
      window.__sent.push(cmd);
      if (cmd.startsWith('sync')) {
        const from = Number(cmd.split(' ')[1] || 0);
        EVENTS.filter((e) => e.i > from).forEach((e, k) => setTimeout(() => sendLine(fix(e)), 50 * k));
        setTimeout(() => sendLine({ t: 'sync_end', seq: EVENTS.length }), 50 * EVENTS.length + 50);
      } else if (cmd.startsWith('mode ')) {
        mode = cmd.split(' ')[1];
        sendLine({ t: 'msg', msg: mode === 'skate' ? 'Tryb: lyzwy (Snow w kieszeni)' : 'Tryb: deska' });
        sendLine({ t: 'mode', mode });
      } else if (cmd === 'cal gyro') {
        setTimeout(() => sendLine({ t: 'cal', step: 'gyro', ok: true }), 1500);
      }
    },
  };
  window.SnowNative = {
    Capacitor: { isNativePlatform: () => true, Plugins: {} },
    BleClient,
    textToDataView: (s) => new DataView(new TextEncoder().encode(s).buffer),
    TextToSpeech: { speak: async (o) => { window.__spoken.push(o.text); } },
  };
  localStorage.setItem('snow.deviceId', JSON.stringify('AA:BB'));
  localStorage.setItem('snow.coachLaps', 'true');
})();
""".replace("__EVENTS__", json.dumps(events))

srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
errors = []
S = "JSON.stringify({mode: __snow.S.mode, view: __snow.S.view, sk: __snow.S.sk && {n: __snow.S.sk.count, st: __snow.S.sk.st, laps: __snow.S.sk.laps, dist: Math.round(__snow.S.sk.dist), vmax: Math.round(__snow.S.sk.vmax), src: __snow.S.sk.src}, tab: document.querySelector('[data-view=run] span').textContent})"
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        pg.add_init_script(MOCK)
        pg.goto(f"http://localhost:{PORT}/index.html")
        pg.wait_for_timeout(5000)
        pg.screenshot(path=f"{OUT}/1_dzien_lod.png", full_page=True)
        print("dzień:", pg.evaluate(S))
        pg.click("[data-act=open-sk] >> nth=-1")
        pg.wait_for_timeout(500)
        pg.screenshot(path=f"{OUT}/2_jazda.png", full_page=True)
        print("jazda:", pg.evaluate(S))
        pg.click("[data-view=settings]")
        pg.wait_for_timeout(400)
        pg.click("[data-act=sk-lap][data-v='140']")
        pg.wait_for_timeout(300)
        pg.click("[data-act=cal-gyro]")
        pg.wait_for_timeout(2200)
        pg.screenshot(path=f"{OUT}/3_ustawienia.png", full_page=True)
        print("po kółku 140 m:", pg.evaluate(S))
        pg.click("[data-view=run]")
        pg.wait_for_timeout(400)
        pg.screenshot(path=f"{OUT}/4_jazda_140.png", full_page=True)
        pg.click("[data-view=settings]")
        pg.wait_for_timeout(300)
        pg.click("[data-act=mode][data-v=snow]")
        pg.wait_for_timeout(1500)
        pg.click("[data-view=day]")
        pg.wait_for_timeout(500)
        pg.screenshot(path=f"{OUT}/5_deska.png", full_page=True)
        print("po przełączeniu na deskę:", pg.evaluate(S))
        info = pg.evaluate("({sent: window.__sent, spoken: window.__spoken, skStride: localStorage.getItem('snow.skStride')})")
        print(json.dumps(info, ensure_ascii=False))
        b.close()
finally:
    srv.terminate()
print("BŁĘDY:", errors if errors else "brak")
