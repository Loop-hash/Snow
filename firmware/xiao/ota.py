# Snow - wgrywanie firmware'u z apki przez Bluetooth (bez kabla).
#
# Apka wysyła pliki .py po kawałku:
#   fw begin main.py 25311 1a2b3c4d   - nowy plik: nazwa, rozmiar, CRC32 (hex)
#   fw w <base64>                     - kawałek pliku (do ~150 B)
#   fw end                            - koniec pliku: sprawdza rozmiar i CRC
#   fw commit <hash>                  - podmienia pliki (stare idą do fw_old/), restart
#   fw abort                          - porzuca wgrywanie
# Odpowiedzi: {"t":"fw","ok":"begin|file|commit|abort",...} albo {"t":"fw","err":"..."}
#
# Zabezpieczenie: po podmianie Snow jest "na próbę" (plik fw_trial). boot.py (którego apka nigdy
# nie podmienia) liczy starty na próbę i pilnuje watchdogiem; gdy nowy kod 3 razy nie wstanie,
# przywraca pliki z fw_old/. main.py kończy próbę, gdy nowy kod chodzi bez błędu (20 s albo zaśnięcie).
import os
import json
import binascii

NEW = "fw_new"
OLD = "fw_old"
TRIAL = "fw_trial"
INFO = "fw.json"

try:
    _crc32 = binascii.crc32
except AttributeError:          # MicroPython bez crc32 w binascii: wolniej, ale działa
    _T = []
    for _i in range(256):
        _c = _i
        for _ in range(8):
            _c = (_c >> 1) ^ 0xEDB88320 if _c & 1 else _c >> 1
        _T.append(_c)

    def _crc32(data, crc=0):
        crc ^= 0xFFFFFFFF
        for b in data:
            crc = _T[(crc ^ b) & 0xFF] ^ (crc >> 8)
        return crc ^ 0xFFFFFFFF


def exists(p):
    try:
        os.stat(p)
        return True
    except OSError:
        return False


def rmdir_all(d):
    if not exists(d):
        return
    for n in os.listdir(d):
        os.remove(d + "/" + n)
    os.rmdir(d)


def info():
    """Co jest wgrane (hash z apki), albo None, gdy wgrane kablem."""
    try:
        with open(INFO) as f:
            return json.load(f)
    except Exception:
        return None


def trial_ok():
    """Nowy kod działa: koniec próby."""
    if exists(TRIAL):
        os.remove(TRIAL)
        return True
    return False


class OTA:
    def __init__(self):
        self.f = None
        self.files = []
        self.name = None

    def _err(self, msg):
        self._close()
        return {"t": "fw", "err": msg, "name": self.name}

    def _close(self):
        if self.f:
            try:
                self.f.close()
            except Exception:
                pass
        self.f = None

    def command(self, p, free):
        """p: słowa po 'fw'. Zwraca odpowiedź dla apki (albo None, gdy nie trzeba)."""
        sub = p[0] if p else ""
        if sub == "w":
            if not self.f:
                return self._err("nie ma otwartego pliku")
            try:
                data = binascii.a2b_base64(p[1])
            except Exception:
                return self._err("zły kawałek (base64)")
            self.f.write(data)
            self.n += len(data)
            self.crc = _crc32(data, self.crc)
            return None
        if sub == "begin":
            self._close()
            name = p[1] if len(p) > 1 else ""
            self.name = name
            if not name.endswith(".py") or "/" in name or name in ("boot.py", "config.py"):
                return self._err("tej nazwy nie wgrywam")
            if not self.files:                     # pierwszy plik paczki: czysty katalog
                rmdir_all(NEW)
                os.mkdir(NEW)
            self.size = int(p[2])
            self.want = int(p[3], 16)
            if free < 3 * self.size + 32768:
                return self._err("za mało miejsca (usuń surowe dane: del raw)")
            self.f = open(NEW + "/" + name, "wb")
            self.n = 0
            self.crc = 0
            return {"t": "fw", "ok": "begin", "name": name}
        if sub == "end":
            if not self.f:
                return self._err("nie ma otwartego pliku")
            self._close()
            if self.n != self.size:
                return self._err("rozmiar %d zamiast %d" % (self.n, self.size))
            if (self.crc & 0xFFFFFFFF) != self.want:
                return self._err("suma kontrolna się nie zgadza")
            self.files.append(self.name)
            return {"t": "fw", "ok": "file", "name": self.name}
        if sub == "commit":
            self._close()
            if not self.files:
                return self._err("nic nie wgrano")
            h = p[1] if len(p) > 1 else ""
            rmdir_all(OLD)
            os.mkdir(OLD)
            added = []
            for n in self.files:
                if exists(n):
                    os.rename(n, OLD + "/" + n)
                else:
                    added.append(n)
                os.rename(NEW + "/" + n, n)
            rmdir_all(NEW)
            with open(TRIAL, "w") as f:
                json.dump({"n": 0, "added": added}, f)
            old = info()
            with open(INFO, "w") as f:
                json.dump({"hash": h, "files": self.files, "prev": old.get("hash") if old else None}, f)
            res = {"t": "fw", "ok": "commit", "files": len(self.files), "hash": h}
            self.files = []
            return res
        if sub == "abort":
            self._close()
            rmdir_all(NEW)
            self.files = []
            return {"t": "fw", "ok": "abort"}
        return self._err("nie znam: fw " + sub)
