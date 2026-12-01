"""Symulator sprzętu Snow: odpala prawdziwy main.py w CPythonie na udawanym
XIAO (wirtualny zegar), udawanym LSM6DS3 (FIFO, wzór) i Bluetooth (telefon).
Scenariusz: dzień na stoku - zjazd z carvingiem i skokiem 180, postój, orczyk,
zjazd ześlizgami zakończony wywrotką.
Użycie: python run_sim.py <A|B> <katalog_wyj>"""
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
)[SCEN]
END = 226.0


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


def sample(t):
    phi, dphi, dyaw, f, an, gn = motion(t)
    p = math.radians(phi)
    if f is None:
        f = (0.0, math.sin(p), math.cos(p))
    acc = [f[i] + random.gauss(0, an) for i in range(3)]
    gyr = [dphi + BIAS[0], dyaw * math.sin(p) + BIAS[1], dyaw * math.cos(p) + BIAS[2]]
    gyr = [g + random.gauss(0, gn) for g in gyr]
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


machine = types.ModuleType("machine")
machine.Pin, machine.I2C, machine.SoftI2C = Pin, I2C, I2C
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
try:
    import main  # noqa (uruchamia run())
finally:
    sys.stdout = real_stdout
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
