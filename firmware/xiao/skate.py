# Snow - tryb łyżew. Snow w kieszeni spodni (na udzie), w dowolnym ułożeniu.
#
# Kroki: przy każdym odepchnięciu udo wychyla się i wraca. Tracker (tryb sk) liczy obrót uda
# w poziomie (bez skrętów całego ciała), a tu co sekundę szukamy osi, wokół której noga
# najbardziej się waha (oś główna, jak PCA). Obrót wokół tej osi to prawie sinusoida:
# jeden pełny cykl = jedno odepchnięcie tą nogą + jedno drugą, czyli 2 kroki.
# Kółka: tracker trzyma pełne ułożenie (pion i stały poziomy kierunek "północ"), a tu liczymy kurs
# jakiejś poziomej osi czujnika względem tej północy. Każde pełne 360° w jedną stronę to jedno kółko.
# (Sama suma obrotu wokół pionu nie wystarczy: udo w kieszeni zatacza pętle i przy każdym kroku
# dokłada kilka stopni "pozornego" obrotu.)
# Prędkości tu nie liczymy: apka mnoży kadencję przez długość kroku (z kółek, GPS albo domyślną).
import time
import math
import config as C
from lsm6ds3 import ODR

D2R = math.pi / 180
R2D = 180 / math.pi
TWO_PI = 2 * math.pi


def cfg(name, default):
    # config.py nie przychodzi z apki (OTA), więc wszystko ma tu swoją wartość domyślną
    return getattr(C, name, default)


MIN_W = cfg("SK_MIN_DPS", 20) * D2R       # najmniejszy próg wahnięcia nogi [rad/s]
START_N = cfg("SK_START_CYCLES", 5)       # tyle równych cykli nogi z rzędu = początek jazdy
END_S = cfg("SK_END_S", 45)               # tyle sekund bez kroku = koniec jazdy
MIN_ST = cfg("SK_MIN_STEPS", 20)          # krótsze "jazdy" są pomijane
SPRINT_SPM = cfg("SK_SPRINT_SPM", 130)    # sprint: od tylu kroków na minutę ...
SPRINT_N = cfg("SK_SPRINT_CYCLES", 4)     # ... przez tyle cykli nogi z rzędu
TURN_ON = 60 * D2R                        # ostry zwrot: obrót ciała szybszy niż ...
TURN_PK = cfg("SK_TURN_DPS", 140) * D2R   # ... ze szczytem ponad tyle °/s ...
TURN_DEG = cfg("SK_TURN_DEG", 70) * D2R   # ... i w sumie o co najmniej tyle stopni
FALL_G = cfg("SK_FALL_G", 3.5)            # upadek: uderzenie ponad tyle g, potem bezruch
K5_MAX = 1440                             # kroki co 5 s, najwyżej 2 h


