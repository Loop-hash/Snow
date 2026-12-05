// Paczka firmware'u dla apki: kopiuje pliki z firmware/xiao do www/fw i robi manifest.json
// (rozmiary, CRC32, hash całości, wersja z main.py). Apka wgrywa je do Snowa przez Bluetooth.
// boot.py i config.py zostają tylko na kablu (boot.py pilnuje nieudanych wgrań, config.py to ustawienia).
import fs from 'node:fs';
import path from 'node:path';

const SRC = 'firmware/xiao', OUT = 'www/fw';
const SKIP = new Set(['boot.py', 'config.py', 'test_snow.py', 'ble_test.py']);
const T = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c >>> 0; });
export const crc32 = (buf, crc = 0) => { crc = ~crc >>> 0; for (const b of buf) crc = (T[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0; return (~crc) >>> 0; };
const hex = (n) => n.toString(16).padStart(8, '0');

const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.py') && !SKIP.has(f)).sort();
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const list = files.map((name) => {
  const b = fs.readFileSync(path.join(SRC, name));
  fs.writeFileSync(path.join(OUT, name), b);
  return { name, size: b.length, crc: hex(crc32(b)) };
});
const version = (/VERSION\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(SRC, 'main.py'), 'utf8')) || [])[1] || '?';
const hash = hex(crc32(Buffer.from(list.map((f) => `${f.name} ${f.size} ${f.crc}`).join('\n'))));
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ version, hash, files: list }, null, 1));
console.log(`firmware ${version} (${hash}): ${list.length} plików, ${list.reduce((s, f) => s + f.size, 0)} B -> ${OUT}`);
