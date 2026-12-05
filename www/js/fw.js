// Firmware Snowa wożony w apce (www/fw, robi go tools/fw_bundle.mjs) i wgrywany przez Bluetooth.
// Protokół po stronie Snowa: firmware/xiao/ota.py.
let manifest = null;
export async function bundle() {
  if (manifest) return manifest;
  try { const r = await fetch('fw/manifest.json', { cache: 'no-store' }); if (r.ok) manifest = await r.json(); } catch (e) { /* brak paczki */ }
  return manifest;
}

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };

// send(cmd) -> Promise<bool>, expect(ok) -> Promise na odpowiedź {"t":"fw","ok":ok} (albo błąd),
// onProgress({file, k, n, pct})
export async function flash({ send, expect, onProgress }) {
  const m = await bundle();
  if (!m) throw new Error('w apce nie ma paczki firmware');
  const files = [];
  for (const f of m.files) {
    const r = await fetch('fw/' + f.name, { cache: 'no-store' });
    if (!r.ok) throw new Error('brak pliku ' + f.name);
    files.push([f, new Uint8Array(await r.arrayBuffer())]);
  }
  const total = files.reduce((s, [, b]) => s + b.length, 0); let done = 0;
  const must = async (cmd) => { if (!(await send(cmd))) throw new Error('Snow się rozłączył'); };
  try {
    for (let k = 0; k < files.length; k++) {
      const [f, b] = files[k];
      const ack = expect('begin'); await must(`fw begin ${f.name} ${b.length} ${f.crc}`); await ack;
      for (let i = 0; i < b.length; i += 150) {
        await must('fw w ' + b64(b.subarray(i, i + 150)));
        done += Math.min(150, b.length - i);
        onProgress({ file: f.name, k: k + 1, n: files.length, pct: Math.round((done / total) * 100) });
      }
      const fin = expect('file'); await must('fw end'); await fin;
    }
    const c = expect('commit', 20000); await must('fw commit ' + m.hash); await c;
  } catch (e) {
    try { await send('fw abort'); } catch (x) { /* */ }
    throw e;
  }
  return m;
}
