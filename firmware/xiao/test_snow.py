# Snow - test sprzętu. Uruchom w Thonny (F5), zatrzymaj czerwonym STOP.
# 1) szuka urządzeń na I2C (jak nic nie znajdzie - sam sprawdza inne piny)
# 2) sprawdza IMU i FIFO
# 3) co 0,3 s wypisuje przechył - do testu na biurku przy znanym kącie
import time
import math
from machine import Pin, I2C, SoftI2C
import config as C

GPIO_TO_D = {2: "D0", 3: "D1", 4: "D2", 5: "D3", 6: "D4", 7: "D5",
             21: "D6", 20: "D7", 8: "D8", 9: "D9", 10: "D10"}


def pin_name(g):
    return "%s (GPIO%d)" % (GPIO_TO_D.get(g, "?"), g)


i2c = I2C(0, sda=Pin(C.I2C_SDA), scl=Pin(C.I2C_SCL), freq=C.I2C_FREQ)
found = i2c.scan()
print("I2C na SDA=%s, SCL=%s:" % (pin_name(C.I2C_SDA), pin_name(C.I2C_SCL)),
      [hex(a) for a in found])



def pulled_up(g):
    """True, jeśli na pinie jest napięcie z zewnątrz (podciąganie z modułu czujnika).
    Wewnętrzne ściąganie w dół jest słabe, więc wolny pin czyta 0, a podciągnięty 1."""
    p = Pin(g, Pin.IN, Pin.PULL_DOWN)
    time.sleep_ms(3)
    return sum(p.value() for _ in range(10)) == 10


if not found:
    print("\nNikt nie odpowiada na I2C.")
    if pulled_up(C.I2C_SDA) and pulled_up(C.I2C_SCL):
        print("Na SDA i SCL jest napięcie, więc moduł JEST podłączony do tych pinów i ma zasilanie.")
        print("Czujnik po prostu nie gada po I2C. Prawie zawsze winny jest pin CS:")
        print("  -> CS modułu połącz z 3V3 (bez tego czujnik przełącza się na SPI i milczy)")
        print("  -> SDO/SA0 połącz z GND (albo z 3V3) - nie zostawiaj w powietrzu")
        print("  -> potem odłącz i podłącz USB, żeby czujnik wystartował od nowa")
        raise SystemExit
    cands = (2, 3, 4, 5, 6, 7, 8, 10, 20, 21)
    up = [g for g in cands if g not in (20, 21) and pulled_up(g)]
    print("Piny z napięciem z modułu:", [pin_name(g) for g in up] or "żaden")
    if len(up) < 2:
        print("Moduł czujnika NIE MA ZASILANIA albo nie jest podłączony do XIAO.")
        print("  -> VCC modułu do 3V3 XIAO, GND modułu do GND XIAO")
        print("  -> multimetrem: między VCC a GND na module ma być ok. 3,3 V")
        print("  -> obejrzyj luty, czy żaden nie zwiera sąsiednich pinów")
        raise SystemExit
    hit = False
    for sda in up:
        for scl in up:
            if sda == scl:
                continue
            try:
                r = SoftI2C(sda=Pin(sda), scl=Pin(scl), freq=100000, timeout=1000).scan()
            except Exception:
                r = []
            if r and len(r) < 8:
                hit = True
                print("  ZNALEZIONE: SDA=%s  SCL=%s  ->" % (pin_name(sda), pin_name(scl)),
                      [hex(a) for a in r])
    if hit:
        print("Wpisz te numery GPIO w config.py (I2C_SDA, I2C_SCL) i uruchom test jeszcze raz.")
    else:
        print("Moduł ma zasilanie, ale czujnik milczy na każdej parze pinów -> CS do 3V3, SDO/SA0 do GND.")
    raise SystemExit

imu_ok = 0x6A in found or 0x6B in found
print("IMU (0x6a/0x6b):", "OK" if imu_ok else "BRAK - pin CS do 3V3? SDO/SA0 podłączony?")
if not imu_ok:
    raise SystemExit

from lsm6ds3 import LSM6DS3, ACC_SCALE, GYRO_SCALE
imu = LSM6DS3(i2c)
print("Układ:", imu.chip, "adres", hex(imu.addr))
print("FIFO:", "OK" if imu.fifo_ok else "NIE DZIAŁA", "| czytanie hurtem:", "tak" if imu.burst else "nie (wolniej, ale działa)")

# sprawdzenie kolejności danych w FIFO (najpierw żyro, potem akcel)
buf = bytearray(480)
time.sleep_ms(300)
import struct
k = imu.read_fifo(buf, 40)
if k:
    v = struct.unpack_from("<6h", buf, (k - 1) * 12)
    n1 = math.sqrt(sum(x * x for x in v[0:3])) * ACC_SCALE
    n2 = math.sqrt(sum(x * x for x in v[3:6])) * ACC_SCALE
    print("FIFO: %d próbek, |trójka 1| = %.2f, |trójka 2| = %.2f (w g)" % (k, n1, n2))
    print("  -> kolejność", "OK (żyro, akcel)" if n2 > n1 else "ODWROTNA (main.py sam to wykryje)")

print("\nTest na żywo. Połóż płasko: roll i pitch ~0, |a| ~1.00 g, żyro ~0.")
print("Potem podłóż pod bok coś o znanym kącie (zmierz telefonem) i porównaj roll.\n")

t_print = time.ticks_ms()
while True:
    gx, gy, gz, ax, ay, az = imu.read_now()
    ax, ay, az = ax * ACC_SCALE, ay * ACC_SCALE, az * ACC_SCALE
    gx, gy, gz = gx * GYRO_SCALE, gy * GYRO_SCALE, gz * GYRO_SCALE
    if time.ticks_diff(time.ticks_ms(), t_print) >= 300:
        t_print = time.ticks_ms()
        an = math.sqrt(ax * ax + ay * ay + az * az)
        roll = math.atan2(ay, az) * 57.2958
        pitch = math.atan2(-ax, math.sqrt(ay * ay + az * az)) * 57.2958
        print("roll %6.1f°  pitch %6.1f°  |a| %.2f g   żyro %6.1f %6.1f %6.1f °/s"
              % (roll, pitch, an, gx, gy, gz))
    time.sleep_ms(20)
