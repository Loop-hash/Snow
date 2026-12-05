# LSM6DS3 / LSM6DS3TR-C - sterownik dla Snow
# Akcelerometr ±16 g i żyroskop ±2000 °/s, oba 104 Hz, dane przez FIFO.
import time
import struct

ODR = 104                 # Hz
ACC_SCALE = 0.000488      # g na 1 LSB (±16 g)
GYRO_SCALE = 0.070        # °/s na 1 LSB (±2000 °/s)

_WHO_AM_I = 0x0F
_FIFO_CTRL3 = 0x08
_FIFO_CTRL5 = 0x0A
_CTRL1_XL = 0x10
_CTRL2_G = 0x11
_CTRL3_C = 0x12
_OUTX_L_G = 0x22
_FIFO_STATUS1 = 0x3A
_FIFO_DATA = 0x3E


class LSM6DS3:
    def __init__(self, i2c, addr=None):
        self.i2c = i2c
        if addr is None:
            found = i2c.scan()
            for a in (0x6A, 0x6B):
                if a in found:
                    addr = a
                    break
            else:
                raise OSError("Brak IMU na I2C (0x6A/0x6B). Kable? CS do 3V3?")
        self.addr = addr
        who = self._r(_WHO_AM_I)
        self.chip = {0x69: "LSM6DS3", 0x6A: "LSM6DS3TR-C"}.get(who, "nieznany 0x%02X" % who)
        self._st = bytearray(4)
        self._word = bytearray(2)
        self._raw = bytearray(12)
        self.overruns = 0      # ile razy FIFO się przepełniło (zgubione dane)
        self.realigns = 0      # ile razy trzeba było wyrównać odczyt FIFO
        self.burst = False     # czy czujnik pozwala czytać FIFO hurtem
        self.fifo_ok = False
        self._setup()

    def _r(self, reg):
        return self.i2c.readfrom_mem(self.addr, reg, 1)[0]

    def _w(self, reg, val):
        self.i2c.writeto_mem(self.addr, reg, bytes((val,)))

    def _setup(self):
        self._w(_CTRL3_C, 0x01)          # reset programowy
        time.sleep_ms(50)
        self._w(_CTRL3_C, 0x44)          # BDU + auto-inkrementacja adresu
        self._w(_CTRL1_XL, 0x44)         # akcelerometr 104 Hz, ±16 g
        self._w(_CTRL2_G, 0x4C)          # żyroskop 104 Hz, ±2000 °/s
        time.sleep_ms(100)
        self.fifo_restart()
        self._burst_test()
        self.fifo_restart()

    def fifo_restart(self):
        """Czyści FIFO i startuje od nowa (tryb ciągły, 104 Hz, żyro + akcel)."""
        self._w(_FIFO_CTRL5, 0x00)
        time.sleep_ms(2)
        self._w(_FIFO_CTRL3, 0x09)
        self._w(_FIFO_CTRL5, 0x26)

    def fifo_status(self):
        """(słowa w FIFO, które słowo wzoru będzie następne, czy było przepełnienie)"""
        self.i2c.readfrom_mem_into(self.addr, _FIFO_STATUS1, self._st)
        s = self._st
        return s[0] | ((s[1] & 0x0F) << 8), s[2] | ((s[3] & 0x03) << 8), s[1] & 0x40

    def _burst_test(self):
        # Sprawdza, czy czujnik przy czytaniu wielu bajtów wraca z adresu 3F na 3E.
        # Jeśli tak, cała paczka FIFO leci jednym odczytem, jeśli nie - słowo po słowie.
        t0 = time.ticks_ms()
        while True:
            n, p, _ = self.fifo_status()
            if n >= 12:
                break
            if time.ticks_diff(time.ticks_ms(), t0) > 1000:
                return                   # FIFO nie rośnie -> fifo_ok zostaje False
            time.sleep_ms(20)
        self.fifo_ok = True
        self.i2c.readfrom_mem_into(self.addr, _FIFO_DATA, bytearray(10))   # 5 słów
        n2, p2, _ = self.fifo_status()
        self.burst = p2 == (p + 5) % 6

    def read_fifo(self, buf, maxn):
        """Czyta pełne próbki z FIFO do buf (po 12 B: gx gy gz ax ay az, int16).
        Zwraca liczbę próbek."""
        n, p, over = self.fifo_status()
        if over:
            self.overruns += 1
        if p:                            # nie jesteśmy na początku próbki -> wyrównaj
            drop = 6 - p
            if n < drop:
                return 0
            for _ in range(drop):
                self.i2c.readfrom_mem_into(self.addr, _FIFO_DATA, self._word)
            n -= drop
            self.realigns += 1
        k = n // 6
        if k > maxn:
            k = maxn
        if k == 0:
            return 0
        mv = memoryview(buf)
        if self.burst:
            self.i2c.readfrom_mem_into(self.addr, _FIFO_DATA, mv[:k * 12])
        else:
            for i in range(0, k * 12, 2):
                self.i2c.readfrom_mem_into(self.addr, _FIFO_DATA, mv[i:i + 2])
        return k

    def power_down(self):
        """Przed snem: akcelerometr i żyroskop wyłączone (inaczej ok. 1 mA cały czas)."""
        self._w(_CTRL1_XL, 0x00)
        self._w(_CTRL2_G, 0x00)

    def read_now(self):
        """Aktualny odczyt bez FIFO: (gx, gy, gz, ax, ay, az) w surowych LSB."""
        self.i2c.readfrom_mem_into(self.addr, _OUTX_L_G, self._raw)
        return struct.unpack("<6h", self._raw)