class Skate:
    def __init__(self, tr):
        self.tr = tr
        self.out = []            # (słownik, czy_zapisać_w_pamięci)
        self.act = "postoj"      # jazda / postoj
        self.ses = None          # bieżąca jazda
        self.manual = False
        self.n = 0               # jazdy od włączenia
        self.yc = 0.0            # kurs (obrót wokół pionu) od ostatniego spokoju [rad]
        self.prev_i = None       # próbka poprzedniego cyklu nogi
        self.last = None         # [ms] ostatni cykl nogi
        self.pend = []           # równe cykle przed startem jazdy: (ms, kurs, okres)
        self.per = []            # ostatnie okresy cyklu [s]
        self.spr = None          # trwający sprint
        self.turn = None         # trwający szybki obrót ciała
        self.yq = 0.0            # kurs z ostatniej chwili bez szybkiego obrotu (początek zwrotu)
        self.fall = None         # podejrzenie upadku
        self.t_sec = None
        self.e = None            # oś czujnika, której kurs liczymy (prawie pozioma)
        self.hp = 0.0            # poprzedni kurs tej osi [rad]

    def emit(self, d, store=False):
        self.out.append((d, store))

    # ---------- co obieg pętli ----------
    def update(self, now, gpk, wpk):
        tr = self.tr
        td = time.ticks_diff
        self._heading()
        if tr.steps:
            for i in tr.steps:
                t = time.ticks_add(now, -int((tr.n - i) * 1000 / ODR))
                if self.prev_i is not None:
                    self._cycle(t, (i - self.prev_i) / ODR)
                self.prev_i = i
            del tr.steps[:]
        self._turn(now)
        self._fall(now, gpk, wpk)
        s = self.ses
        if s is not None:
            h = self.yc - s["yl"]
            if h >= TWO_PI or h <= -TWO_PI:
                d = 1 if h > 0 else -1
                s["yl"] += d * TWO_PI
                dur = td(now, s["lt"]) / 1000
                s["laps"].append([td(s["lt"], s["ms"]) // 100, int(dur * 10 + 0.5), s["lst"], d])
                s["lt"] = now
                s["lst"] = 0
                self.emit({"t": "lap", "ms": now, "n": len(s["laps"]), "dur": round(dur, 1),
                           "st": s["laps"][-1][2], "d": d})
        if self.t_sec is None or td(now, self.t_sec) >= 1000:
            self.t_sec = now
            self._axis()
            act = "jazda" if self.last is not None and td(now, self.last) < 3000 else "postoj"
            if act != self.act:
                self.act = act
                self.emit({"t": "state", "s": act, "ms": now})
            if s is not None:
                if not self.manual and td(now, s["last"]) > END_S * 1000:
                    self.end(now)
            elif not self.pend and self.turn is None and act == "postoj":
                self.yc = 0.0                       # spokój: kurs od zera (mniejsze liczby)

    def _heading(self):
        """Kurs osi e względem 'północy' trackera; dodaje zmianę do yc."""
        tr = self.tr
        n = tr.nv
        if n is None:
            return
        u = tr.u
        e = self.e
        if e is None or abs(e[0] * u[0] + e[1] * u[1] + e[2] * u[2]) > 0.85:
            # nowa oś: ta z osi czujnika, która jest najbardziej pozioma (kurs bez skoku)
            k = min(range(3), key=lambda i: abs(u[i]))
            e = [0.0, 0.0, 0.0]
            e[k] = 1.0
            self.e = e
            self.hp = self._ang(e, u, n)
            return
        h = self._ang(e, u, n)
        d = h - self.hp
        if d > math.pi:
            d -= TWO_PI
        elif d < -math.pi:
            d += TWO_PI
        self.hp = h
        self.yc += d

    @staticmethod
    def _ang(e, u, n):
        # świat w osiach czujnika: X = n, Y = u x n, Z = u
        y0 = u[1] * n[2] - u[2] * n[1]
        y1 = u[2] * n[0] - u[0] * n[2]
        y2 = u[0] * n[1] - u[1] * n[0]
        return math.atan2(e[0] * y0 + e[1] * y1 + e[2] * y2, e[0] * n[0] + e[1] * n[1] + e[2] * n[2])

    def _axis(self):
        """Oś, wokół której udo waha się najmocniej, i próg na cykl (ułamek amplitudy)."""
        tr = self.tr
        c0, c1, c2, c3, c4, c5 = tr.cv
        p0, p1, p2 = tr.sp
        lam = 0.0
        for _ in range(3):
            q0 = c0 * p0 + c3 * p1 + c4 * p2
            q1 = c3 * p0 + c1 * p1 + c5 * p2
            q2 = c4 * p0 + c5 * p1 + c2 * p2
            n = math.sqrt(q0 * q0 + q1 * q1 + q2 * q2)
            if n < 1e-9:
                return
            lam = n
            p0, p1, p2 = q0 / n, q1 / n, q2 / n
        tr.sp = [p0, p1, p2]
        tr.sth = max(MIN_W, 0.35 * math.sqrt(2 * lam))   # sinusoida: amplituda = RMS * sqrt(2)

    # ---------- cykle nogi ----------
    def _cycle(self, t, P):
        td = time.ticks_diff
        s = self.ses
        ok = 0.25 <= P <= 3.0
        if s is None:
            pd = self.pend
            if ok and pd and abs(P - pd[-1][2]) < 0.5 * pd[-1][2]:
                pd.append((t, self.yc, P))
            elif ok:
                self.pend = [(t, self.yc, P)]
            else:
                self.pend = []
            if len(self.pend) >= START_N:
                t0, _, P0 = self.pend[0]
                self.start(time.ticks_add(t0, -int(P0 * 1000)), self.pend)
            if ok:
                self.last = t
            return
        # w trakcie jazdy liczy się każdy cykl (próg amplitudy odsiewa drobne ruchy)
        self.last = t
        s["last"] = t
        s["st"] += 2
        s["lst"] += 2
        self._k5(s, t, 2)
        if ok:
            s["mv"] += P
            self.per.append(P)
            if len(self.per) > 4:
                self.per.pop(0)
            cad = self.cad()
            if cad > s["cadmax"] and len(self.per) >= 3:
                s["cadmax"] = cad
        fast = ok and 120 / P >= SPRINT_SPM
        sp = self.spr
        if fast:
            if sp is None:
                self.spr = {"t0": time.ticks_add(t, -int(P * 1000)), "t1": t, "n": 1}
            else:
                sp["t1"] = t
                sp["n"] += 1
        elif sp is not None:
            self._close_sprint()

    def _close_sprint(self):
        sp = self.spr
        self.spr = None
        s = self.ses
        if sp and s is not None and sp["n"] >= SPRINT_N:
            s["spr"] += 1
            s["sprs"] += time.ticks_diff(sp["t1"], sp["t0"]) / 1000

    def cad(self):
        """Kroki na minutę z ostatnich cykli nogi (1 cykl = 2 kroki)."""
        p = self.per
        return int(120 * len(p) / sum(p) + 0.5) if p else 0

    def _k5(self, s, t, k):
        i = time.ticks_diff(t, s["ms"]) // 5000
        if i < 0 or i >= K5_MAX:
            return
        k5 = s["k5"]
        while len(k5) <= i:
            k5.append(0)
        k5[i] = min(255, k5[i] + k)

    # ---------- jazda ----------
    def start(self, t0, pend=None, manual=False):
        if self.ses is not None:
            return False
        self.n += 1
        y0 = pend[0][1] if pend else self.yc
        s = {"n": self.n, "ms": t0, "last": t0, "st": 0, "lst": 0, "laps": [], "k5": [],
             "yl": y0, "y0": y0, "lt": t0, "mv": 0.0, "cadmax": 0, "spr": 0, "sprs": 0.0,
             "tl": 0, "tr": 0, "falls": 0}
        self.ses = s
        self.manual = manual
        self.per = []
        for t, y, P in pend or []:              # każdy z nich to pełny cykl nogi = 2 kroki
            s["st"] += 2
            s["lst"] += 2
            s["last"] = t
            self._k5(s, t, 2)
            s["mv"] += P
            self.per.append(P)
        self.per = self.per[-4:]
        self.pend = []
        self.emit({"t": "run_start", "n": s["n"], "ms": t0, "manual": manual, "m": "sk"})
        return True

    def end(self, now):
        s = self.ses
        if s is None:
            return False
        self._close_sprint()
        self.ses = None
        manual = self.manual
        self.manual = False
        end = now if manual else s["last"]
        dur = time.ticks_diff(end, s["ms"]) / 1000
        if not manual and s["st"] < MIN_ST:
            self.n -= 1
            self.emit({"t": "run_drop", "n": s["n"], "ms": s["ms"], "m": "sk"})
            return False
        k5 = s["k5"][:max(1, int(dur // 5) + 1)]
        mv = s["mv"]
        self.emit({
            "t": "skate", "n": s["n"], "ms": s["ms"], "dur": round(dur, 1),
            "st": s["st"], "lapn": len(s["laps"]), "laps": s["laps"],
            "cad": int(s["st"] * 60 / mv + 0.5) if mv > 5 else 0, "cadmax": s["cadmax"],
            "mv": int(mv + 0.5), "spr": s["spr"], "sprs": round(s["sprs"], 1),
            "tl": s["tl"], "tr": s["tr"], "falls": s["falls"],
            "yaw": int((self.yc - s["y0"]) * R2D), "k5": k5,
        }, True)
        return True

    def live(self, now):
        td = time.ticks_diff
        s = self.ses
        d = {"t": "live", "m": "sk", "ms": now, "s": self.act,
             "cad": self.cad() if self.last is not None and td(now, self.last) < 3000 else 0,
             "run": s["n"] if s else 0}
        if s:
            d["rt"] = td(now, s["ms"]) // 1000
            d["st"] = s["st"]
            d["lap"] = len(s["laps"])
            d["hd"] = int((self.yc - s["yl"]) * R2D)       # ile stopni bieżącego kółka
            d["lt"] = td(now, s["lt"]) // 1000            # czas bieżącego kółka [s]
        return d

    # ---------- ostre zwroty (hokej: zwroty, hamowania bokiem) ----------
    def _turn(self, now):
        a = abs(self.tr.yr)
        tn = self.turn
        if tn is None:
            if a > TURN_ON:
                self.turn = {"y0": self.yq, "pk": a, "ms": now}
            elif a < 0.5 * TURN_ON:
                self.yq = self.yc
            return
        if a > tn["pk"]:
            tn["pk"] = a
        if a < 0.5 * TURN_ON or time.ticks_diff(now, tn["ms"]) > 3000:
            self.yq = self.yc
            self.turn = None
            tot = self.yc - tn["y0"]
            s = self.ses
            if s is not None and abs(tot) >= TURN_DEG and tn["pk"] >= TURN_PK:
                if tot > 0:
                    s["tl"] += 1          # obrót przeciwnie do zegara (z góry) = w lewo
                else:
                    s["tr"] += 1

    # ---------- upadki ----------
    def _fall(self, now, gpk, wpk):
        td = time.ticks_diff
        c = self.fall
        if c is None:
            if gpk > FALL_G:
                self.fall = {"ms": now, "imp": gpk, "still": None}
            return
        if gpk > c["imp"] and td(now, c["ms"]) < 1000:
            c["imp"] = gpk
        if td(now, c["ms"]) > 6000:
            self.fall = None
            return
        if wpk < 30 and 0.7 < gpk < 1.4:
            if c["still"] is None:
                c["still"] = now
            elif td(now, c["still"]) >= 1500:
                self.fall = None
                s = self.ses
                if s is not None:
                    s["falls"] += 1
                    self.emit({"t": "fall", "ms": c["ms"], "imp": round(c["imp"], 1)})
        else:
            c["still"] = None
