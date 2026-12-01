# Snow - wykrywanie: skręty, jazda / postój / wyciąg, zjazdy, skoki, wywrotki.
# Dostaje co obieg pętli gotowe wielkości z trackera, wypluwa raporty do self.out.
import time
import math
from array import array
import config as C
from lsm6ds3 import ODR

D2R = math.pi / 180
R2D = 180 / math.pi


class Detector:
    def __init__(self):
        self.out = []            # (słownik, czy_zapisać_w_pamięci)
        self.act = "postoj"      # co się teraz dzieje: jazda / postoj / wyciag
        self.run = None          # bieżący zjazd
        self.manual = False      # zjazd włączony ręcznie z telefonu
        self.runs = 0            # zjazdy od włączenia
        self.ride_s = 0.0
        self.idle_s = 0.0
        self.turn = None         # bieżący skręt
        self.last_turn = None    # kiedy skończył się ostatni skręt [ms]
        self.pending = []        # skręty tuż przed startem zjazdu
        self.crash = None        # podejrzenie wywrotki
        self.t_eval = self.t_tl = self.t_sec = None
        self.sec_g = 0.0
        self.sec_v = 0.0
        self.sec_n = 0

    def emit(self, d, store=False):
        self.out.append((d, store))

    # ---------- co obieg pętli ----------
    def update(self, now, e, g, vib, mot, gpk, wpk, tilt, flying):
        """e - krawędź [°], g - |a| wygładzone, vib - drgania [g], mot - średni obrót [°/s],
        gpk/wpk - szczyty od poprzedniego obiegu, tilt - odchylenie deski od poziomu [°]."""
        td = time.ticks_diff
        if self.t_eval is None:
            self.t_eval = self.t_tl = self.t_sec = now
        self._turns(now, e, g)
        if gpk > self.sec_g:
            self.sec_g = gpk
        self.sec_v += vib
        self.sec_n += 1
        self._crash(now, gpk, wpk, mot, vib, flying)
        r = self.run
        if r is not None and td(now, self.t_tl) >= 200:          # krawędź 5x na sekundę
            self.t_tl = now if td(now, self.t_tl) > 1000 else time.ticks_add(self.t_tl, 200)
            r["e5"].append(max(-127, min(127, int(e))))
        if td(now, self.t_sec) >= 1000:                            # co sekundę: g i drgania
            self.t_sec = now
            if r is not None:
                r["g1"].append(min(255, int(self.sec_g * 10 + 0.5)))
                r["v1"].append(min(255, int(self.sec_v / max(1, self.sec_n) * 100 + 0.5)))
                if self.sec_g > r["gmax"]:
                    r["gmax"] = self.sec_g
            self.sec_g = 0.0
            self.sec_v = 0.0
            self.sec_n = 0
        if td(now, self.t_eval) >= 500:                            # co pół sekundy: stan
            self.t_eval = now
            self._state(now, vib, mot, tilt)

    # ---------- skręty ----------
    def _turns(self, now, e, g):
        T = C.TURN_DEG
        if e > 80 or e < -80:               # deska do góry nogami (np. po wywrotce) - to nie skręt
            if self.turn:
                self._close_turn()
            return
        s = 1 if e > T else (-1 if e < -T else 0)
        tr = self.turn
        if s and (tr is None or tr["s"] != s):
            if tr:
                self._close_turn()
            tr = self.turn = {"s": s, "t0": now, "t1": now, "max": 0.0, "gm": 0.0, "se": 0.0, "sg": 0.0}
        if tr is None:
            return
        ae = e * tr["s"]
        if ae > 3:
            tr["t1"] = now
            if ae > tr["max"]:
                tr["max"] = ae
            if g > tr["gm"]:
                tr["gm"] = g
            if ae > 0.6 * tr["max"]:         # mocno zakręcona część skrętu:
                tr["se"] += 1 / math.cos(min(ae, 75) * D2R) - 1   # ile g "powinno" być przy cięciu
                tr["sg"] += g - 1                                 # ile g faktycznie jest
        elif time.ticks_diff(now, tr["t1"]) > 1500:     # deska płasko dłużej -> koniec skrętu
            self._close_turn()

    def _close_turn(self):
        tr = self.turn
        self.turn = None
        dur = time.ticks_diff(tr["t1"], tr["t0"]) / 1000
        mx = tr["max"]
        if mx < C.TURN_MIN_MAX or dur < 0.4:
            return
        # Cięty skręt na krawędzi e daje przeciążenie ok. 1/cos(e). Ześlizg - dużo mniej.
        c = tr["sg"] / tr["se"] if tr["se"] > 0.05 else 0.0
        c = max(0.0, min(1.0, c))
        side = "T" if tr["s"] > 0 else "H"
        self.last_turn = tr["t1"]
        self.emit({"t": "turn", "ms": tr["t0"], "s": side, "max": int(mx + 0.5),
                   "dur": round(dur, 1), "c": round(c, 2), "g": round(tr["gm"], 1)})
        rec = (tr["t0"], tr["s"], int(mx + 0.5), int(dur * 10 + 0.5), int(c * 100 + 0.5))
        if self.run is not None:
            self.run["turns"].append(rec)
        else:
            self.pending.append(rec)
            keep = (C.RUN_START_S + 5) * 1000
            self.pending = [p for p in self.pending if time.ticks_diff(tr["t1"], p[0]) < keep]

    # ---------- stan i zjazdy ----------
    def _state(self, now, vib, mot, tilt):
        td = time.ticks_diff
        moving = vib > C.VIB_MOVE
        turning = self.turn is not None or (self.last_turn is not None and td(now, self.last_turn) < 8000)
        if moving and (turning or mot > C.RIDE_DPS):
            act = "jazda"
        elif moving:          # sunie, ale bez skrętów: prosty odcinek zjazdu albo orczyk
            recent = self.last_turn is not None and td(now, self.last_turn) < 20000
            act = "jazda" if (self.act == "jazda" and recent) else "wyciag"
        elif C.LIFT_TILT < tilt < 110:
            act = "wyciag"    # deska wisi (krzesełko)
        else:
            act = "postoj"
        if act != self.act:
            self.act = act
            self.emit({"t": "state", "s": act, "ms": now})
        if self.run is None:
            self.ride_s = self.ride_s + 0.5 if act == "jazda" else 0.0
            if self.ride_s >= C.RUN_START_S:
                self.start_run(now, time.ticks_add(now, -int(self.ride_s * 1000)))
        elif not self.manual:
            if act == "jazda":
                self.idle_s = 0.0
                self.run["last"] = now
            else:
                self.idle_s += 0.5
                if self.idle_s >= C.RUN_END_S:
                    self.end_run(now)

    def start_run(self, now, t0, manual=False):
        if self.run is not None:
            return False
        self.runs += 1
        r = {"n": self.runs, "ms": t0, "tl0": time.ticks_diff(now, t0), "last": now,
             "jumps": 0, "air": 0.0, "crash": 0,
             "gmax": 0.0, "e5": array("b"), "g1": array("B"), "v1": array("B")}
        r["turns"] = [p for p in self.pending if time.ticks_diff(p[0], t0) > -2000]
        self.pending = []
        self.run = r
        self.manual = manual
        self.idle_s = 0.0
        self.ride_s = 0.0
        self.t_tl = now
        self.emit({"t": "run_start", "n": r["n"], "ms": t0, "manual": manual})
        return True

    def end_run(self, now):
        r = self.run
        if r is None:
            return False
        if self.turn:
            self._close_turn()
        self.run = None
        manual = self.manual
        self.manual = False
        self.idle_s = 0.0
        end = now if manual else r["last"]
        dur = time.ticks_diff(end, r["ms"]) / 1000
        cut = max(0, time.ticks_diff(now, end)) / 1000        # ogon bez jazdy - obcinamy
        e5, g1, v1 = list(r["e5"]), list(r["g1"]), list(r["v1"])
        if cut > 0:
            e5 = e5[:max(0, len(e5) - int(cut * 5))]
            g1 = g1[:max(0, len(g1) - int(cut))]
            v1 = v1[:max(0, len(v1) - int(cut))]
        turns = r["turns"]
        if not manual and len(turns) < 2 and dur < 60:
            self.runs -= 1
            self.emit({"t": "run_drop", "n": r["n"], "ms": r["ms"]})   # fałszywy alarm
            return False
        toe = [x for x in turns if x[1] > 0]
        heel = [x for x in turns if x[1] < 0]
        carved = sum(1 for x in turns if x[4] >= 60)
        self.emit({
            "t": "run", "n": r["n"], "ms": r["ms"], "dur": round(dur, 1),
            "turns": len(turns), "toe": len(toe), "heel": len(heel),
            "maxT": max([x[2] for x in toe] + [0]), "maxH": max([x[2] for x in heel] + [0]),
            "carve": int(100 * carved / len(turns)) if turns else 0,
            "gmax": round(r["gmax"], 1), "jumps": r["jumps"], "air": round(r["air"], 2),
            "crash": r["crash"], "vib": round(sum(v1) / max(1, len(v1)) / 100, 2),
            "tl0": r["tl0"], "e5": e5, "g1": g1, "v1": v1,
            "tl": [[time.ticks_diff(x[0], r["ms"]), x[1], x[2], x[3], x[4]] for x in turns],
        }, True)
        return True

    # ---------- skoki ----------
    def jump(self, now, t0, fl, sign):
        if self.run is None and self.act != "jazda":
            return                           # podskok w miejscu - nie liczymy
        air = fl["n"] / ODR
        d = {"t": "jump", "ms": t0, "air": round(air, 2),
             "h": int(9.81 * air * air / 8 * 100 + 0.5),          # cm, liczone jak na płaskim
             "to": [int(fl["to"][0]), int(fl["to"][1] * sign)],    # [nos, krawędź] na wybiciu
             "ld": [int(fl["ld"][0]), int(fl["ld"][1] * sign)],    # ... przy lądowaniu
             "spin": int(fl["spin"] * R2D),                        # obrót w locie [°]
             "imp": round(fl["imp"], 1),                           # uderzenie przy lądowaniu [g]
             "att": [[p, r * sign] for p, r in fl["att"]]}         # ułożenie co ok. 50 ms
        if self.run is not None:
            self.run["jumps"] += 1
            if air > self.run["air"]:
                self.run["air"] = air
        self.emit(d, True)

    # ---------- wywrotki (eksperymentalne) ----------
    def _crash(self, now, gpk, wpk, mot, vib, flying):
        td = time.ticks_diff
        c = self.crash
        if c is None:
            if not flying and (gpk > C.CRASH_G or wpk > C.CRASH_DPS):
                self.crash = {"ms": now, "imp": gpk, "still": None}
            return
        if gpk > c["imp"] and td(now, c["ms"]) < 1000:
            c["imp"] = gpk
        if td(now, c["ms"]) > 8000:
            self.crash = None
            return
        if wpk < 30 and 0.7 < gpk < 1.4:         # po uderzeniu deska nagle stoi / leży
            if c["still"] is None:
                c["still"] = now
            elif td(now, c["still"]) >= 2000:
                self.crash = None
                if self.run is not None or self.act == "jazda":
                    if self.run is not None:
                        self.run["crash"] += 1
                    self.emit({"t": "crash", "ms": c["ms"], "imp": round(c["imp"], 1)}, True)
        else:
            c["still"] = None
