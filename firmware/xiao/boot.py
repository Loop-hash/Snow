# Snow: boot.py uruchamia się przed main.py przy każdym starcie. Apka go nie podmienia (tylko kabel),
# dlatego tu siedzi to, co musi działać nawet po nieudanym wgraniu firmware'u z apki.
import machine
import os
import json


def _exists(p):
    try:
        os.stat(p)
        return True
    except OSError:
        return False


# 1. Próba nowego firmware'u (opis w ota.py): liczymy starty, a po 3 nieudanych wracamy do starego kodu.
#    Watchdog: gdy nowy kod się zawiesi albo wypadnie do konsoli, po minucie sam zrobi restart.
try:
    if _exists("fw_trial"):
        try:
            with open("fw_trial") as f:
                t = json.load(f)
        except Exception:
            t = {"n": 0, "added": []}
        t["n"] = t.get("n", 0) + 1
        if t["n"] > 3:
            print("Nowy firmware nie wstaje - wracam do poprzedniego")
            if _exists("fw_old"):
                for n in os.listdir("fw_old"):
                    os.rename("fw_old/" + n, n)
                os.rmdir("fw_old")
            for n in t.get("added", []):
                if _exists(n):
                    os.remove(n)
            os.remove("fw_trial")
            try:
                with open("fw.json") as f:
                    prev = json.load(f).get("prev")
            except Exception:
                prev = None
            with open("fw.json", "w") as f:
                json.dump({"hash": prev, "restored": True}, f)
            machine.reset()
        with open("fw_trial", "w") as f:
            json.dump(t, f)
        machine.WDT(timeout=60000)
except Exception as e:
    print("boot: próba firmware'u:", e)

# 2. Sen: jeśli to tylko krótka pobudka (opis w sleep.py), Snow chwilę nasłuchuje apki i zasypia,
#    a main.py w ogóle się nie wczytuje.
try:
    import sleep
    sleep.standby()
except Exception as e:
    print("boot: sen:", e)
