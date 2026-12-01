# BMP180 - ciśnienie i temperatura po I2C (adres 0x77).
# Wzory przeliczania z karty katalogowej Boscha (BST-BMP180-DS000).
import time
import struct

ADDR = 0x77
CHIP_ID = 0x55
_WAIT_MS = (5, 8, 14, 26)       # czas pomiaru ciśnienia dla oss = 0..3


class BMP180:
    def __init__(self, i2c, addr=ADDR, oss=3):
        """oss = dokładność 0..3 (3 = najdokładniej, pomiar ok. 26 ms)."""
        self.i2c = i2c
        self.addr = addr
        self.oss = oss
        cid = i2c.readfrom_mem(addr, 0xD0, 1)[0]
        if cid != CHIP_ID:
            raise OSError("Na 0x%02X nie ma BMP180 (ID 0x%02X)" % (addr, cid))
        self.cal = struct.unpack(">hhhHHHhhhhh", i2c.readfrom_mem(addr, 0xAA, 22))

    def raw_temp(self):
        self.i2c.writeto_mem(self.addr, 0xF4, b"\x2e")
        time.sleep_ms(5)
        return struct.unpack(">H", self.i2c.readfrom_mem(self.addr, 0xF6, 2))[0]

    def raw_press(self):
        o = self.oss
        self.i2c.writeto_mem(self.addr, 0xF4, bytes([0x34 + (o << 6)]))
        time.sleep_ms(_WAIT_MS[o])
        d = self.i2c.readfrom_mem(self.addr, 0xF6, 3)
        return ((d[0] << 16) | (d[1] << 8) | d[2]) >> (8 - o)

    def compute(self, ut, up):
        """Surowe odczyty -> (temperatura w °C, ciśnienie w Pa)."""
        ac1, ac2, ac3, ac4, ac5, ac6, b1, b2, mb, mc, md = self.cal
        o = self.oss
        x1 = ((ut - ac6) * ac5) >> 15
        d = x1 + md                       # dzielenie jak w C (obcina do zera)
        x2 = abs(mc << 11) // abs(d) * (1 if (mc < 0) == (d < 0) else -1)
        b5 = x1 + x2
        t = (b5 + 8) >> 4
        b6 = b5 - 4000
        x1 = (b2 * ((b6 * b6) >> 12)) >> 11
        x2 = (ac2 * b6) >> 11
        x3 = x1 + x2
        b3 = (((ac1 * 4 + x3) << o) + 2) >> 2
        x1 = (ac3 * b6) >> 13
        x2 = (b1 * ((b6 * b6) >> 12)) >> 16
        x3 = (x1 + x2 + 2) >> 2
        b4 = (ac4 * ((x3 + 32768) & 0xFFFFFFFF)) >> 15
        b7 = ((up - b3) & 0xFFFFFFFF) * (50000 >> o)
        p = (b7 * 2) // b4 if b7 < 0x80000000 else (b7 // b4) * 2
        x1 = (p >> 8) * (p >> 8)
        x1 = (x1 * 3038) >> 16
        x2 = (-7357 * p) >> 16
        p = p + ((x1 + x2 + 3791) >> 4)
        return t / 10, p

    def read(self):
        """(temperatura w °C, ciśnienie w Pa) - trwa ok. 31 ms."""
        return self.compute(self.raw_temp(), self.raw_press())


def altitude(p, p0=101325.0):
    """Wysokość z ciśnienia (atmosfera wzorcowa). Bezwzględna jest przybliżona,
    ale różnice wysokości (np. przewyższenie zjazdu) wychodzą dobrze."""
    return 44330.0 * (1.0 - (p / p0) ** 0.1903)
