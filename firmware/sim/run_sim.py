"""Symulator sprzętu Snow: odpala prawdziwy main.py w CPythonie na udawanym
XIAO (wirtualny zegar), udawanym LSM6DS3 (FIFO, wzór) i Bluetooth (telefon).
Scenariusz: dzień na stoku - zjazd z carvingiem i skokiem 180, postój, orczyk,
zjazd ześlizgami zakończony wywrotką.
Scenariusz S: sen i budzenie z apki (sleep, pobudki co 20 s, zzz, wake, samouśpienie).
Scenariusz F: firmware z apki przez Bluetooth (udane wgranie, potem zepsute i powrót do starego).
Scenariusz C: Snow przyklejony krzywo i do góry nogami; kalibracja 2-krokowa ma znaleźć nos i palce.
Scenariusz J: Snow na wiązaniu (27 cm od środka), dwa skoki 360; drugi już z poprawką "arm 27".
Scenariusz K: łyżwy, Snow w kieszeni krzywo: 6 kółek z przerwą, sprint, hamowanie, zwrot, upadek.
Użycie: python run_sim.py <A|B|S|F|C|J|K> <katalog_wyj>"""
import sys, os, io, math, random, struct, types, time, traceback, shutil, json

SCEN = sys.argv[1]
OUT = os.path.abspath(sys.argv[2])
XIAO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "xiao"))
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
os.chdir(OUT)
random.seed(1)

CFG = dict(
    A=dict(rollback=True, swap=False, odr=103.0),
    B=dict(rollback=False, swap=True, odr=104.6),
    S=dict(rollback=True, swap=False, odr=104.0),
    F=dict(rollback=True, swap=False, odr=104.0),
    C=dict(rollback=True, swap=False, odr=104.0),
    J=dict(rollback=True, swap=False, odr=104.0),
    K=dict(rollback=True, swap=False, odr=103.5),
)[SCEN]
END = 226.0 if SCEN in "AB" else 1000.0


class Clock:
    t = 0.0
clk = Clock()
events = []


def advance(dt):
    target = clk.t + dt
    while True:
        due = [e for e in events if e[0] <= target]
        if not due:
            break
        e = min(due, key=lambda x: x[0])
        events.remove(e)
        clk.t = max(clk.t, e[0])
        e[1]()
    clk.t = target
    if clk.t > END:
        raise KeyboardInterrupt


time.ticks_ms = lambda: int(clk.t * 1000)
time.ticks_diff = lambda a, b: a - b
time.ticks_add = lambda a, b: a + b
time.sleep_ms = lambda ms: advance(ms / 1000)
sys.print_exception = lambda e, f=sys.stdout: traceback.print_exception(type(e), e, e.__traceback__, file=f)

# ---------------- świat ----------------
BIAS = (0.8, -1.2, 0.5)


def carve(t, t0, amp, f, yaw):
    w = 2 * math.pi * f
    phi = amp * math.sin(w * (t - t0))
    return phi, amp * w * math.cos(w * (t - t0)), yaw * math.copysign(1, phi)


