# Prosty "UART przez Bluetooth" (Nordic UART Service) dla Snow.
# Telefon wysyła tekstowe komendy, Snow odsyła linie tekstu (JSON).
# Działa z apkami typu "Serial Bluetooth Terminal" / nRF Connect, a później z apką Snow.
import bluetooth

_IRQ_CENTRAL_CONNECT = 1
_IRQ_CENTRAL_DISCONNECT = 2
_IRQ_GATTS_WRITE = 3
_IRQ_MTU_EXCHANGED = 21

_FLAG_READ = 0x0002
_FLAG_WRITE_NO_RESPONSE = 0x0004
_FLAG_WRITE = 0x0008
_FLAG_NOTIFY = 0x0010

_UART_UUID = bluetooth.UUID("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
_UART_TX = (bluetooth.UUID("6E400003-B5A3-F393-E0A9-E50E24DCCA9E"), _FLAG_READ | _FLAG_NOTIFY)
_UART_RX = (bluetooth.UUID("6E400002-B5A3-F393-E0A9-E50E24DCCA9E"), _FLAG_WRITE | _FLAG_WRITE_NO_RESPONSE)
_UART_SERVICE = (_UART_UUID, (_UART_TX, _UART_RX))

MAX_QUEUE = 600            # max kawałków w kolejce (reszta przepada, gdy telefon nie nadąża)


def _adv_payload(name, uuid):
    p = bytearray(b"\x02\x01\x06")               # flagi: BLE only, widoczny
    n = name.encode()
    p += bytes((len(n) + 1, 0x09)) + n           # pełna nazwa
    u = bytes(uuid)
    p += bytes((len(u) + 1, 0x07)) + u           # UUID usługi (128 bit)
    return p


class BLEUART:
    def __init__(self, name="Snow"):
        self.ble = bluetooth.BLE()
        self.ble.active(True)
        try:
            self.ble.config(mtu=247)              # większe paczki, jeśli telefon pozwoli
        except Exception:
            pass
        self.ble.irq(self._irq)
        ((self.tx, self.rx),) = self.ble.gatts_register_services((_UART_SERVICE,))
        self.ble.gatts_set_buffer(self.rx, 256, True)
        self.conns = set()
        self.inbox = []          # odebrane komendy (tekst)
        self.queue = []          # kawałki do wysłania
        self.chunk = 20          # rozmiar kawałka (rośnie po wymianie MTU)
        self.just_connected = False
        self._adv = _adv_payload(name, _UART_UUID)
        self.advertise()

    def _irq(self, event, data):
        if event == _IRQ_CENTRAL_CONNECT:
            self.conns.add(data[0])
            self.chunk = 20
            self.queue = []
            self.just_connected = True
        elif event == _IRQ_CENTRAL_DISCONNECT:
            self.conns.discard(data[0])
            self.queue = []
            self.advertise()
        elif event == _IRQ_MTU_EXCHANGED:
            self.chunk = max(20, min(data[1] - 3, 180))
        elif event == _IRQ_GATTS_WRITE:
            if data[1] == self.rx:
                try:
                    txt = self.ble.gatts_read(self.rx).decode()
                except Exception:
                    return
                for line in txt.replace("\r", "\n").split("\n"):
                    line = line.strip()
                    if line:
                        self.inbox.append(line)

    def advertise(self):
        try:
            self.ble.gap_advertise(250000, adv_data=self._adv)
        except Exception:
            pass

    def connected(self):
        return len(self.conns) > 0

    def busy(self):
        """Czy w kolejce jeszcze dużo czeka."""
        return len(self.queue) > 30

    def send(self, text):
        """Dodaje tekst do kolejki (wysyła go pump())."""
        if not self.conns:
            return
        b = text.encode()
        c = self.chunk
        for i in range(0, len(b), c):
            if len(self.queue) >= MAX_QUEUE:
                return
            self.queue.append(b[i:i + c])

    def pump(self, n=8):
        """Wysyła do n kawałków. Woła się co obieg pętli."""
        q = self.queue
        while q and n:
            data = q[0]
            ok = False
            for c in tuple(self.conns):
                try:
                    self.ble.gatts_notify(c, self.tx, data)
                    ok = True
                except Exception:
                    pass
            if not ok:
                return             # bufor Bluetooth pełny - spróbujemy za chwilę
            q.pop(0)
            n -= 1
