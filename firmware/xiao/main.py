# Snow - tracker na deskę. XIAO ESP32-C3 + LSM6DS3.
# Urządzenie nie ma żadnej obsługi: samo wykrywa zjazdy, skręty, skoki i wywrotki,
# liczy z nich raporty i wysyła gotowe informacje do telefonu (Bluetooth "Snow").
# Raporty czekają w pamięci, dopóki apka ich nie odbierze. Opis komunikatów: PROTOKOL.md
#
# Komendy z telefonu (tekst):
#   status          - stan urządzenia
#   start / stop    - ręczny początek / koniec zjazdu (normalnie wykrywa się sam)
#   cal             - kalibracja 1/2: deska płasko, nie ruszać 5 s
#   cal gyro        - tylko dryf żyroskopu (np. przed łyżwami): Snow leży nieruchomo 3 s
#   cal nose        - kalibracja 2/2: podnieś przód deski (przednia noga) o 20-40° i trzymaj 5 s
#                     (dzięki temu Snow może być przyklejony w dowolnej pozycji, nawet do góry nogami)
#   stance regular / stance goofy - która noga z przodu (decyduje, która krawędź to palce)
#   arm 25          - Snow 25 cm od środka deski w stronę nosa (-25 = w stronę tyłu), poprawka na obroty
#   mode skate / mode snow - łyżwy (Snow w kieszeni: kroki, kółka; skate.py) albo deska
#   raw 30          - nagrywaj surowe dane z czujnika przez 30 min (do testów), "raw off" = stop
#   time 1764600000000 - aktualny czas z telefonu (ms od 1970), apka wysyła sama
#   sync 0          - wyślij zapisane raporty o numerze większym niż 0
#   files           - pliki w pamięci,  del raw / del events - usuń
#   sleep           - uśpij (budzi się na "wake" z apki albo przyciskiem RESET), opis w sleep.py
#   fw ...          - wgrywanie firmware'u z apki, opis w ota.py
#   help

# Najpierw sen: po krótkiej pobudce ze snu Snow tylko nasłuchuje apki i zasypia z powrotem,
# zanim wczytają się ciężkie moduły (krótsza pobudka = mniej baterii).
import sleep as Z
_BLE = Z.standby()

import time
import os
import math
import struct
import json
import sys
import machine
from machine import Pin, I2C
import config as C
from lsm6ds3 import LSM6DS3, ODR, ACC_SCALE, GYRO_SCALE
from tracker import Tracker
from detect import Detector
from skate import Skate

VERSION = "0.8.2"
AUTO_MIN = getattr(C, "AUTO_SLEEP_MIN", 30)   # config.py nie przychodzi z apki, więc nowe ustawienia mają domyślne
DATA = "data"
EVENTS = DATA + "/events.jsonl"
CAL_FILE = "snow_cal.json"
STATE_FILE = "snow_state.json"
HDR_FMT = "<4sBBH" + "f" * 11        # nagłówek pliku surowych danych: 52 B
SAMPLE = 12                          # 1 próbka: gx gy gz ax ay az (int16)
MAXN = 40                            # max próbek z jednego odczytu FIFO
CHUNK = 4096                         # zapis surowych danych paczkami po tyle bajtów
BYTES_PER_MIN = SAMPLE * ODR * 60
MIN_FREE = 64 * 1024
R2D = 180 / math.pi


def vnorm(v):
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def vunit(v):
    n = vnorm(v)
    return [v[0] / n, v[1] / n, v[2] / n]


def exists(path):
    try:
        os.stat(path)
        return True
    except OSError:
        return False