def motion(t):
    """(phi [°], phi' [°/s], obrót wokół pionu [°/s], siła właściwa [g] lub None, szum akcel [g], szum żyro)"""
    if SCEN in "SF":
        return 0, 0, 0, None, 0.003, 0.15                  # leży na biurku
    if SCEN == "J":
        for t0 in (20.0, 40.0):
            if t0 <= t < t0 + 0.9:                         # w powietrzu, obrót 400°/s wokół pionu
                w = math.radians(400)
                return 0, 0, 400, (-w * w * 0.27 / 9.81, 0.0, 0.0), 0.03, 0.5   # siła odśrodkowa przy wiązaniu
            if t0 + 0.9 <= t < t0 + 0.95:                  # lądowanie
                return 0, 0, 0, (0.0, 0.0, 4.0), 0.2, 2.0
        return 0, 0, 0, None, 0.003, 0.15
    if SCEN == "C":
        if 14 <= t < 22:                                   # przód deski podniesiony ~30° w rękach (krok 2/2): drży i się buja
            th = math.radians(30 + 3 * math.sin(2 * math.pi * 0.7 * t))
            return 0, 0, 0, (math.sin(th), 0.0, math.cos(th)), 0.03, 6.0
        if 28 <= t < 40:                                   # deska na palcach, 30° (regular)
            return 30, 0, 0, None, 0.003, 0.15
        if 46 <= t < 58:                                   # na piętach, 25°
            return -25, 0, 0, None, 0.003, 0.15
        return 0, 0, 0, None, 0.003, 0.15
    if 15 <= t < 35:                                   # zjazd 1: carving 40°
        phi, dphi, yaw = carve(t, 15, 40, 0.35, 40)
        return phi, dphi, yaw, (0.0, 0.0, 1 / math.cos(math.radians(phi))), 0.15, 2.0
    if 35 <= t < 35.8:                                 # skok z obrotem 180
        return 0, 0, 225, (0.0, 0.0, 0.0), 0.05, 0.5
    if 35.8 <= t < 35.85:                              # lądowanie
        return 0, 0, 0, (0.0, 0.2, 4.5), 0.2, 2.0
    if 35.85 <= t < 55.85:
        phi, dphi, yaw = carve(t, 35.85, 40, 0.35, 40)
        return phi, dphi, yaw, (0.0, 0.0, 1 / math.cos(math.radians(phi))), 0.15, 2.0
    if 100 <= t < 160:                                 # orczyk: sunie prosto, płasko
        return 0, 0, 0, None, 0.10, 2.0
    if 160 <= t < 185:                                 # zjazd 2: ześlizgi 25°, mało przeciążeń
        phi, dphi, yaw = carve(t, 160, 25, 0.4, 30)
        p = math.radians(phi)
        return phi, dphi, yaw, (0.0, math.sin(p) * 0.95, math.cos(p) * 1.05), 0.15, 2.0
    if 185 <= t < 185.4:                               # wywrotka: koziołek przez krawędź
        x = (t - 185) / 0.4
        phi = 180 * x
        p = math.radians(phi)
        return phi, 450, 0, (random.uniform(-2, 2), math.sin(p) * 3, math.cos(p) * 3 + 2), 0.8, 20
    if t >= 185.4:                                     # leży do góry nogami
        return 180, 0, 0, None, 0.003, 0.15
    return 0, 0, 0, None, 0.003, 0.15                  # stoi płasko


def MOUNT(v):
    """Osie deski -> osie czujnika: obrót o 120° wokół pionu deski, potem do góry nogami (wokół X)."""
    c, s_ = math.cos(math.radians(120)), math.sin(math.radians(120))
    x, y, z = c * v[0] - s_ * v[1], s_ * v[0] + c * v[1], v[2]
    return [x, -y, -z]


# ---------------- łyżwy (scenariusz K) ----------------
def Rx(a):
    c, s_ = math.cos(a), math.sin(a)
    return [[1, 0, 0], [0, c, -s_], [0, s_, c]]


def Ry(a):
    c, s_ = math.cos(a), math.sin(a)
    return [[c, 0, s_], [0, 1, 0], [-s_, 0, c]]


def Rz(a):
    c, s_ = math.cos(a), math.sin(a)
    return [[c, -s_, 0], [s_, c, 0], [0, 0, 1]]


