// Połączenie z urządzeniem Snow przez Bluetooth LE (usługa Nordic UART).
// Snow wysyła linie JSON, my wysyłamy tekstowe komendy (np. "sync 12", "raw 25").
import { LineSplitter, parseLine } from './logic.js';

const SVC = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // telefon -> Snow
const TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // Snow -> telefon

const native = () => window.SnowNative;
export const hasBle = () => {
  const n = native();
  return !!(n && n.Capacitor && n.Capacitor.isNativePlatform && n.Capacitor.isNativePlatform());
};

export class SnowLink {
  // onMessage(obj), onState(state), onLog(text)
  constructor({ onMessage, onState, onLog, deviceId }) {
    this.onMessage = onMessage;
    this.onState = onState;
    this.onLog = onLog || (() => {});
    this.deviceId = deviceId || null;
    this.state = 'off';       // off | nodevice | btoff | connecting | connected | disconnected | noble
    this.wanted = false;      // czy próbujemy utrzymać połączenie
    this.fast = false;        // budzenie: Snow nadaje tylko ~2,5 s co 20-300 s, więc łączymy się prawie bez przerwy
    this.retry = null;
    this.ready = false;
    this.splitter = new LineSplitter((line) => {
      const d = parseLine(line);
      if (d) this.onMessage(d);
      else this.onLog('? ' + line.slice(0, 120));
    });
  }

  setState(s) {
    if (s === this.state) return;
    this.state = s;
    this.onState(s);
  }

  async init() {
    if (!hasBle()) {
      this.setState('noble');
      return false;
    }
    try {
      await native().BleClient.initialize({ androidNeverForLocation: false });
      this.ready = true;
    } catch (e) {
      this.onLog('Bluetooth: ' + (e.message || e));
      this.setState('noble');
      return false;
    }
    return true;
  }

  async ensureEnabled() {
    const B = native().BleClient;
    try {
      if (await B.isEnabled()) return true;
      await B.requestEnable();
      return await B.isEnabled();
    } catch (e) {
      return false;
    }
  }

  // Wybór Snowa z listy w okienku systemowym (pierwszy raz albo zmiana urządzenia)
  async pair() {
    if (!this.ready && !(await this.init())) return false;
    if (!(await this.ensureEnabled())) {
      this.setState('btoff');
      return false;
    }
    const dev = await native().BleClient.requestDevice({ services: [SVC] });
    await this.disconnect();
    this.deviceId = dev.deviceId;
    this.wanted = true;
    await this.connect();
    return this.deviceId;
  }

  // Szukanie Snowa bez okienka systemowego. Śpiący Snow nadaje tylko ~2,5 s co 20 s - 5 min,
  // a okienko Androida kończy szukanie po kilku sekundach ("No device found").
  // Zwraca urządzenie, null (nie znalazł / przerwane) albo 'picker' (brak skanowania: użyj okienka).
  async find(maxMs, onTick) {
    if (!this.ready && !(await this.init())) return null;
    if (!(await this.ensureEnabled())) {
      this.setState('btoff');
      return null;
    }
    const B = native().BleClient;
    if (!B.requestLEScan) return 'picker';
    return new Promise((res) => {
      let done = false;
      const t0 = Date.now();
      let tick = null;
      const finish = async (v) => {
        if (done) return;
        done = true;
        clearInterval(tick);
        this.cancelFind = null;
        try { await B.stopLEScan(); } catch (e) { /* */ }
        res(v);
      };
      this.cancelFind = () => finish(null);
      tick = setInterval(() => {
        if (onTick) onTick(Date.now() - t0);
        if (Date.now() - t0 > maxMs) finish(null);
      }, 1000);
      B.requestLEScan({ services: [SVC] }, (r) => { if (r && r.device) finish(r.device); })
        .catch((e) => { this.onLog('Szukanie: ' + (e.message || e)); finish('picker'); });
    });
  }

  async use(id) {
    await this.disconnect();
    this.deviceId = id;
    this.wanted = true;
    await this.connect();
    return id;
  }

  async start() {
    if (!this.ready && !(await this.init())) return;
    if (!this.deviceId) {
      this.setState('nodevice');
      return;
    }
    this.wanted = true;
    await this.connect();
  }

  async connect() {
    clearTimeout(this.retry);
    if (!this.deviceId || this.state === 'connecting' || this.state === 'connected') return;
    if (!(await this.ensureEnabled())) {
      this.setState('btoff');
      this.scheduleRetry(15000);
      return;
    }
    const B = native().BleClient;
    const id = this.deviceId;
    this.setState('connecting');
    try {
      await B.connect(id, () => this.onDisconnected(), { timeout: this.fast ? 30000 : 12000 });
      this.splitter.reset();
      await B.startNotifications(id, SVC, TX, (dv) => {
        this.splitter.push(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength));
      });
      this.setState('connected');
      this.onLog('Połączono ze Snow');
    } catch (e) {
      this.onLog('Nie połączono: ' + (e.message || e));
      try { await B.disconnect(id); } catch (e2) { /* */ }
      this.setState('disconnected');
      this.scheduleRetry(6000);
    }
  }

  onDisconnected() {
    this.onLog('Snow rozłączony');
    this.setState('disconnected');
    this.scheduleRetry(4000);
  }

  scheduleRetry(ms) {
    clearTimeout(this.retry);
    if (this.wanted && this.deviceId) this.retry = setTimeout(() => this.connect(), this.fast ? 500 : ms);
  }

  async send(cmd) {
    if (this.state !== 'connected') return false;
    try {
      await native().BleClient.write(this.deviceId, SVC, RX, native().textToDataView(cmd + '\n'));
      return true;
    } catch (e) {
      this.onLog('Nie wysłano "' + cmd + '": ' + (e.message || e));
      return false;
    }
  }

  async disconnect() {
    this.wanted = false;
    clearTimeout(this.retry);
    if (this.deviceId && hasBle()) {
      try { await native().BleClient.disconnect(this.deviceId); } catch (e) { /* */ }
    }
    this.setState(this.deviceId ? 'disconnected' : 'nodevice');
  }

  async forget() {
    await this.disconnect();
    this.deviceId = null;
    this.setState('nodevice');
  }
}