class Snow:
    def __init__(self):
        self.i2c = I2C(0, sda=Pin(C.I2C_SDA), scl=Pin(C.I2C_SCL), freq=C.I2C_FREQ)
        self.ble = None
        self.raw_f = None

    # ---------- start ----------
    def start(self):
        print("Snow", VERSION)
        self.stance = "regular"
        self.nose = None                 # kierunek nosa deski w osiach czujnika (z kalibracji 2/2)
        self.arm_cm = 0                  # odległość od środka deski wzdłuż nosa [cm]
        self.mode = "snow"               # snow = deska, skate = łyżwy
        self.adc = None
        if C.BAT_PIN is not None:
            from machine import ADC
            self.adc = ADC(Pin(C.BAT_PIN))
            try:
                self.adc.atten(ADC.ATTN_11DB)
            except Exception:
                pass
        self.imu = LSM6DS3(self.i2c)
        print("IMU:", self.imu.chip, hex(self.imu.addr), "| FIFO hurtem:", self.imu.burst)
        if not self.imu.fifo_ok:
            raise OSError("FIFO w IMU nie zbiera danych")
        try:
            if _BLE is not None:                  # obudzony z apki: to samo połączenie zostaje
                self.ble = _BLE
                self.ble.just_connected = self.ble.connected()   # od razu hello do apki
                print("Bluetooth: obudzony z apki")
            else:
                from ble_uart import BLEUART
                self.ble = BLEUART(C.BLE_NAME)
                print("Bluetooth: widoczny jako", C.BLE_NAME)
        except Exception as e:
            print("Bluetooth nie ruszył:", e)
            self.ble = None
        try:
            os.mkdir(DATA)
        except OSError:
            pass
        self.boot, self.seq = 0, 0
        try:
            with open(STATE_FILE) as f:
                d = json.load(f)
            self.boot, self.seq = int(d["boot"]), int(d["seq"])
        except Exception:
            pass
        self.boot += 1
        self.save_state()
        self.ota = None
        try:
            with open("fw.json") as f:
                self.fw = json.load(f).get("hash")
        except Exception:
            self.fw = None                         # wgrany kablem
        self.trial = exists("fw_trial")            # nowy firmware z apki, na próbę (ota.py, boot.py)
        self.wdt = machine.WDT(timeout=60000) if self.trial else None
        self.t_start = time.ticks_ms()

        self.buf = bytearray(MAXN * SAMPLE)
        self.bmv = memoryview(self.buf)
        self.wbuf = bytearray(CHUNK + MAXN * SAMPLE)
        self.wmv = memoryview(self.wbuf)
        self.wn = 0
        self.tr = Tracker(C.FF_G, C.FF_MIN_S)
        self.det = Detector()
        self.sk = Skate(self.tr)
        self.swapped = False
        self.up = [0.0, 0.0, 1.0]        # "góra deski" w osiach czujnika (kalibracja)
        self.load_cal()
        self.update_sign()
        self.make_frame()
        self.tr.sk = self.mode == "skate"
        self.ef = 0.0
        self.toff = None                 # różnica: czas telefonu - zegar Snow
        self.hello_at = None             # kiedy (ponownie) wysłać hello
        self.hello_n = 0
        self.sync = None                 # wysyłanie zapisanych raportów
        now = time.ticks_ms()
        self.t_info = self.t_live = now
        self.t_busy = now                # ostatnio: apka połączona albo jazda (do samouśpienia)
        self.raw_end = now
        self.raw_name = ""
        self.raw_n = 0
        self.raw_t0 = now
        self.raw_flush = now
        self.bat = None
        self.free = 0
        self.free_min = 0
        self.info()
        self.boot_cal()
        print("Gotowy. Start nr %d, zapisanych raportów: %d, wolne: ok. %d min surowych danych."
              % (self.boot, self.seq, self.free_min))

    # ---------- pliki stanu ----------
    def save_state(self):
        try:
            with open(STATE_FILE, "w") as f:
                json.dump({"boot": self.boot, "seq": self.seq}, f)
        except Exception:
            pass

    def load_cal(self):
        try:
            with open(CAL_FILE) as f:
                d = json.load(f)
            self.up = [float(x) for x in d["up"]]
            self.tr.bias = [float(x) for x in d["bias"]]
            self.nose = [float(x) for x in d["nose"]] if d.get("nose") else None
            self.stance = d.get("stance", "regular")
            self.arm_cm = float(d.get("arm", 0))
            self.mode = "skate" if d.get("mode") == "skate" else "snow"
        except Exception:
            pass

    def update_sign(self):
        """Która strona przechyłu to palce: regular (lewa noga z przodu) +1, goofy -1;
        EDGE_SIGN z config.py może to jeszcze odwrócić (zapasowo)."""
        base = 1 if C.EDGE_SIGN >= 0 else -1
        self.sign = base * (-1 if self.stance == "goofy" else 1)

    def save_cal(self):
        try:
            with open(CAL_FILE, "w") as f:
                json.dump({"up": self.up, "bias": self.tr.bias, "nose": self.nose, "stance": self.stance,
                           "arm": self.arm_cm, "mode": self.mode}, f)
        except Exception as e:
            print("Nie zapisałem kalibracji:", e)

    # ---------- kalibracja ----------
    def make_frame(self):
        z = vunit(self.up)
        n = self.nose or [float(v) for v in C.NOSE_AXIS]
        d = n[0] * z[0] + n[1] * z[1] + n[2] * z[2]
        x = [n[i] - d * z[i] for i in range(3)]
        if vnorm(x) < 0.3:
            raise ValueError("NOSE_AXIS prawie pionowo - popraw config.py")
        x = vunit(x)
        y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
        self.tr.xb, self.tr.yb, self.tr.zb = x, y, z
        a = getattr(self, "arm_cm", 0) / 100
        if getattr(self, "mode", "snow") == "skate":
            a = 0                        # w kieszeni nie ma "środka deski"
        self.tr.arm = [a * x[0], a * x[1], a * x[2]] if abs(a) > 0.02 else None

    def collect(self, ms):
        """Zbiera dane przez ms. Zwraca (średnie żyro [LSB], średni akcel [g], czy stało)."""
        imu = self.imu
        imu.fifo_restart()
        s = [0.0] * 6
        lo = [32767] * 6
        hi = [-32768] * 6
        cnt = 0
        t0 = time.ticks_ms()
        while time.ticks_diff(time.ticks_ms(), t0) < ms:
            time.sleep_ms(20)
            k = imu.read_fifo(self.buf, MAXN)
            for i in range(k):
                v = struct.unpack_from("<6h", self.buf, i * SAMPLE)
                for j in range(6):
                    x = v[j]
                    s[j] += x
                    if x < lo[j]:
                        lo[j] = x
                    if x > hi[j]:
                        hi[j] = x
                cnt += 1
        if cnt < 10:
            return None
        m = [x / cnt for x in s]
        # Która trójka to akcelerometr? Na postoju ma |a| = 1 g (ok. 2050 LSB), żyro ~0.
        one_g = 1 / ACC_SCALE
        n1, n2 = vnorm(m[0:3]), vnorm(m[3:6])
        if abs(n2 - one_g) < 0.2 * one_g and n1 < 0.3 * one_g:
            self.swapped = False
        elif abs(n1 - one_g) < 0.2 * one_g and n2 < 0.3 * one_g:
            self.swapped = True
        gi, ai = (3, 0) if self.swapped else (0, 3)
        self.tr.gi, self.tr.ai = gi, ai
        spread = max(hi[gi + j] - lo[gi + j] for j in range(3)) * GYRO_SCALE
        acc = [m[ai + j] * ACC_SCALE for j in range(3)]
        an = vnorm(acc)
        still = spread < 3.0 and 0.92 < an < 1.08
        aspread = max(hi[ai + j] - lo[ai + j] for j in range(3)) * ACC_SCALE
        return [m[gi + j] for j in range(3)], acc, still, spread, aspread

    def boot_cal(self):
        print("Kalibracja żyroskopu - nie ruszaj przez 2 s...")
        r = self.collect(1500)
        if r is None:
            raise OSError("IMU nie daje danych")
        g, a, still = r[0], r[1], r[2]
        if still:
            self.tr.bias = g
            self.save_cal()
            print("Żyroskop skalibrowany. Dryf [°/s]: %.2f %.2f %.2f" %
                  tuple(x * GYRO_SCALE for x in g))
        else:
            print("Ruszało się - biorę zapisaną kalibrację żyroskopu.")
        if vnorm(a) > 0.5:
            self.tr.u = vunit(a)
            self.tr.al = list(a)

    def calibrate_flat(self):
        """Krok 1/2: deska płasko. Zwraca True, gdy się udało."""
        self.end_all(time.ticks_ms())      # "zjazd" przy kalibracji to kręcenie Snowem w ręce
        if self.raw_f:
            self.say("Nie kalibruję w trakcie nagrywania raw")
            return False
        self.say("Kalibracja 1/2: deska płasko, nie ruszaj 5 s...")
        time.sleep_ms(2000)
        r = self.collect(3000)
        if r and r[2]:
            g, a = r[0], r[1]
            new_up = vunit(a)
            o = self.up
            if self.nose and (o[0] * new_up[0] + o[1] * new_up[1] + o[2] * new_up[2]) < 0.94:
                self.nose = None          # Snow przyklejony inaczej niż przy poprzedniej kalibracji (>20°)
            self.up = new_up
            self.tr.bias = g
            self.make_frame()
            self.tr.u = list(new_up)
            self.tr.al = list(a)
            self.ef = 0.0
            self.save_cal()
            self.say("Kalibracja 1/2 OK" + ("" if self.nose else ". Teraz krok 2: podnieś przód deski"))
            return True
        self.say("Kalibracja nieudana - coś się ruszało, spróbuj jeszcze raz")
        return False

    def calibrate_nose(self):
        """Krok 2/2: przód deski podniesiony. Pion przechyla się wtedy w stronę nosa,
        więc rzut pionu na płaszczyznę deski pokazuje, gdzie jest nos - niezależnie od tego,
        jak Snow jest przyklejony."""
        self.end_all(time.ticks_ms())
        if self.raw_f:
            self.say("Nie kalibruję w trakcie nagrywania raw")
            return
        self.say("Kalibracja 2/2: podnieś przód deski (przednia noga) i trzymaj 5 s...")
        time.sleep_ms(2000)
        r = self.collect(3000)
        # Tu liczy się tylko średni kierunek grawitacji, więc drżenie rąk przy trzymaniu deski nie
        # przeszkadza (uśrednia się). Odpada tylko wyraźne machanie albo przechylanie w trakcie.
        if not (r and r[3] < 60 and r[4] < 0.5 and 0.9 < vnorm(r[1]) < 1.1):
            self.say("Kalibracja nieudana - deska się bujała, trzymaj ją spokojniej (albo oprzyj przód o coś)")
            self.publish({"t": "cal", "step": "nose", "ok": False})
            return
        u2 = vunit(r[1])
        z = vunit(self.up)
        d = u2[0] * z[0] + u2[1] * z[1] + u2[2] * z[2]
        p = [u2[i] - d * z[i] for i in range(3)]
        ang = math.atan2(vnorm(p), d) * R2D
        if ang < 12:
            self.say("Za mało podniesiony przód (%d°). Podnieś o 20-40° i spróbuj jeszcze raz" % ang)
            self.publish({"t": "cal", "step": "nose", "ok": False})
            return
        if ang > 70:
            self.say("Deska prawie pionowo (%d°). Podnieś przód o 20-40°" % ang)
            self.publish({"t": "cal", "step": "nose", "ok": False})
            return
        self.nose = vunit(p)
        self.make_frame()
        self.ef = 0.0
        self.save_cal()
        self.say("Kalibracja gotowa: przód podniesiony o %d°. Snow wie, gdzie jest nos deski" % ang)
        self.publish({"t": "cal", "step": "nose", "ok": True, "deg": int(ang)})

    # ---------- wysyłanie ----------
    def say(self, txt):
        # do telefonu bez polskich znaków (paczki Bluetooth mogą je przeciąć w połowie)
        for a, b in zip("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ", "acelnoszzACELNOSZZ"):
            txt = txt.replace(a, b)
        self.publish({"t": "msg", "msg": txt})

    def publish(self, d, store=False):
        """Wysyła komunikat do telefonu; store=True - zapisuje go też w pamięci (raporty)."""
        if self.toff is not None and "ms" in d:
            d["ts"] = d["ms"] + self.toff
        if store:
            self.seq += 1
            line = '{"i":%d,"b":%d,%s' % (self.seq, self.boot, json.dumps(d)[1:])
            try:
                with open(EVENTS, "a") as f:
                    f.write(line + "\n")
                self.save_state()
            except Exception as e:
                print("Nie zapisałem raportu:", e)
        else:
            line = json.dumps(d)
        if d["t"] != "live" or C.LIVE_PRINT:
            print(line if len(line) < 160 else line[:150] + " ...")
        if self.ble and self.ble.connected():
            self.ble.send(line + "\n")

    def live(self, now):
        if self.mode == "skate":
            d = self.sk.live(now)
        else:
            det = self.det
            r = det.run
            d = {"t": "live", "ms": now, "s": det.act, "e": int(self.ef), "g": round(self.tr.g_now(), 1),
                 "run": r["n"] if r else 0,
                 "rt": time.ticks_diff(now, r["ms"]) // 1000 if r else 0,
                 "tn": len(r["turns"]) if r else 0}
        if self.raw_f:
            d["raw"] = max(0, time.ticks_diff(self.raw_end, now) // 60000 + 1)
        if self.bat is not None:
            d["bat"] = self.bat
        self.publish(d)

    def hello(self):
        self.publish({"t": "hello", "v": VERSION, "boot": self.boot, "ms": time.ticks_ms(),
                      "seq": self.seq, "imu": self.imu.chip, "fw": self.fw, "start": Z.START,
                      "stance": self.stance, "nose": self.nose is not None, "arm": self.arm_cm,
                      "mode": self.mode})

    # ---------- surowe dane ----------
    def raw_start(self, minutes):
        if self.raw_f:
            self.raw_end = time.ticks_add(time.ticks_ms(), minutes * 60000)
            self.say("Surowe dane: przedłużam do %d min od teraz" % minutes)
            return
        self.info()
        if self.free < 2 * MIN_FREE:
            self.say("Pamięć pełna - usuń stare surowe dane (del raw)")
            return
        mx = 0
        for nm in os.listdir(DATA):
            if nm.startswith("raw_") and nm.endswith(".bin"):
                try:
                    mx = max(mx, int(nm[4:-4]))
                except ValueError:
                    pass
        self.raw_name = "raw_%03d" % (mx + 1)
        f = open("%s/%s.bin" % (DATA, self.raw_name), "wb")
        flags = (1 if self.swapped else 0) | (2 if self.sign < 0 else 0) | (4 if self.mode == "skate" else 0)
        n = [float(v) for v in (self.nose or C.NOSE_AXIS)]
        b = [x * GYRO_SCALE for x in self.tr.bias]
        f.write(struct.pack(HDR_FMT, b"SNOW", 1, flags, ODR, ACC_SCALE, GYRO_SCALE,
                            self.up[0], self.up[1], self.up[2], n[0], n[1], n[2],
                            b[0], b[1], b[2]))
        now = time.ticks_ms()
        self.raw_f = f
        self.wn = 0
        self.raw_n = 0
        self.raw_t0 = self.raw_flush = now
        self.raw_end = time.ticks_add(now, minutes * 60000)
        self.say("Surowe dane: nagrywam %d min do %s (miejsca na ok. %d min)"
                 % (minutes, self.raw_name, self.free_min))

    def raw_store(self, k):
        L = k * SAMPLE
        self.wmv[self.wn:self.wn + L] = self.bmv[:L]
        self.wn += L
        self.raw_n += k
        if self.wn >= CHUNK:
            self.raw_f.write(self.wmv[:self.wn])
            self.wn = 0

    def raw_stop(self, why=""):
        f = self.raw_f
        if not f:
            return
        self.raw_f = None
        dur = time.ticks_diff(time.ticks_ms(), self.raw_t0)
        try:
            if self.wn:
                f.write(self.wmv[:self.wn])
            self.wn = 0
            f.write(struct.pack("<4sII", b"SEND", self.raw_n, dur))
        finally:
            f.close()
        self.say("Surowe dane: koniec %s (%d:%02d)%s" % (self.raw_name, dur // 60000,
                                                       dur // 1000 % 60, why))

    # ---------- komendy z telefonu ----------
    def command(self, c):
        now = time.ticks_ms()
        p = c.split()
        cmd = p[0].lower()
        arg = p[1].lower() if len(p) > 1 else ""
        sk = self.mode == "skate"
        if cmd == "start":
            if not (self.sk.start(now, manual=True) if sk else self.det.start_run(now, now, manual=True)):
                self.say("Jazda już trwa" if sk else "Zjazd już trwa")
        elif cmd == "stop":
            if not (self.sk.end(now) if sk else self.det.end_run(now)):
                self.say("Nie ma trwającej jazdy" if sk else "Nie ma trwającego zjazdu")
        elif cmd == "mode":
            m = {"skate": "skate", "lyzwy": "skate", "snow": "snow", "deska": "snow"}.get(arg)
            if m and m != self.mode:
                self.end_all(now)
                self.mode = m
                self.tr.sk = m == "skate"
                self.tr.nv = None            # kurs od nowa
                self.sk.e = None
                self.make_frame()
                self.save_cal()
                self.say("Tryb: łyżwy (Snow w kieszeni)" if m == "skate" else "Tryb: deska")
            elif not m:
                self.say("mode skate  albo  mode snow")
            self.publish({"t": "mode", "mode": self.mode})
        elif cmd in ("status", "s"):
            a = self.sk if sk else self.det
            r = self.sk.ses if sk else self.det.run
            d = {"t": "status", "v": VERSION, "boot": self.boot, "seq": self.seq, "s": a.act, "mode": self.mode,
                 "run": r["n"] if r else 0, "runs": self.sk.n if sk else self.det.runs,
                 "free_min": self.free_min, "raw": self.raw_name if self.raw_f else "",
                 "imu": self.imu.chip, "overruns": self.imu.overruns, "synced": self.toff is not None,
                 "stance": self.stance, "nose": self.nose is not None, "arm": self.arm_cm}
            if self.bat is not None:
                d["bat"] = self.bat
            self.publish(d)
        elif cmd == "cal":
            if arg == "nose":
                self.calibrate_nose()
            elif arg == "gyro":
                self.say("Kalibracja żyroskopu - nie ruszaj przez 3 s...")
                r = self.collect(3000)
                ok = bool(r and r[2])
                if ok:
                    self.tr.bias = r[0]
                    self.save_cal()
                self.publish({"t": "cal", "step": "gyro", "ok": ok})
                self.say("Żyroskop skalibrowany" if ok else "Ruszał się - połóż Snow na czymś stabilnym i spróbuj jeszcze raz")
            else:
                ok = self.calibrate_flat()
                self.publish({"t": "cal", "step": "flat", "ok": ok, "nose": self.nose is not None})
        elif cmd == "arm":
            try:
                cm = max(-80.0, min(80.0, float(arg)))
                self.arm_cm = cm
                self.make_frame()
                self.save_cal()
                self.say("Snow %d cm od środka deski (%s)" % (abs(cm), "w stronę nosa" if cm > 0 else "w stronę tyłu" if cm < 0 else "na środku"))
            except ValueError:
                self.say("arm <cm>, np. arm 25 albo arm -25")
            self.publish({"t": "arm", "cm": self.arm_cm})
        elif cmd == "stance":
            if arg in ("regular", "goofy"):
                self.stance = arg
                self.update_sign()
                self.save_cal()
                self.say("Ustawione: %s (%s noga z przodu)" % (arg, "lewa" if arg == "regular" else "prawa"))
            self.publish({"t": "stance", "stance": self.stance})
        elif cmd == "raw":
            if arg in ("off", "stop", "0"):
                if self.raw_f:
                    self.raw_stop()
                else:
                    self.say("Surowe dane nie są nagrywane")
            else:
                try:
                    m = int(arg)
                except ValueError:
                    self.say("Podaj minuty, np. raw 30")
                    return
                self.raw_start(max(1, min(m, 120)))
        elif cmd == "time":
            try:
                self.toff = int(arg) - now
                self.hello_at = None
                self.say("Czas zsynchronizowany")
            except ValueError:
                self.say("time <ms od 1970>")
        elif cmd == "hello":
            self.hello()
        elif cmd == "sync":
            try:
                self.sync = [int(arg) if arg else 0, 0]
            except ValueError:
                self.say("sync <numer>")
        elif cmd == "files":
            names = sorted(os.listdir(DATA))
            for n in names:
                self.say("%s %d kB" % (n, os.stat("%s/%s" % (DATA, n))[6] // 1024))
            self.info()
            self.say("plików %d, wolne ok. %d kB" % (len(names), self.free // 1024))
        elif cmd == "del":
            if arg == "raw":
                k = 0
                for n in os.listdir(DATA):
                    if n.startswith("raw_") and not (self.raw_f and n.startswith(self.raw_name)):
                        os.remove("%s/%s" % (DATA, n))
                        k += 1
                self.say("Usunięte surowe pliki: %d" % k)
            elif arg == "events":
                if exists(EVENTS):
                    os.remove(EVENTS)
                self.say("Usunięte zapisane raporty (numeracja leci dalej od %d)" % self.seq)
            else:
                self.say("del raw  albo  del events")
        elif cmd == "fw":
            self.fw_cmd(p[1:])
        elif cmd in ("sleep", "zzz"):
            self.go_sleep("app")
        elif cmd == "wake":
            self.hello()                  # już nie śpi
        elif cmd == "help":
            self.say("status start stop mode cal raw<min> raw_off time sync<nr> files del sleep fw")
        else:
            self.say("Nie znam komendy: %s (help)" % c)

    def pump_sync(self):
        """Wysyła zapisane raporty po kilka na obieg pętli (żeby nie zapchać pamięci)."""
        sy = self.sync
        if not self.ble.connected():
            self.sync = None
            return
        if self.ble.busy():
            return
        try:
            f = open(EVENTS)
        except OSError:
            f = None
        done = True
        if f:
            f.seek(sy[1])
            for _ in range(3):
                line = f.readline()
                if not line:
                    break
                done = False
                try:
                    i = int(line[5:line.index(",")])
                except ValueError:
                    i = 0
                if i > sy[0]:
                    self.ble.send(line if line.endswith("\n") else line + "\n")
            sy[1] = f.tell()
            f.close()
        if done:
            self.sync = None
            self.publish({"t": "sync_end", "seq": self.seq})

    # ---------- firmware z apki ----------
    def fw_cmd(self, p):
        if self.ota is None:
            import ota
            self.ota = ota.OTA()
            self.info()
        try:
            res = self.ota.command(p, self.free)
        except Exception as e:
            res = {"t": "fw", "err": "błąd w Snow: %s" % e}
        if res:
            self.publish(res)
        if res and res.get("ok") == "commit":
            print("Nowy firmware wgrany - restart")
            self.raw_stop(" - nowy firmware")
            t = time.ticks_ms()
            while self.ble and self.ble.queue and time.ticks_diff(time.ticks_ms(), t) < 2000:
                self.ble.pump()
                time.sleep_ms(20)
            time.sleep_ms(400)
            machine.reset()

    def trial_done(self):
        """Nowy firmware chodzi bez błędu: koniec próby (boot.py już nic nie przywróci)."""
        if self.trial:
            self.trial = False
            try:
                os.remove("fw_trial")
            except OSError:
                pass
            self.say("Nowy firmware %s działa" % VERSION)

    # ---------- sen ----------
    def end_all(self, now):
        """Kończy trwający zjazd / jazdę na łyżwach i wysyła raport."""
        for a, f in ((self.det, self.det.end_run), (self.sk, self.sk.end)):
            try:
                f(now)
            except Exception as e:
                print("Koniec jazdy:", e)
            for d, store in a.out:
                self.publish(d, store)
            del a.out[:]

    def go_sleep(self, why):
        """Kończy zjazd i nagrywanie, wysyła co zostało, wyłącza IMU i zasypia (sleep.py)."""
        now = time.ticks_ms()
        self.end_all(now)
        self.raw_stop(" - usypiam")
        self.trial_done()
        self.publish({"t": "sleeping", "why": why})
        print("Snow: zasypiam (%s)" % why)
        if self.ble:
            t = time.ticks_ms()
            while self.ble.queue and time.ticks_diff(time.ticks_ms(), t) < 2000:
                self.ble.pump()
                time.sleep_ms(20)
            time.sleep_ms(300)
            try:
                self.ble.ble.active(False)
            except Exception:
                pass
        try:
            self.imu.power_down()
        except Exception:
            pass
        Z.go(why)

    # ---------- pozostałe ----------
    def info(self):
        try:
            st = os.statvfs("/")
            self.free = st[0] * st[3]
        except Exception:
            self.free = 0
        self.free_min = self.free // BYTES_PER_MIN
        if self.adc:
            try:
                v = self.adc.read_uv() * C.BAT_DIVIDER / 1e6
                self.bat = max(0, min(100, int((v - 3.3) / 0.9 * 100)))
            except Exception:
                self.bat = None

    # ---------- pętla główna ----------
    def loop(self):
        imu, tr, det, ble, sk = self.imu, self.tr, self.det, self.ble, self.sk
        while True:
            if self.wdt:
                self.wdt.feed()
                if self.trial and time.ticks_diff(time.ticks_ms(), self.t_start) > 20000:
                    self.trial_done()
            k = imu.read_fifo(self.buf, MAXN)
            while k:
                tr.process(self.buf, k)
                if self.raw_f:
                    self.raw_store(k)
                if k < MAXN:
                    break
                k = imu.read_fifo(self.buf, MAXN)
            now = time.ticks_ms()
            gpk, wpk = tr.take_peaks()
            if self.mode == "skate":
                sk.update(now, gpk, wpk)
                for d, store in sk.out:
                    self.publish(d, store)
                del sk.out[:]
            else:
                self.ef += (tr.edge() * self.sign - self.ef) * 0.3
                det.update(now, self.ef, tr.g_now(), tr.vib(), tr.mot * R2D, gpk, wpk,
                           tr.tilt(), tr.ff > 0)
                while tr.jumps:
                    fl = tr.jumps.pop(0)
                    t0 = time.ticks_add(now, -int((tr.n - fl["i0"]) * 1000 / ODR))
                    det.jump(now, t0, fl, self.sign)
                for d, store in det.out:
                    self.publish(d, store)
                del det.out[:]
            if ble:
                if ble.just_connected:
                    # telefon włącza nasłuch chwilę po połączeniu - hello wysłane od razu
                    # by przepadło. Wysyłamy po 0,7 s i powtarzamy, aż apka odpowie 'time'.
                    ble.just_connected = False
                    self.hello_at = time.ticks_add(now, 700)
                    self.hello_n = 0
                if self.hello_at is not None and time.ticks_diff(now, self.hello_at) >= 0:
                    if ble.connected() and self.hello_n < 10:
                        self.hello()
                        self.hello_n += 1
                        self.hello_at = time.ticks_add(now, 1500)
                    else:
                        self.hello_at = None
                while ble.inbox:
                    self.command(ble.inbox.pop(0))
                if self.sync:
                    self.pump_sync()
                ble.pump()
            if time.ticks_diff(now, self.t_live) >= 1000:
                self.t_live = now
                self.live(now)
            if self.raw_f:
                if time.ticks_diff(now, self.raw_end) >= 0:
                    self.raw_stop()
                elif time.ticks_diff(now, self.raw_flush) > 5000:
                    self.raw_flush = now
                    self.raw_f.flush()
            if ((ble and ble.connected()) or det.run is not None or det.act != "postoj" or self.raw_f
                    or sk.ses is not None or sk.act != "postoj"):
                self.t_busy = now
            elif AUTO_MIN and time.ticks_diff(now, self.t_busy) > AUTO_MIN * 60000:
                self.go_sleep("auto")      # długo leży, a apki nie ma w pobliżu
            if time.ticks_diff(now, self.t_info) > 5000:
                self.t_info = now
                self.info()
                if self.raw_f and self.free < MIN_FREE:
                    self.raw_stop(" - pamięć pełna")
            time.sleep_ms(15)


def run():
    s = None
    try:
        s = Snow()
        s.start()
        s.loop()
    except KeyboardInterrupt:
        print("Snow: zatrzymany")
    except Exception as e:
        sys.print_exception(e)
        try:
            with open("error.txt", "w") as f:
                sys.print_exception(e, f)
        except Exception:
            pass
        if s is not None and s.ble:
            try:
                s.ble.send(json.dumps({"t": "error", "msg": str(e)}) + "\n")
                for _ in range(20):
                    s.ble.pump()
                    time.sleep_ms(20)
            except Exception:
                pass
        if exists("fw_trial"):         # nowy firmware z apki się wysypał: restart, boot.py policzy próbę
            time.sleep_ms(500)
            machine.reset()
    finally:
        if s is not None and s.raw_f:
            try:
                s.raw_stop()
            except Exception:
                pass


run()
