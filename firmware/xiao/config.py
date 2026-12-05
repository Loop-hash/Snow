# Snow - ustawienia. Wszystko, co możesz chcieć zmienić, jest tutaj.

# --- Piny (Seeed XIAO ESP32-C3) ---
I2C_SDA = 6          # GPIO6 = D4
I2C_SCL = 7          # GPIO7 = D5
I2C_FREQ = 100000      # 100 kHz: pewniej przy przewodach; FIFO 104 Hz i tak zajmuje <15% magistrali

# --- Telefon (Bluetooth) ---
BLE_NAME = "Snow"    # pod tą nazwą widać go w telefonie
AUTO_SLEEP_MIN = 30  # zaśnij sam, gdy tyle minut leży bez ruchu i bez apki (0 = nigdy)

# --- Konsola (Thonny) ---
LIVE_PRINT = True    # co 1 s wypisuj stan w konsoli

# --- Bateria (opcjonalnie) ---
BAT_PIN = None       # np. 2 (= A0), jeśli masz dzielnik z BAT+ (2 x 100-220 kOhm) na A0
BAT_DIVIDER = 2.0    # 2 jednakowe oporniki = 2.0

# --- Montaż na desce ---
NOSE_AXIS = (1, 0, 0)  # która oś modułu IMU patrzy w nos deski: X=(1,0,0), Y=(0,1,0), -X=(-1,0,0)...
EDGE_SIGN = 1          # przechylasz na palce, a pokazuje H (pięty)? -> zmień na -1

# --- Wykrywanie (progi na oko - dostroimy po teście na stoku) ---
TURN_DEG = 10        # od tylu stopni krawędzi zaczyna się skręt
TURN_MIN_MAX = 15    # skręt liczy się, jeśli krawędź doszła chociaż do tylu stopni
VIB_MOVE = 0.05      # drgania [g RMS], powyżej których deska sunie po śniegu
RIDE_DPS = 25        # średni obrót deski [°/s] typowy dla jazdy
RUN_START_S = 3      # tyle sekund jazdy z rzędu = początek zjazdu
RUN_END_S = 30       # tyle sekund bez jazdy = koniec zjazdu
RUN_MIN_S = 15       # krótsze "zjazdy" (bez skrętów) są ignorowane
LIFT_TILT = 35       # deska przechylona o tyle stopni bez ruchu = wisi na krzesełku
FF_G = 0.35          # w locie czujnik czuje mniej niż tyle g
FF_MIN_S = 0.15      # najkrótszy lot, który jest skokiem
CRASH_G = 4.0        # uderzenie powyżej tylu g ...
CRASH_DPS = 400      # ... albo obrót szybszy niż tyle °/s, a potem bezruch = wywrotka