def mm(A, B):
    return [[sum(A[i][k] * B[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def mv(A, v):
    return [A[i][0] * v[0] + A[i][1] * v[1] + A[i][2] * v[2] for i in range(3)]


def mT(A):
    return [[A[j][i] for j in range(3)] for i in range(3)]


POCKET = mm(Rz(math.radians(35)), mm(Rx(math.radians(100)), Ry(math.radians(-20))))   # Snow w kieszeni krzywo
R_P = (0.05, 0.08, -0.25)            # kieszeń względem biodra [m] (udo w dół)
LAP = [(11, 0), (3.5, 90), (3, 0), (3.5, 90), (11, 0), (3.5, 90), (3, 0), (3.5, 90)]   # 42 s, przeciwnie do zegara


def lap_heading(tau):
    n = int(tau // 42)
    r = tau - 42 * n
    h = 360.0 * n
    for d, turn in LAP:
        if r <= d:
            return h + turn * r / d
        r -= d
        h += turn
    return h


def smooth(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


# (od, do, rodzaj, f [Hz], th0, A_th, A_al, A_rho, V [m/s])
SK_SEG = [
    (0, 10, "siedzi", 0.25, 90, 0, 0, 0, 0),         # sznuruje łyżwy na ławce: udo leży, Snow w kieszeni
    (10, 15, "stoi", 0.3, 0, 1, 0, 0, 0),
    (15, 141, "kolka", 0.6, 20, 12, 12, 8, 3.4),
    (141, 171, "stoi", 0.3, 0, 1.5, 0, 0, 0),
    (171, 308, "kolka", 0.6, 20, 12, 12, 8, 3.4),
    (308, 316, "sprint", 1.4, 30, 20, 18, 12, 6.5),
    (316, 316.6, "hamuje", 0.0, 30, 0, 0, 0, 1.0),
    (316.6, 321, "jedzie", 0.6, 20, 12, 12, 8, 3.0),
    (321, 322.2, "zwrot", 0.6, 20, 12, 12, 8, 3.0),
    (322.2, 329, "jedzie", 0.6, 20, 12, 12, 8, 3.0),
    (329, 329.3, "upadek", 0.0, 90, 0, 0, 0, 0),
    (329.3, 337, "lezy", 0.0, 90, 0, 0, 0, 0),
    (337, 1e9, "stoi", 0.3, 0, 1, 0, 0, 0),
]
_ph = [0.0]
for _k in range(1, len(SK_SEG)):
    _ph.append(_ph[-1] + 2 * math.pi * SK_SEG[_k - 1][3] * (SK_SEG[_k - 1][1] - SK_SEG[_k - 1][0]))


def sk_seg(t):
    for k, sg in enumerate(SK_SEG):
        if sg[0] <= t < sg[1]:
            return k, sg
    return len(SK_SEG) - 1, SK_SEG[-1]


def sk_heading(t):
    if t < 15:
        return 0.0
    if t < 141:
        return lap_heading(t - 15)
    if t < 171:
        return 1080.0
    if t < 308:
        return 1080 + lap_heading(t - 171)
    h = 1080 + lap_heading(137)
    h += 90 * smooth((t - 316) / 0.6)            # hamowanie bokiem: obrót 90° w lewo
    h -= 180 * smooth((t - 321) / 1.2)           # ostry zwrot 180° w prawo
    return h


def sk_params(t):
    # kąty uda [rad] (zgięcie, odwiedzenie, skręt) i kurs ciała; parametry przechodzą płynnie (0,5 s)
    k, sg = sk_seg(t)

    def osc(j):          # wahnięcia nogi z odcinka j (faza leci dalej, także po jego końcu)
        g = SK_SEG[j]
        ph = _ph[j] + 2 * math.pi * g[3] * (t - g[0])
        return (g[5] * math.sin(ph), g[6] * math.sin(ph - math.radians(60)), g[7] * math.sin(ph + math.radians(30)))
    th0 = sg[4]
    o = osc(k)
    if k and t - sg[0] < 0.5:                       # płynne przejście (bez skoków prędkości kątowej)
        w = smooth((t - sg[0]) / 0.5)
        th0 = SK_SEG[k - 1][4] + (th0 - SK_SEG[k - 1][4]) * w
        op = osc(k - 1)
        o = [a * (1 - w) + b * w for a, b in zip(op, o)]
    if sg[2] == "upadek":
        th0 = 20 + 70 * smooth((t - 329) / 0.3)
    if sg[2] == "stoi" and k == len(SK_SEG) - 1:
        th0 = 90 * (1 - smooth((t - 337) / 1.0))     # wstaje z lodu
    th = th0 + o[0]
    al, rho = o[1], o[2]
    return math.radians(th), math.radians(al), math.radians(rho), math.radians(sk_heading(t))


def sk_R(t):
    th, al, rho, psi = sk_params(t)
    return mm(Rz(psi), mm(Ry(th), mm(Rx(al), Rz(rho))))


def sk_vel(t):
    k, sg = sk_seg(t)
    V = sg[8]
    if k and t - sg[0] < 0.5 and sg[2] != "hamuje":
        V = SK_SEG[k - 1][8] + (V - SK_SEG[k - 1][8]) * smooth((t - sg[0]) / 0.5)
    if sg[2] == "hamuje":
        V = 6.5 + (1.0 - 6.5) * smooth((t - 316) / 0.6)
        psi = math.radians(sk_heading(316))      # ślizg bokiem: jedzie dalej prosto
    else:
        psi = math.radians(sk_heading(t))
    return [V * math.cos(psi), V * math.sin(psi), 0.0]


def skate_sample(t):
    h = 0.002
    R0, Rp, Rm = sk_R(t), sk_R(t + h), sk_R(t - h)
    W = mm(mT(R0), [[(Rp[i][j] - Rm[i][j]) / (2 * h) for j in range(3)] for i in range(3)])
    Rws = mm(R0, POCKET)
    gyr_t = [W[2][1], W[0][2], W[1][0]]          # rad/s w osiach uda
    gyr = mv(mT(POCKET), gyr_t)
    pp, p0, pm = mv(Rp, R_P), mv(R0, R_P), mv(Rm, R_P)
    vp, vm = sk_vel(t + h), sk_vel(t - h)
    acc = [(pp[i] - 2 * p0[i] + pm[i]) / (h * h) + (vp[i] - vm[i]) / (2 * h) for i in range(3)]
    k, sg = sk_seg(t)
    if sg[2] in ("kolka", "jedzie", "sprint", "zwrot"):       # odepchnięcia: ciało przyspiesza
        f = sg[3]
        ps = math.radians(sk_heading(t))
        acc[0] += 0.8 * math.cos(2 * math.pi * 2 * f * t) * math.cos(ps)
        acc[1] += 0.8 * math.cos(2 * math.pi * 2 * f * t) * math.sin(ps)
    fw = [acc[0] / 9.81, acc[1] / 9.81, acc[2] / 9.81 + 1.0]
    if 329.25 <= t < 329.3:                       # uderzenie o lód
        fw = [fw[0] + 2.5, fw[1] - 1.5, fw[2] + 4.5]
    fs = mv(mT(Rws), fw)
    gn = 0.4 if sg[2] != "upadek" else 8.0
    acc_s = [fs[i] + random.gauss(0, 0.02) for i in range(3)]
    gyr_s = [math.degrees(gyr[i]) + BIAS[i] + random.gauss(0, gn) for i in range(3)]
    return acc_s, gyr_s


def sample(t):
    if SCEN == "K":
        acc, gyr = skate_sample(t)
        clip = lambda x: max(-32768, min(32767, int(round(x))))
        return [clip(x / 0.070) for x in gyr] + [clip(x / 0.000488) for x in acc]
    phi, dphi, dyaw, f, an, gn = motion(t)
    p = math.radians(phi)
    if f is None:
        f = (0.0, math.sin(p), math.cos(p))
    acc = [f[i] + random.gauss(0, an) for i in range(3)]
    gyr = [dphi + BIAS[0], dyaw * math.sin(p) + BIAS[1], dyaw * math.cos(p) + BIAS[2]]
    gyr = [g + random.gauss(0, gn) for g in gyr]
    if SCEN == "C":     # Snow na wiązaniu: obrócony o 120° wokół pionu i do góry nogami
        acc, gyr = [MOUNT(v) for v in (acc, gyr)]
    clip = lambda x: max(-32768, min(32767, int(round(x))))
    g = [clip(x / 0.070) for x in gyr]
    a = [clip(x / 0.000488) for x in acc]
    return a + g if CFG["swap"] else g + a


class FakeIMU:
    def __init__(self):
        self.regs = bytearray(128)
        self.fifo = []
        self.rpos = 0
        self.on = False
        self.next_t = 0.0
        self.over = False
        self.cur = [0] * 6
        self.cap = 2048

    def gen(self):
        if not self.on:
            self.cur = sample(clk.t)
            return
        while self.next_t <= clk.t:
            s = sample(self.next_t)
            self.cur = s
            for x in s:
                self.fifo.append(x & 0xFFFF)
            while len(self.fifo) > self.cap:
                del self.fifo[:6]
                self.over = True
            self.next_t += 1 / CFG["odr"]

    def write(self, reg, data):
        self.gen()
        for i, b in enumerate(data):
            r = reg + i
            self.regs[r] = b
            if r == 0x12 and b & 1:
                self.regs = bytearray(128); self.fifo = []; self.on = False
            if r == 0x0A:
                if b & 7 == 0:
                    self.fifo = []; self.on = False; self.rpos = 0; self.over = False
                elif b & 7 == 6:
                    self.on = True; self.next_t = clk.t + 1 / CFG["odr"]

    def read(self, reg, n):
        self.gen()
        out, a, st = [], reg, None
        for _ in range(n):
            if a == 0x0F:
                v = 0x6A
            elif 0x22 <= a <= 0x2D:
                v = struct.pack("<6h", *self.cur)[a - 0x22]
            elif 0x3A <= a <= 0x3D:
                if st is None:
                    nw = len(self.fifo)
                    st = [nw & 0xFF, ((nw >> 8) & 0x0F) | (0x40 if self.over else 0), self.rpos % 6, 0]
                    self.over = False
                v = st[a - 0x3A]
            elif a == 0x3E:
                v = self.fifo[0] & 0xFF if self.fifo else 0
            elif a == 0x3F:
                if self.fifo:
                    v = self.fifo.pop(0) >> 8
                    self.rpos += 1
                else:
                    v = 0
            else:
                v = self.regs[a]
            out.append(v)
            a = 0x3E if (a == 0x3F and CFG["rollback"]) else a + 1
        return bytes(out)


imu = FakeIMU()
devices = {0x6A: imu}


class Pin:
    IN, OUT, PULL_UP = 0, 1, 2

    def __init__(self, *a, **k):
        pass


class I2C:
    def __init__(self, *a, **k):
        pass

    def _cost(self, n):
        advance(0.00012 + n * 0.000025)

    def scan(self):
        return sorted(devices)

    def readfrom_mem(self, addr, reg, n):
        self._cost(n)
        return devices[addr].read(reg, n)

    def readfrom_mem_into(self, addr, reg, buf):
        self._cost(len(buf))
        buf[:] = devices[addr].read(reg, len(buf))

    def writeto_mem(self, addr, reg, data):
        self._cost(len(data))
        devices[addr].write(reg, bytes(data))


class DeepSleep(BaseException):
    pass


class RTC:
    mem = b""

    def memory(self, data=None):
        if data is None:
            return RTC.mem
        RTC.mem = bytes(data)


SLEEPS = []          # (czas, ms) każdego zaśnięcia
_reset = [1]


def deepsleep(ms=0):
    SLEEPS.append((round(clk.t, 2), ms))
    raise DeepSleep(ms)


class Reset(BaseException):
    pass


def reset():
    raise Reset()


class WDT:
    made = []

    def __init__(self, timeout=0):
        WDT.made.append(round(clk.t, 2))

    def feed(self):
        pass


machine = types.ModuleType("machine")
machine.Pin, machine.I2C, machine.SoftI2C = Pin, I2C, I2C
machine.RTC, machine.deepsleep, machine.reset, machine.WDT = RTC, deepsleep, reset, WDT
machine.PWRON_RESET, machine.DEEPSLEEP_RESET = 1, 4
machine.reset_cause = lambda: _reset[0]
machine.wake_reason = lambda: 4 if _reset[0] == 4 else 0
machine.TIMER_WAKE = 4
sys.modules["machine"] = machine

PHONE = []          # co dostał telefon (złożone linie)
_rx = [""]


class UUID:
    def __init__(self, s):
        self.s = s

    def __bytes__(self):
        return bytes.fromhex(self.s.replace("-", ""))[::-1]


class BLE:
    inst = None

    def __init__(self):
        BLE.inst = self
        self.h = None
        self.val = b""
        self.budget = 0

    def active(self, a=None):
        return True

    def config(self, **k):
        pass

    def irq(self, h):
        self.h = h

    def gatts_register_services(self, s):
        return ((1, 2),)

    def gatts_set_buffer(self, *a):
        pass

    def gap_advertise(self, interval, adv_data=None):
        assert len(adv_data) <= 31

    def gatts_read(self, h):
        return self.val

    def gatts_notify(self, c, h, data):
        assert len(data) <= 180
        # udajemy ograniczony bufor: max 6 paczek na 10 ms
        if random.random() < 0.05:
            raise OSError(12)
        _rx[0] += bytes(data).decode()
        while "\n" in _rx[0]:
            line, _rx[0] = _rx[0].split("\n", 1)
            PHONE.append((round(clk.t, 2), line))


bluetooth = types.ModuleType("bluetooth")
bluetooth.BLE, bluetooth.UUID = BLE, UUID
sys.modules["bluetooth"] = bluetooth


def connect(mtu=None):
    def f():
        BLE.inst.h(1, (1, 0, b""))
        if mtu:
            BLE.inst.h(21, (1, mtu))
    return f


def disconnect():
    BLE.inst.h(2, (1, 0, b""))


def write(txt):
    def f():
        BLE.inst.val = txt.encode()
        BLE.inst.h(3, (1, 2))
    return f


if SCEN in "AB":
    events += [(8.0, connect(185)), (8.5, write("time 1764590000000")), (9.0, write("raw 3")),
               (50.0, write("status")),
               (60.0, disconnect),                              # telefon traci zasięg
               (200.0, connect()),                              # wraca (MTU 20)
               (201.0, write("sync 0")),
               (215.0, write("files")), (216.0, write("bla"))]

sys.path.insert(0, XIAO)
out = io.StringIO()
real_stdout = sys.stdout


class Tee:
    def write(self, s):
        out.write(s)

    def flush(self):
        pass


sys.stdout = Tee()
if SCEN in "AB":
    try:
        import main  # noqa (uruchamia run())
    finally:
        sys.stdout = real_stdout
elif SCEN == "J":
    events += [(3.0, connect(185)), (3.5, write("time 1764590000000")), (30.0, write("arm 27"))]
    END = 50.0
    try:
        import main  # noqa
    finally:
        sys.stdout = real_stdout
    L = [(t, json.loads(l)) for t, l in PHONE]
    jumps = [(round(t, 1), d.get("spin"), d.get("air")) for t, d in L if d.get("t") == "jump"]
    arm = [d for _, d in L if d.get("t") == "arm"]
    print("skoki (czas, obrót, lot):", jumps, "| arm:", arm)
    ok = (not any(t < 30 for t, _, _ in jumps) and len([j for j in jumps if j[0] > 40]) == 1
          and abs(abs([j for j in jumps if j[0] > 40][0][1]) - 360) < 25 and arm and arm[0]["cm"] == 27)
    print("WIĄZANIE:", "OK" if ok else "BŁĄD")
    sys.exit(0 if ok else 1)
elif SCEN == "K":
    events += [(3.0, connect(185)), (3.5, write("time 1764590000000")), (5.0, write("mode skate")),
               (6.0, write("status")), (390.0, write("mode snow")), (391.0, write("status"))]
    END = 392.0
    try:
        import main  # noqa
    finally:
        sys.stdout = real_stdout
    with open("phone.txt", "w") as f:
        for t, l in PHONE:
            f.write("%7.2f  %s\n" % (t, l))
    open("console.txt", "w").write(out.getvalue())
    L = [(t, json.loads(l)) for t, l in PHONE]
    rep = [d for _, d in L if d.get("t") == "skate"]
    laps = [(round(t), d["n"], d["dur"], d["st"], d["d"]) for t, d in L if d.get("t") == "lap"]
    lv = lambda a, b, k: [d.get(k) for t, d in L if d.get("t") == "live" and a <= t <= b]
    modes = [d.get("mode") for _, d in L if d.get("t") in ("mode", "status")]
    early = [d for t, d in L if d.get("t") == "run_start" and t < 15]
    print("kółka (czas, nr, s, kroki, kier.):", laps)
    print("kadencja: kółka", sorted(set(lv(60, 130, "cad"))), "sprint", lv(312, 316, "cad"),
          "| w przerwie", sorted(set(lv(146, 168, "cad"))), "| stan w przerwie", sorted(set(lv(146, 168, "s"))))
    print("tryb:", modes, "| start za wcześnie:", early)
    r = rep[0] if rep else {}
    if rep:
        print("raport: %s" % {k: v for k, v in r.items() if k not in ("k5", "laps")})
        print("k5 (pierwsze 12):", r["k5"][:12], "len", len(r["k5"]))
    exp_cyc = (126 + 137) * 0.6 + 8 * 1.4 + (329 - 316.6) * 0.6
    print("oczekiwane kroki ok. %d" % (2 * exp_cyc))
    ok = (len(rep) == 1 and not early and modes[:2] == ["skate", "skate"] and modes[-2:] == ["snow", "snow"]
          and r["lapn"] == 6 and all(x[4] == 1 for x in laps) and len(laps) == 6
          and abs(r["st"] - 2 * exp_cyc) <= 0.08 * 2 * exp_cyc
          and abs(r["yaw"] - 2070) <= 60
          and r["spr"] >= 1 and r["tl"] == 1 and r["tr"] == 1 and r["falls"] == 1
          and 60 <= r["cad"] <= 85 and r["cadmax"] >= 150
          and all(abs(x[2] - 42) <= 3 for k, x in enumerate(laps) if k not in (0, 3))
          and abs(laps[3][2] - 72) <= 3 and all(c == 0 for c in lv(146, 168, "cad")))
    print("ŁYŻWY:", "OK" if ok else "BŁĄD")
    sys.exit(0 if ok else 1)
elif SCEN == "C":
    events += [(3.0, connect(185)), (3.5, write("time 1764590000000")), (4.0, write("cal")),
               (15.0, write("cal nose")), (60.0, write("stance goofy")), (61.0, write("status"))]
    END = 62.0
    try:
        import main  # noqa
    finally:
        sys.stdout = real_stdout
    L = [(t, json.loads(l)) for t, l in PHONE]
    cal = [d for _, d in L if d.get("t") == "cal"]
    e = lambda a, b: [d["e"] for t, d in L if d.get("t") == "live" and a <= t <= b]
    toe, heel, flat = e(36, 40), e(54, 58), e(24, 27)
    st = [d for _, d in L if d.get("t") == "status"]
    with open("phone.txt", "w") as f:
        for t, l in PHONE:
            f.write("%7.2f  %s\n" % (t, l))
    open("console.txt", "w").write(out.getvalue())
    print("kalibracja:", cal)
    print("płasko:", flat, "| palce:", toe, "| pięty:", heel, "| po goofy:", st and (st[-1]["stance"], st[-1]["nose"]))
    ok = (len(cal) == 2 and cal[0]["ok"] and cal[1]["ok"] and abs(cal[1]["deg"] - 30) <= 2
          and toe and all(27 <= v <= 31 for v in toe) and heel and all(-27 <= v <= -22 for v in heel)
          and flat and all(abs(v) <= 2 for v in flat) and st and st[-1]["stance"] == "goofy")
    print("KALIBRACJA:", "OK" if ok else "BŁĄD")
    sys.exit(0 if ok else 1)
elif SCEN == "F":
    import zlib, base64, glob, importlib
    sys.dont_write_bytecode = True
    for f in glob.glob(os.path.join(XIAO, "*.py")):          # Snow ma swoje pliki w katalogu symulacji
        shutil.copy(f, OUT)
    sys.path[0] = OUT
    LOG = []
    MODS = ("boot", "main", "sleep", "ble_uart", "ota", "tracker", "detect", "lsm6ds3", "config", "nowy")

    def boot(label, evs):
        for m in MODS:
            sys.modules.pop(m, None)
        importlib.invalidate_caches()
        PHONE.clear(); _rx[0] = ""
        BLE.inst = None
        t0 = clk.t
        events[:] = [(t0 + dt, f) for dt, f in evs]
        try:
            import boot  # noqa
            import main  # noqa
            how = "koniec"
        except Reset:
            how = "restart"
        except DeepSleep:
            how = "sen"
        except KeyboardInterrupt:
            how = "koniec symulacji"
        except Exception as e:                       # na XIAO: konsola, a po minucie watchdog
            advance(60)
            how = "wysypany (%s), watchdog" % type(e).__name__
        lines = [json.loads(l) for _, l in PHONE]
        ts = [d.get("t") for d in lines]
        LOG.append((label, round(t0, 1), round(clk.t - t0, 1), how, " ".join(t for i, t in enumerate(ts) if t != "live" or (i and ts[i - 1] != "live"))))
        return how, lines

    def answer_hello():
        def f():
            if any('"hello"' in l for _, l in PHONE):
                write("time 1764590000000")()
            else:
                events.append((clk.t + 0.3, f))
        return f

    def ota(files, h, at):
        """Telefon jak apka: begin / w (po 150 B base64) / end dla każdego pliku, potem commit."""
        evs, t = [], at
        for name, data in files.items():
            evs.append((t, write("fw begin %s %d %08x" % (name, len(data), zlib.crc32(data))))); t += 0.05
            for i in range(0, len(data), 150):
                evs.append((t, write("fw w " + base64.b64encode(data[i:i + 150]).decode()))); t += 0.03
            evs.append((t, write("fw end"))); t += 0.05
        evs.append((t, write("fw commit " + h)))
        return evs

    good = open(os.path.join(OUT, "tracker.py"), "rb").read() + b"\n# wersja z apki\n"
    bad = b"raise RuntimeError('zepsuty tracker')\n" + good
    # 1. zwykły start, apka wgrywa poprawiony tracker.py i nowy plik
    how1, l1 = boot("wgranie z apki", [(3.0, connect(185)), (3.3, answer_hello())] +
                    ota({"tracker.py": good, "nowy.py": b"X = 1\n"}, "aaaa1111", 6.0))
    # 2. restart po wgraniu: próba, po 20 s koniec próby
    how2, l2 = boot("start na próbę", [(3.0, connect(185)), (3.3, answer_hello()), (30.0, write("sleep"))])
    trial_after_ok = os.path.exists("fw_trial")
    # 3. wgranie zepsutego tracker.py
    how3, l3 = boot("zepsute wgranie", [(3.0, connect(185)), (3.3, answer_hello())] + ota({"tracker.py": bad}, "bbbb2222", 6.0))
    # 4-7. zepsuty kod nie wstaje: 3 próby, potem boot.py przywraca poprzedni i restartuje
    hows = [boot("próba %d" % k, [])[0] for k in (1, 2, 3, 4)]
    # 8. po przywróceniu działa poprzednia wersja (z apki, aaaa1111)
    how8, l8 = boot("po przywróceniu", [(3.0, connect(185)), (3.3, answer_hello()), (8.0, write("sleep"))])
    sys.stdout = real_stdout
    for r in LOG:
        print("%-18s t=%6.1f  trwało %5.1f s  -> %-34s do telefonu: %s" % r)
    fwr = [d for d in l1 if d.get("t") == "fw"]
    hello2 = [d for d in l2 if d.get("t") == "hello"]
    hello8 = [d for d in l8 if d.get("t") == "hello"]
    tr = open("tracker.py", "rb").read()
    print("odpowiedzi fw:", [d.get("ok") or d.get("err") for d in fwr])
    print("hello po wgraniu fw=%s, po przywróceniu fw=%s; tracker z apki: %s; nowy.py: %s; watchdog: %d razy" % (
        hello2 and hello2[0].get("fw"), hello8 and hello8[0].get("fw"), tr.endswith(b"# wersja z apki\n"), os.path.exists("nowy.py"), len(WDT.made)))
    ok = (how1 == "restart" and [d.get("ok") for d in fwr] == ["begin", "file", "begin", "file", "commit"]
          and hello2 and hello2[0].get("fw") == "aaaa1111" and not trial_after_ok
          and any(d.get("t") == "msg" and "dzia" in d.get("msg", "") for d in l2)
          and how3 == "restart" and all("watchdog" in h for h in hows[:3]) and hows[3] == "restart"
          and how8 == "sen" and hello8 and hello8[0].get("fw") == "aaaa1111"
          and tr.endswith(b"# wersja z apki\n") and not tr.startswith(b"raise") and not os.path.exists("fw_trial")
          and os.path.exists("nowy.py"))
    print("FIRMWARE Z APKI:", "OK" if ok else "BŁĄD")
    open("console.txt", "w").write(out.getvalue())
    sys.exit(0 if ok else 1)
else:
    import config
    config.AUTO_SLEEP_MIN = 0.5            # samouśpienie po 30 s (zamiast 30 min), żeby symulacja była krótka
    LOG = []

    def boot(label, evs):
        """Jedno uruchomienie main.py: od włączenia albo pobudki do zaśnięcia (albo końca symulacji)."""
        for m in ("boot", "main", "sleep", "ble_uart"):
            sys.modules.pop(m, None)
        PHONE.clear(); _rx[0] = ""
        BLE.inst = None
        t0 = clk.t
        events[:] = [(t0 + dt, f) for dt, f in evs]
        n0 = len(SLEEPS)
        try:
            import boot  # noqa (jak na XIAO: najpierw boot.py, potem main.py)
            import main  # noqa
            how = "koniec"
        except DeepSleep:
            how = "sen %d s" % (SLEEPS[-1][1] // 1000)
        except KeyboardInterrupt:
            how = "koniec symulacji"
        lines = [l for _, l in PHONE]
        ts = [json.loads(l).get("t") for l in lines]
        LOG.append((label, round(t0, 1), round(clk.t - t0, 2), how, " ".join(t for i, t in enumerate(ts) if t != "live" or (i and ts[i - 1] != "live"))))
        return how, lines

    def answer_sleeping(word):
        """Telefon: gdy Snow powie 'sleeping', odpowiada word."""
        def f():
            if any('"sleeping"' in l for _, l in PHONE):
                write(word)()
            else:
                events.append((clk.t + 0.3, f))
        return f

    def answer_hello():
        """Telefon jak apka: na 'hello' odsyła czas."""
        def f():
            if any('"hello"' in l for _, l in PHONE):
                write("time 1764590000000")()
            else:
                events.append((clk.t + 0.3, f))
        return f

    # 1. zwykły start, apka łączy się i usypia Snow
    how1, l1 = boot("start", [(8.0, connect(185)), (8.3, answer_hello()), (12.0, write("sleep"))])
    # 2. pobudka, apki nie ma: po ~2,5 s z powrotem spać
    _reset[0] = 4; advance(20)
    how2, l2 = boot("pobudka bez apki", [])
    # 3. pobudka, apka jest i mówi "śpij dalej"
    advance(20)
    how3, l3 = boot("pobudka, apka: zzz", [(0.8, connect(185)), (1.0, answer_sleeping("zzz"))])
    # 4. pobudka, apka chce go obudzić; potem apka znika, Snow leży -> sam zasypia po 30 s
    advance(20)
    how4, l4 = boot("pobudka, apka: wake", [(0.8, connect(185)), (1.0, answer_sleeping("wake")), (1.2, answer_hello()),
                                             (10.0, disconnect)])
    why4 = json.load(open("sleep.json")).get("why") if os.path.exists("sleep.json") else None
    # 5. RESET przyciskiem po zaśnięciu: zwykły start mimo zapisanego snu
    _reset[0] = 1; advance(20)
    how5, l5 = boot("RESET", [(3.0, connect(185)), (3.3, answer_hello())])
    sys.stdout = real_stdout
    for r in LOG:
        print("%-22s t=%6.1f  trwało %6.2f s  -> %-18s  do telefonu: %s" % r)
    ok = (how1 == "sen 20 s" and l1 and json.loads(l1[-1]).get("why") == "app"
          and how2 == "sen 20 s" and LOG[1][2] < 3.5
          and how3 == "sen 20 s" and any('"sleeping"' in l for l in l3) and LOG[2][2] < 4
          and how4 == "sen 20 s" and any('"hello"' in l for l in l4) and why4 == "auto" and 38 < LOG[3][2] < 45
          and how5 in ("koniec", "koniec symulacji") and any('"hello"' in l for l in l5) and not os.path.exists("sleep.json"))
    print("SEN:", "OK" if ok else "BŁĄD")
    open("console.txt", "w").write(out.getvalue())
    sys.exit(0 if ok else 1)
open("console.txt", "w").write(out.getvalue())
with open("phone.txt", "w") as f:
    for t, l in PHONE:
        f.write("%7.2f  %s\n" % (t, l))
bad = []
for t, l in PHONE:
    try:
        json.loads(l)
    except Exception:
        bad.append(l[:80])
print("koniec t=%.1f s; linii do telefonu: %d, zepsutych JSON: %d" % (clk.t, len(PHONE), len(bad)))
for b in bad[:5]:
    print("  ZŁE:", b)
