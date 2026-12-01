# Snow - test sprzętu. Uruchom w Thonny (F5), zatrzymaj czerwonym STOP.
# 1) sprawdza, czy nic nie zwiera linii SDA i SCL do masy
# 2) szuka urządzeń na I2C i mówi, co znalazł (IMU, barometr)
# 3) sprawdza IMU i FIFO, potem co 0,3 s wypisuje przechył (i wysokość z barometru)
import time
import math
import struct
from machine import Pin, I2C
import config as C

GPIO_TO_D = {2: "D0", 3: "D1", 4: "D2", 5: "D3", 6: "D4", 7: "D5",
             21: "D6", 20: "D7", 8: "D8", 9: "D9", 10: "D10"}


def pin_name(g):
    return "%s (GPIO%d)" % (GPIO_TO_D.get(g, "?"), g)


def line_ok(g):
    """Linia I2C w spoczynku musi być w stanie wysokim. 0 mimo podciągania = zwarcie do masy."""
    p = Pin(g, Pin.IN, Pin.PULL_UP)
    time.sleep_ms(5)
    return sum(p.value() for _ in range(10)) == 10


# ---------- 1. linie ----------
bad = [n for g, n in ((C.I2C_SDA, "SDA"), (C.I2C_SCL, "SCL")) if not line_ok(g)]
if bad:
    print("Linia %s ściągnięta do masy (czyta 0 mimo podciągania)." % " i ".join(bad))
    print("  -> odepnij ten przewód od modułu i uruchom test jeszcze raz:")
    print("     teraz OK  = winny moduł: uszkodzony albo przewód trafił w INT1/INT2/GND")
    print("     dalej 0   = zwarcie na płytce stykowej albo przy pinie XIAO")
    raise SystemExit
print("Linie SDA = %s i SCL = %s: OK" % (pin_name(C.I2C_SDA), pin_name(C.I2C_SCL)))

# ---------- 2. kto jest na I2C ----------
i2c = I2C(0, sda=Pin(C.I2C_SDA), scl=Pin(C.I2C_SCL), freq=C.I2C_FREQ)
found = i2c.scan()


def ident(a):
    try:
        if a in (0x6A, 0x6B):
            w = i2c.readfrom_mem(a, 0x0F, 1)[0]
            return {0x69: "IMU LSM6DS3", 0x6A: "IMU LSM6DS3TR-C"}.get(
                w, "nieznany układ (WHO_AM_I 0x%02X)" % w)
        if a in (0x76, 0x77):
            w = i2c.readfrom_mem(a, 0xD0, 1)[0]
            return {0x55: "barometr BMP180", 0x58: "barometr BMP280", 0x60: "barometr BME280"}.get(
                w, "barometr? (ID 0x%02X)" % w)
        if a in (0x3C, 0x3D):
            return "wyświetlacz OLED"
    except OSError:
        return "nie odpowiada na odczyt"
    return "nieznane urządzenie"


print("Na I2C:" if found else "Na I2C: nikogo")
for a in found:
    print("  %s  %s" % (hex(a), ident(a)))

if not found:
    print("\nLinie są w porządku, ale nikt nie odpowiada.")
    print("  -> moduł ma zasilanie? VIN (albo VCC) do 3V3, GND do GND")
    print("  -> SDA i SCL nie są zamienione? zamień je miejscami i spróbuj jeszcze raz")
    print("  -> dalej nic: pin CS modułu połącz z 3V3 (w trybie I2C musi być wysoko)")
    print("  -> po każdej zmianie odłącz i podłącz USB")
    raise SystemExit

imu_ok = 0x6A in found or 0x6B in found
baro = None
if 0x77 in found:
    try:
        from bmp180 import BMP180, altitude
        baro = BMP180(i2c)
    except OSError as e:
        print("Barometr:", e)

if not imu_ok:
    print("\nIMU (0x6a/0x6b): BRAK. Coś odpowiada, ale nie czujnik ruchu.")
    print("  -> sprawdź przewody do IMU; pin CS modułu IMU połącz z 3V3")
    if baro is None:
        raise SystemExit

# ---------- 3. IMU ----------
imu = None
if imu_ok:
    from lsm6ds3 import LSM6DS3, ACC_SCALE, GYRO_SCALE
    imu = LSM6DS3(i2c)
    print("\nIMU:", imu.chip, "adres", hex(imu.addr))
    print("FIFO:", "OK" if imu.fifo_ok else "NIE DZIAŁA",
          "| czytanie hurtem:", "tak" if imu.burst else "nie (wolniej, ale działa)")
    # kolejność danych w FIFO (najpierw żyro, potem akcel)
    buf = bytearray(480)
    time.sleep_ms(300)
    k = imu.read_fifo(buf, 40)
    if k:
        v = struct.unpack_from("<6h", buf, (k - 1) * 12)
        n1 = math.sqrt(sum(x * x for x in v[0:3])) * ACC_SCALE
        n2 = math.sqrt(sum(x * x for x in v[3:6])) * ACC_SCALE
        print("FIFO: %d próbek, |trójka 1| = %.2f, |trójka 2| = %.2f (w g)" % (k, n1, n2))
        print("  -> kolejność", "OK (żyro, akcel)" if n2 > n1 else "ODWROTNA (main.py sam to wykryje)")

h0 = None
if baro:
    t, p = baro.read()
    h0 = altitude(p)
    print("\nBarometr: %.1f °C, %.1f hPa, ok. %.0f m n.p.m. (bez korekty pogody)" % (t, p / 100, h0))

print("\nTest na żywo. Połóż płasko: roll i pitch ~0, |a| ~1.00 g, żyro ~0.")
if baro:
    print("dh = zmiana wysokości od startu: podnieś moduł o metr i patrz, czy rośnie.")
print()

t_print = time.ticks_ms()
dh_avg = 0.0
while True:
    if time.ticks_diff(time.ticks_ms(), t_print) >= 300:
        t_print = time.ticks_ms()
        line = ""
        if imu:
            gx, gy, gz, ax, ay, az = imu.read_now()
            ax, ay, az = ax * ACC_SCALE, ay * ACC_SCALE, az * ACC_SCALE
            gx, gy, gz = gx * GYRO_SCALE, gy * GYRO_SCALE, gz * GYRO_SCALE
            an = math.sqrt(ax * ax + ay * ay + az * az)
            roll = math.atan2(ay, az) * 57.2958
            pitch = math.atan2(-ax, math.sqrt(ay * ay + az * az)) * 57.2958
            line = "roll %6.1f°  pitch %6.1f°  |a| %.2f g  żyro %6.1f %6.1f %6.1f °/s" % (
                roll, pitch, an, gx, gy, gz)
        if baro:
            dh = altitude(baro.read()[1]) - h0
            dh_avg += (dh - dh_avg) * 0.3          # lekkie wygładzenie szumu
            line += "   dh %+5.1f m" % dh_avg
        print(line)
    time.sleep_ms(20)
