# Snow - sen i budzenie z apki (bez włącznika).
#
# W głębokim śnie ESP32 nie słyszy Bluetootha, więc "śpiący" Snow budzi się co kilka-kilkadziesiąt
# sekund na ~2,5 s: nadaje "Snow", a jeśli w tym czasie połączy się apka, mówi jej "śpię".
# Apka odpowiada "wake" (wstajemy, pełny start) albo "zzz" (śpij dalej, od razu).
# Bez apki: z powrotem do snu. Im dłużej śpi, tym rzadziej się budzi (mniej baterii):
#   pierwsza godzina co 20 s, do doby co 60 s, potem co 5 min.
# Przycisk RESET na XIAO zawsze budzi od razu (normalny start).
#
# standby() woła boot.py (zanim MicroPython w ogóle wczyta main.py) i na wszelki wypadek main.py,
# żeby krótka pobudka kosztowała jak najmniej baterii.
import machine
import time
import json

import os

BLE = None                # Bluetooth z pobudki, gdy apka powiedziała 'wake' (bierze go main.py)
START = {}                # jak wstał: rc = machine.reset_cause(), wr = wake_reason(), sleep = czy spał (do hello)
LISTEN_MS = 2500          # tyle nadaje po pobudce, czekając na apkę
TALK_MS = 6000            # gdy apka się połączyła: tyle czeka na jej decyzję
STATE = "sleep.json"      # stan snu w pliku: przetrwa każdy rodzaj restartu (pamięć RTC nie zawsze)


def _state():
    try:
        with open(STATE) as f:
            return json.load(f)
    except Exception:
        return None


def _set(d):
    """Zapis tylko przy zmianie (pobudki co 20 s nie mają zużywać pamięci flash)."""
    try:
        if not d:
            os.remove(STATE)
            return
        txt = json.dumps(d)
        try:
            with open(STATE) as f:
                if f.read() == txt:
                    return
        except OSError:
            pass
        with open(STATE, "w") as f:
            f.write(txt)
    except Exception:
        pass


def interval_s(slept_s):
    if slept_s < 3600:
        return 20
    if slept_s < 86400:
        return 60
    return 300


def go(why="", since=None):
    """Zaśnij (wywołuje main.py po komendzie 'sleep' albo samo, po długim postoju)."""
    now = time.time()
    since = now if since is None else since
    _set({"m": "sleep", "since": since, "why": why})
    machine.deepsleep(interval_s(now - since) * 1000)


def standby():
    """Wołane na samym początku main.py.
    Zwykły start -> None. Pobudka ze snu -> krótki nasłuch i z powrotem spać,
    albo (apka powiedziała 'wake') zwraca gotowy Bluetooth, a main.py startuje normalnie."""
    global BLE
    if BLE is not None:                                    # boot.py już to zrobił
        return BLE
    if START:                                              # standby() już było przy tym starcie
        return None
    st = _state()
    rc = machine.reset_cause()
    try:
        wr = machine.wake_reason()
    except Exception:
        wr = None
    START.update({"rc": rc, "wr": wr, "sleep": bool(st and st.get("m") == "sleep")})
    if not START["sleep"]:
        return None
    timer = getattr(machine, "TIMER_WAKE", -99)
    if rc != machine.DEEPSLEEP_RESET and wr != timer:      # RESET, zasilanie, Thonny: zwykły start
        _set(None)
        return None
    since = st.get("since", time.time())
    from ble_uart import BLEUART
    try:
        import config as C
        name = C.BLE_NAME
    except Exception:
        name = "Snow"
    ble = BLEUART(name)
    t0 = time.ticks_ms()
    limit = LISTEN_MS
    say_at = None
    verdict = None
    while time.ticks_diff(time.ticks_ms(), t0) < limit and verdict is None:
        now = time.ticks_ms()
        if ble.just_connected:
            # apka włącza nasłuch chwilę po połączeniu, więc mówimy z opóźnieniem i powtarzamy
            ble.just_connected = False
            say_at = time.ticks_add(now, 600)
            limit = time.ticks_diff(now, t0) + TALK_MS
        if say_at is not None and time.ticks_diff(now, say_at) >= 0 and ble.connected():
            ble.send(json.dumps({"t": "sleeping", "since": since, "every": interval_s(time.time() - since)}) + "\n")
            say_at = time.ticks_add(now, 1500)
        while ble.inbox:
            c = ble.inbox.pop(0).split()
            c = c[0].lower() if c else ""
            if c == "wake":
                verdict = "wake"
            elif c in ("zzz", "sleep"):
                verdict = "sleep"
        ble.pump()
        time.sleep_ms(20)
    if verdict == "wake":
        _set(None)
        BLE = ble
        return ble
    try:
        ble.ble.active(False)
    except Exception:
        pass
    go(st.get("why", ""), since)
