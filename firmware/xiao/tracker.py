# Snow - obróbka każdej próbki z czujnika (104 razy na sekundę):
#  - pion (który kierunek jest "do góry") z żyroskopu, poprawiany akcelerometrem
#  - drgania deski, średni obrót, szczyty przeciążeń
#  - loty (spadek swobodny): wybicie, ułożenie deski w powietrzu, obrót, lądowanie
import math
import struct
from lsm6ds3 import ODR, ACC_SCALE, GYRO_SCALE

DT = 1.0 / ODR
D2R = math.pi / 180
R2D = 180 / math.pi


class Tracker:
    def __init__(self, ff_g=0.35, ff_min_s=0.15):
        self.gi, self.ai = 0, 3          # w FIFO najpierw żyro, potem akcel
        self.u = [0.0, 0.0, 1.0]         # pion w osiach czujnika
        self.al = [0.0, 0.0, 1.0]        # wygładzony akcelerometr [g]
        self.bias = [0.0, 0.0, 0.0]      # dryf żyroskopu [LSB]
        self.mot = 0.0                   # średni obrót [rad/s]
        self.anl = 1.0                   # wolno wygładzone |a| (do drgań)
        self.vib2 = 0.0                  # drgania^2 (średnia)
        self.n = 0                       # licznik wszystkich próbek
        self.gpk = 0.0                   # szczyt |a| od ostatniego odczytu [g]
        self.wpk = 0.0                   # szczyt obrotu od ostatniego odczytu [rad/s]
        self.ff_g = ff_g
        self.ff_min = int(ff_min_s * ODR)
        self.xb = [1.0, 0.0, 0.0]        # osie deski w osiach czujnika
        self.yb = [0.0, 1.0, 0.0]
        self.zb = [0.0, 0.0, 1.0]
        self.as_ = 1.0                   # |a| wygładzone lekko (do lotu)
        self.ff = 0                      # ile próbek trwa lot
        self.gap = 0
        self.fl = None                   # dane bieżącego lotu
        self.land = None                 # lot po lądowaniu (czekamy na uderzenie)
        self.jumps = []                  # gotowe loty do odebrania
        self.arm = None                  # gdzie Snow jest względem środka deski [m, osie czujnika]

    def attitude(self, ux, uy, uz):
        """(pochylenie nosa, przechył w poprzek) deski w stopniach."""
        x, y, z = self.xb, self.yb, self.zb
        px = ux * x[0] + uy * x[1] + uz * x[2]
        py = ux * y[0] + uy * y[1] + uz * y[2]
        pz = ux * z[0] + uy * z[1] + uz * z[2]
        px = max(-1.0, min(1.0, px))
        return math.asin(px) * R2D, math.atan2(py, pz) * R2D

    def process(self, buf, k):
        unpack = struct.unpack_from
        sqrt = math.sqrt
        ux, uy, uz = self.u
        alx, aly, alz = self.al
        bx, by, bz = self.bias
        mot, anl, vib2, as_ = self.mot, self.anl, self.vib2, self.as_
        gpk, wpk = self.gpk, self.wpk
        gi, ai = self.gi, self.ai
        gs = GYRO_SCALE * D2R
        AS = ACC_SCALE
        dt = DT
        ka = dt / 0.05         # wygładzanie akcelerometru (50 ms)
        kc = dt / 1.5          # jak szybko akcelerometr poprawia pion (1,5 s)
        km = dt / 1.0          # średni obrót (1 s)
        kb = dt / 20.0         # dopasowanie dryfu żyroskopu na postoju (20 s)
        kl = dt / 0.3          # wolne |a| do drgań
        kv = dt / 1.0          # średnia drgań (1 s)
        still_w = 3.0 * D2R
        ffg = self.ff_g
        arm = self.arm
        G = 9.81
        for i in range(k):
            v = unpack("<6h", buf, i * 12)
            rx = v[gi]
            ry = v[gi + 1]
            rz = v[gi + 2]
            wx = (rx - bx) * gs
            wy = (ry - by) * gs
            wz = (rz - bz) * gs
            ax = v[ai] * AS
            ay = v[ai + 1] * AS
            az = v[ai + 2] * AS
            if arm:
                # Snow poza środkiem deski: w obrocie czuje siłę odśrodkową w x (w x r).
                # Odejmujemy ją, żeby w locie z obrotem był "lot", a nie ~1 g przy wiązaniu.
                rx_, ry_, rz_ = arm
                wr = wx * rx_ + wy * ry_ + wz * rz_
                w2 = wx * wx + wy * wy + wz * wz
                ax -= (wx * wr - rx_ * w2) / G
                ay -= (wy * wr - ry_ * w2) / G
                az -= (wz * wr - rz_ * w2) / G
            # pion obraca się razem z deską: du/dt = u x w
            nx = ux + (uy * wz - uz * wy) * dt
            ny = uy + (uz * wx - ux * wz) * dt
            uz = uz + (ux * wy - uy * wx) * dt
            ux = nx
            uy = ny
            alx += (ax - alx) * ka
            aly += (ay - aly) * ka
            alz += (az - alz) * ka
            an = sqrt(alx * alx + aly * aly + alz * alz)
            ar = sqrt(ax * ax + ay * ay + az * az)
            wn = sqrt(wx * wx + wy * wy + wz * wz)
            mot += (wn - mot) * km
            anl += (ar - anl) * kl
            d = ar - anl
            vib2 += (d * d - vib2) * kv
            if ar > gpk:
                gpk = ar
            if wn > wpk:
                wpk = wn
            # akcelerometr wskazuje pion tylko, gdy |a| ~ 1 g (nie w skręcie, nie w locie)
            if 0.92 < an < 1.08:
                c = kc / an
                ux += alx * c - ux * kc
                uy += aly * c - uy * kc
                uz += alz * c - uz * kc
                if wn < still_w:
                    bx += (rx - bx) * kb
                    by += (ry - by) * kb
                    bz += (rz - bz) * kb
            n = sqrt(ux * ux + uy * uy + uz * uz)
            ux /= n
            uy /= n
            uz /= n
            self.n += 1
            # ---- lot ----
            as_ += (ar - as_) * 0.5
            if as_ < ffg:
                if self.ff == 0:
                    p, r = self.attitude(ux, uy, uz)
                    self.fl = {"i0": self.n, "to": (p, r), "spin": 0.0, "att": [], "imp": 0.0}
                self.ff += 1 + self.gap
                self.gap = 0
            elif self.ff:
                self.gap += 1
                if ar > self.fl["imp"]:
                    self.fl["imp"] = ar
                if self.gap > 3:             # koniec lotu (kilka próbek z rzędu z "ciężarem")
                    if self.ff >= self.ff_min:
                        fl = self.fl
                        fl["n"] = self.ff
                        fl["ld"] = self.attitude(ux, uy, uz)
                        fl["win"] = 30       # przez 0,3 s szukamy uderzenia przy lądowaniu
                        self.land = fl
                    self.ff = 0
                    self.gap = 0
                    self.fl = None
            if self.ff:
                fl = self.fl
                fl["spin"] += (wx * ux + wy * uy + wz * uz) * dt
                if self.ff % 5 == 0 and len(fl["att"]) < 40:
                    p, r = self.attitude(ux, uy, uz)
                    fl["att"].append((int(p), int(r)))
            lf = self.land
            if lf:
                if ar > lf["imp"]:
                    lf["imp"] = ar
                lf["win"] -= 1
                if lf["win"] <= 0:
                    self.jumps.append(lf)
                    self.land = None
        self.u = [ux, uy, uz]
        self.al = [alx, aly, alz]
        self.bias = [bx, by, bz]
        self.mot, self.anl, self.vib2, self.as_ = mot, anl, vib2, as_
        self.gpk, self.wpk = gpk, wpk

    def take_peaks(self):
        """Szczyt |a| [g] i obrotu [°/s] od ostatniego wywołania."""
        g, w = self.gpk, self.wpk * R2D
        self.gpk = 0.0
        self.wpk = 0.0
        return g, w

    def edge(self):
        """Przechył deski w poprzek [°] względem poziomu."""
        return self.attitude(*self.u)[1]

    def tilt(self):
        """O ile normalna deski odchyla się od pionu [°]."""
        u, z = self.u, self.zb
        c = max(-1.0, min(1.0, u[0] * z[0] + u[1] * z[1] + u[2] * z[2]))
        return math.acos(c) * R2D

    def vib(self):
        return math.sqrt(self.vib2)

    def g_now(self):
        a = self.al
        return math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
