# Snow - test samego Bluetootha, bez czujników (wystarczy XIAO na USB).
# Uruchom w Thonny (F5), połącz się apką Snow. Na ekranie Dzień powinien się
# pojawić "Snow połączony", a krawędź na żywo ma się kiwać tam i z powrotem.
# Zatrzymaj czerwonym STOP.
import json
import math
import time
from ble_uart import BLEUART

ble = BLEUART("Snow")
print("Bluetooth: widoczny jako Snow. Połącz się apką.")
t0 = time.ticks_ms()
t_live = t0
toff = None
was = False
hello_at = None
hello_n = 0


def send(d):
    if toff is not None and "ms" in d:
        d["ts"] = d["ms"] + toff
    ble.send(json.dumps(d) + "\n")


while True:
    now = time.ticks_ms()
    on = ble.connected()
    if on != was:
        print("POŁĄCZONO z telefonem" if on else "rozłączono")
        was = on
    if ble.just_connected:
        # telefon włącza nasłuch chwilę po połączeniu - hello po 0,7 s, powtarzane aż przyjdzie 'time'
        ble.just_connected = False
        hello_at, hello_n = time.ticks_add(now, 700), 0
    if hello_at is not None and time.ticks_diff(now, hello_at) >= 0:
        if on and hello_n < 10:
            send({"t": "hello", "v": "ble-test", "boot": 0, "ms": now, "seq": 0, "imu": "brak (test BLE)"})
            print("wysłano hello (%d)" % (hello_n + 1))
            hello_n += 1
            hello_at = time.ticks_add(now, 1500)
        else:
            hello_at = None
    while ble.inbox:
        c = ble.inbox.pop(0)
        print("komenda z telefonu:", c)
        p = c.split()
        cmd = p[0].lower() if p else ""
        if cmd == "time" and len(p) > 1:
            toff = int(p[1]) - now
            hello_at = None
            send({"t": "msg", "msg": "Zegar zsynchronizowany z telefonem"})
        elif cmd == "sync":
            send({"t": "sync_end", "seq": 0})
        elif cmd in ("status", "s"):
            send({"t": "status", "v": "ble-test", "boot": 0, "seq": 0, "s": "postoj", "run": 0,
                  "runs": 0, "free_min": 0, "raw": "", "imu": "brak (test BLE)", "overruns": 0,
                  "synced": toff is not None})
        else:
            send({"t": "msg", "msg": "Test BLE dziala. Komenda '%s' dotarla do Snow." % c})
    if on and time.ticks_diff(now, t_live) >= 1000:
        t_live = now
        e = int(40 * math.sin(time.ticks_diff(now, t0) / 2000))
        send({"t": "live", "ms": now, "s": "postoj", "e": e, "g": 1.0, "run": 0, "rt": 0, "tn": 0})
    ble.pump()
    time.sleep_ms(20)
