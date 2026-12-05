"""Test gór w Chrome (rozwój, nie CI): apka importuje górę z plików ASC, wysyła na udawany GitHub,
edytor na komputerze ją otwiera i zapisuje zmiany, apka je pobiera. Użycie: python3 test/gory_ui.py <katalog_na_zrzuty>"""
import base64, json, os, re, subprocess, sys, time
import numpy as np
from pyproj import Transformer
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'www'); PORT = 8141
X0, Y0, NC, NR = 556950.0, 188330.0, 420, 640
x = np.arange(NC); y = np.arange(NR)[::-1]; X, Y = np.meshgrid(x, y)
Z = 600 + Y * 0.22 + 8 * np.sin(X / 50) - 22 * np.exp(-((X - 90) / 28) ** 2) - 18 * np.exp(-((X - 340) / 30) ** 2)
rng = np.random.default_rng(3); C = np.zeros_like(Z)
for _ in range(700):
    cx, cy, h = (rng.normal(90, 20) if rng.random() < .5 else rng.normal(340, 22)), rng.uniform(0, NR), rng.uniform(12, 26)
    C = np.maximum(C, h * np.exp(-(((X - cx) ** 2 + (Y - cy) ** 2) / 6.0)))
def asc(fn, A):
    with open(fn, 'w') as f:
        f.write(f"ncols {NC}\nnrows {NR}\nxllcorner {X0}\nyllcorner {Y0}\ncellsize 1.0\nNODATA_value -9999\n"); np.savetxt(f, A, fmt='%.2f')
asc(OUT + '/nmt.asc', Z); asc(OUT + '/nmpt.asc', Z + C)
T = Transformer.from_crs(2180, 4326, always_xy=True)
ll = lambda xx, yy: dict(zip(('lon', 'lat'), T.transform(X0 + xx, Y0 + yy)))
OVERPASS = {'elements': [
    {'type': 'way', 'tags': {'aerialway': 'chair_lift', 'name': 'Kolej Test'}, 'geometry': [ll(215, 40), ll(240, 600)]},
    {'type': 'way', 'tags': {'aerialway': 't-bar', 'name': 'Orczyk Las'}, 'geometry': [ll(160, 80), ll(170, 420)]},
    {'type': 'way', 'tags': {'piste:type': 'downhill', 'piste:difficulty': 'easy', 'name': 'Niebieska'}, 'geometry': [ll(200, 620), ll(170, 400), ll(195, 200), ll(185, 30)]},
    {'type': 'way', 'tags': {'piste:type': 'downhill', 'piste:difficulty': 'advanced', 'name': 'Czarna'}, 'geometry': [ll(270, 610), ll(290, 300), ll(265, 40)]},
    {'type': 'way', 'tags': {'building': 'yes', 'name': 'Karczma'}, 'geometry': [ll(240, 15), ll(262, 22), ll(258, 34), ll(236, 27), ll(240, 15)]},
    {'type': 'way', 'tags': {'highway': 'secondary', 'name': 'Zakopiańska'}, 'geometry': [ll(-20, 8), ll(150, 12), ll(300, 6), ll(440, 14)]},
    {'type': 'way', 'tags': {'highway': 'residential'}, 'geometry': [ll(150, 12), ll(140, 90), ll(120, 160)]},
    {'type': 'way', 'tags': {'highway': 'track'}, 'geometry': [ll(300, 6), ll(330, 200), ll(310, 420), ll(260, 630)]},
    {'type': 'way', 'tags': {'highway': 'service'}, 'geometry': [ll(240, 15), ll(215, 40)]},
    {'type': 'node', 'lat': ll(60, 30)['lat'], 'lon': ll(60, 30)['lon'], 'tags': {'place': 'village', 'name': 'Spytkowice'}},
    {'type': 'node', 'lat': ll(250, 625)['lat'], 'lon': ll(250, 625)['lon'], 'tags': {'natural': 'peak', 'name': 'Wierch', 'ele': '760'}}]}

# ---- udawany GitHub: repo w pamięci ----
FILES = {}; COMMITS = []; sha_n = [0]
def gh(route):
    r = route.request; u = r.url.replace('https://api.github.com', ''); m = r.method
    hdr = {'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}
    if m == 'OPTIONS': return route.fulfill(status=204, headers={**hdr, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,PUT,DELETE'})
    if u == '/user': return route.fulfill(status=200, headers=hdr, body=json.dumps({'login': 'Loop-hash'}))
    if u == '/repos/Loop-hash/snow-gory': return route.fulfill(status=200, headers=hdr, body='{}')
    mm = re.match(r'/repos/Loop-hash/snow-gory/contents/(.*)', u)
    if not mm: return route.fulfill(status=404, headers=hdr, body='{}')
    path = mm.group(1)
    if m == 'GET':
        if path in FILES:
            if 'raw' in (r.headers.get('accept') or ''): return route.fulfill(status=200, headers=hdr, body=FILES[path]['text'])
            return route.fulfill(status=200, headers=hdr, body=json.dumps({'sha': FILES[path]['sha']}))
        kids = {}
        for p in FILES:
            if p.startswith(path + '/'):
                rest = p[len(path) + 1:].split('/')
                kids[rest[0]] = {'name': rest[0], 'path': path + '/' + rest[0], 'type': 'dir' if len(rest) > 1 else 'file', 'sha': FILES[p]['sha'] if len(rest) == 1 else 'd'}
        return route.fulfill(status=200 if kids else 404, headers=hdr, body=json.dumps(list(kids.values())))
    if m == 'PUT':
        b = json.loads(r.post_data); old = FILES.get(path)
        if (old and b.get('sha') != old['sha']) or (not old and b.get('sha')): return route.fulfill(status=409, headers=hdr, body='{"message":"sha"}')
        sha_n[0] += 1; s = 'sha%d' % sha_n[0]; FILES[path] = {'text': base64.b64decode(b['content']).decode(), 'sha': s}; COMMITS.append(b['message'])
        return route.fulfill(status=200, headers=hdr, body=json.dumps({'content': {'sha': s}}))
    if m == 'DELETE':
        FILES.pop(path, None); return route.fulfill(status=200, headers=hdr, body='{}')
OSM_FAIL = [8]   # pierwsze 8 zapytań (obie rundy po 4 serwery) dostaje 429: podgląd ma pokazać błąd i przycisk ponowienia
OSM_HOSTS = []
# ---- udawany Geoportal (WCS, ASC) i wyszukiwarka ----
def Zf(x, y):
    u, v = x - X0, y - Y0
    return 600 + v * 0.22 + 8 * np.sin(u / 50) - 22 * np.exp(-((u - 90) / 28) ** 2) - 18 * np.exp(-((u - 340) / 30) ** 2)
GP_CALLS = []
def geoportal(route):
    from urllib.parse import urlparse, parse_qs
    u = urlparse(route.request.url); q = {k.upper(): v[0] for k, v in parse_qs(u.query).items()}; surf = 'NMPT' in u.path
    hdr = {'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain'}
    if q.get('REQUEST') == 'GetCapabilities':
        GP_CALLS.append('caps'); return route.fulfill(status=200, headers=hdr, body='<WCS_Capabilities><CoverageOfferingBrief><name>%s</name></CoverageOfferingBrief></WCS_Capabilities>' % ('DSM_PL-EVRF2007-NH' if surf else 'DTM_PL-EVRF2007-NH'))
    x0, y0, x1, y1 = map(float, q['BBOX'].split(',')); w, h = int(q['WIDTH']), int(q['HEIGHT']); cs = (x1 - x0) / w
    GP_CALLS.append(('nmpt ' if surf else 'nmt ') + str(round(cs, 2)))
    xs = x0 + (np.arange(w) + 0.5) * cs; ys = y1 - (np.arange(h) + 0.5) * cs; XX, YY = np.meshgrid(xs, ys); A = Zf(XX, YY)
    if surf:
        A = A + np.where(((np.abs(XX - X0 - 90) < 40) | (np.abs(XX - X0 - 340) < 40)) & ((np.round(XX / 7) + np.round(YY / 7)) % 2 == 0), 18, 0)
    A = np.where((XX < X0 - 3000) | (YY > Y0 + 4000), -9999, A)   # kawałek bez danych, jak granica kraju
    import io; b = io.StringIO()
    if surf:   # na boku, jak prawdziwe NMPT: kolumny = północ, wiersze = wschód (od wschodu), xllcorner = northing
        b.write(f"ncols {h}\nnrows {w}\nxllcorner {y0}\nyllcorner {x0}\ncellsize {cs}\nNODATA_value -9999\n"); np.savetxt(b, A[::-1, ::-1].T, fmt='%.2f')
    else:
        b.write(f"ncols {w}\nnrows {h}\nxllcorner {x0}\nyllcorner {y0}\ncellsize {cs}\nNODATA_value -9999\n"); np.savetxt(b, A, fmt='%.2f')
    body = b.getvalue()
    if surf:   # jak prawdziwa usługa NMPT: multipart/related z opisem GML i danymi ASC
        body = '--wcs\r\nContent-Type: text/xml\r\n\r\n<gml:RectifiedGridCoverage/>\r\n--wcs\r\nContent-Type: image/x-aaigrid\r\nContent-ID: coverage/out.asc\r\n\r\n' + body + '\r\n--wcs--\r\n'
        hdr = dict(hdr, **{'Content-Type': 'multipart/related; boundary="wcs"'})
    route.fulfill(status=200, headers=hdr, body=body)
CEN = T.transform(X0 + NC / 2, Y0 + NR / 2); BB = [T.transform(X0, Y0), T.transform(X0 + NC, Y0 + NR)]
def nominatim(route):
    route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json'}, body=json.dumps([
        {'name': 'Stok Testowy', 'display_name': 'Stok Testowy, Spytkowice, gmina Jordanów, małopolskie', 'lat': str(CEN[1]), 'lon': str(CEN[0]), 'type': 'winter_sports',
         'boundingbox': [str(BB[0][1]), str(BB[1][1]), str(BB[0][0]), str(BB[1][0])]},
        {'name': 'Spytkowice', 'display_name': 'Spytkowice, powiat nowotarski', 'lat': str(CEN[1] - 0.01), 'lon': str(CEN[0]), 'type': 'village'}]))
def overpass(route):
    OSM_HOSTS.append(route.request.url.split('/')[2])
    if 'out%20tags%20bb' in (route.request.post_data or '') or 'out tags bb' in (route.request.post_data or ''):   # ośrodki w okolicy
        els = []
        for e in OVERPASS['elements']:
            if e['tags'].get('aerialway'):
                la = [g['lat'] for g in e['geometry']]; lo = [g['lon'] for g in e['geometry']]
                els.append({'type': 'way', 'tags': e['tags'], 'bounds': {'minlat': min(la), 'maxlat': max(la), 'minlon': min(lo), 'maxlon': max(lo)}})
        a, b = ll(120, 20), ll(300, 620); els.append({'type': 'way', 'tags': {'landuse': 'winter_sports', 'name': 'Stok Testowy'}, 'bounds': {'minlat': a['lat'], 'maxlat': b['lat'], 'minlon': a['lon'], 'maxlon': b['lon']}})
        c = ll(1500, 300); els.append({'type': 'way', 'tags': {'aerialway': 't-bar', 'name': 'Wyciąg Daleki'}, 'bounds': {'minlat': c['lat'], 'maxlat': c['lat'] + 0.003, 'minlon': c['lon'], 'maxlon': c['lon'] + 0.001}})
        return route.fulfill(status=200, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}, body=json.dumps({'elements': els}))
    if OSM_FAIL[0] > 0:
        OSM_FAIL[0] -= 1; return route.fulfill(status=429, headers={'Access-Control-Allow-Origin': '*'}, body='rate_limited')
    route.fulfill(status=200, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'}, body=json.dumps(OVERPASS))

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(0.8)
errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = b.new_context(viewport={'width': 412, 'height': 880}, device_scale_factor=2)
        ctx.route('https://api.github.com/**', gh); ctx.route(re.compile(r'https://(overpass-api\.de|overpass\.kumi\.systems|maps\.mail\.ru|overpass\.private\.coffee)/'), overpass)
        ctx.route(re.compile(r'https://(fonts|cdn)\.'), lambda r: r.abort())
        ctx.route('https://mapy.geoportal.gov.pl/**', geoportal); ctx.route('https://nominatim.openstreetmap.org/**', nominatim)
        app = ctx.new_page()
        app.on('console', lambda m: m.type == 'error' and errs.append('app: ' + m.text[:300])); app.on('pageerror', lambda e: errs.append('app PAGEERROR ' + str(e)[:400]))
        app.goto(f'http://localhost:{PORT}/index.html'); app.wait_for_timeout(800)
        # Ustawienia -> GitHub
        app.click('.tabs button[data-view=settings]'); app.fill('#ghToken', 'github_pat_TEST'); app.click('[data-act=gh-save]'); app.wait_for_timeout(800)
        app.screenshot(path=OUT + '/a1_github.png', full_page=False)
        app.click('[data-act=gh-edit]'); app.click('[data-act=gh-forget]'); app.locator('.danger').scroll_into_view_if_needed(); app.screenshot(path=OUT + '/a1b_odlacz.png')
        app.click('[data-act=gh-forget-no]'); app.click('[data-act=gh-cancel]'); print('GitHub nadal połączony:', app.locator('.kv b.ok').inner_text())
        # Mapa -> import
        app.click('.tabs button[data-view=map]'); app.wait_for_timeout(600); app.screenshot(path=OUT + '/a2_mapa_pusta.png')
        app.click('[data-act=m-import]'); app.screenshot(path=OUT + '/a2b_nowa.png'); app.click('[data-act=m-src][data-src=files]'); app.set_input_files('#mNmt', OUT + '/nmt.asc'); app.wait_for_timeout(200); app.set_input_files('#mNmpt', OUT + '/nmpt.asc'); app.wait_for_timeout(200)
        app.fill('#mName', 'Spytkowice Test'); app.screenshot(path=OUT + '/a3_import.png')
        app.click('[data-act=m-imp-next]'); app.wait_for_selector('#mCrop', timeout=30000); app.wait_for_timeout(300)
        app.wait_for_function("document.getElementById('mOsmInfo') && !/Pobieram/.test(document.getElementById('mOsmInfo').textContent)", timeout=30000)
        print('podgląd przy przeciążonym OSM:', app.locator('#mOsmInfo').inner_text(), '| ponów widoczne:', app.locator('#mOsmRetry').is_visible(), '| serwery:', sorted(set(OSM_HOSTS)))
        app.screenshot(path=OUT + '/a4b_osm_blad.png'); app.click('#mOsmRetry')
        app.wait_for_function("!/Pobieram/.test(document.getElementById('mOsmInfo').textContent)", timeout=30000); app.wait_for_timeout(300)
        print('mapa OSM:', app.locator('#mOsmInfo').inner_text(), '| dopasuj widoczne:', app.locator('#mFit').is_visible(), '|', app.locator('#mCropInfo').inner_text())
        app.screenshot(path=OUT + '/a4a_kadr_mapa.png')
        cb = app.locator('#mCrop').bounding_box(); app.mouse.move(cb['x'] + cb['width'] * .05, cb['y'] + cb['height'] * .03); app.mouse.down(); app.mouse.move(cb['x'] + cb['width'] * .95, cb['y'] + cb['height'] * .97, steps=6); app.mouse.up()
        print('kadr:', app.locator('#mCropInfo').inner_text()); app.screenshot(path=OUT + '/a4_kadr.png')
        app.click('[data-act=m-imp-build]'); app.wait_for_selector('.mtn', timeout=60000); app.wait_for_timeout(2500)
        print('lista:', app.locator('.mtn').first.inner_text().replace('\n', ' | ')); app.screenshot(path=OUT + '/a5_lista.png')
        print('GitHub po imporcie:', sorted(FILES), COMMITS)
        app.click('[data-act=m-import]'); app.click('label.sw:has(#mForest)'); app.fill('#mQ', 'Spytkowice wyciąg'); app.press('#mQ', 'Enter'); app.wait_for_selector('.prow', timeout=10000)
        app.screenshot(path=OUT + '/g1_szukaj.png'); app.click('.prow >> nth=1')
        app.wait_for_function("/który ośrodek/.test(document.body.innerText)", timeout=15000); app.wait_for_timeout(200)
        print('ośrodki:', [x.replace('\n', ' | ') for x in app.locator('.prow').all_inner_texts()]); app.screenshot(path=OUT + '/g1b_osrodki.png')
        app.click('.prow >> nth=0')
        app.wait_for_selector('#mCrop', timeout=30000); app.wait_for_function("!/Pobieram/.test(document.getElementById('mOsmInfo').textContent)", timeout=30000); app.wait_for_timeout(300)
        print('geoportal podgląd:', GP_CALLS[:3], '|', app.locator('#mCropInfo').inner_text()); app.screenshot(path=OUT + '/g2_kadr.png')
        app.click('[data-act=m-imp-build]'); app.wait_for_function("document.querySelectorAll('.mtn').length >= 2", timeout=90000); app.wait_for_timeout(1500)
        print('geoportal zapytania:', sorted(set(GP_CALLS)), '| góry:', [x.replace('\n', ' | ') for x in app.locator('.mtn').all_inner_texts()])
        app.screenshot(path=OUT + '/g3_lista.png')
        n0 = len(COMMITS); app.click('[data-act=m-forest]'); app.wait_for_function("!document.querySelector('[data-act=m-forest]')", timeout=60000); app.wait_for_timeout(2500)
        print('po Dodaj las:', [x.split('\n')[2] for x in app.locator('.mtn').all_inner_texts()], '| commity:', COMMITS[n0:])
        app.click('[data-act=m-3d] >> nth=0'); app.wait_for_timeout(5000); app.screenshot(path=OUT + '/g4_3d.png'); app.click('[data-act=m-3d-close]')
        app.click('[data-act=m-3d] >> nth=-1'); app.wait_for_timeout(5000); app.screenshot(path=OUT + '/a6_3d.png')
        app.click('[data-act=m-3d-close]')
        # edytor na PC
        ed = ctx.new_page(); ed.set_viewport_size({'width': 1400, 'height': 860})
        ed.on('console', lambda m: m.type == 'error' and errs.append('ed: ' + m.text[:300])); ed.on('pageerror', lambda e: errs.append('ed PAGEERROR ' + str(e)[:400]))
        ed.add_init_script("localStorage.setItem('snowgory:gh', JSON.stringify({token:'github_pat_TEST',owner:'Loop-hash',repo:'snow-gory'}))")
        ed.goto(f'http://localhost:{PORT}/edytor/index.html'); ed.wait_for_function("!document.getElementById('load')", timeout=30000); ed.wait_for_timeout(1500)
        print('edytor:', ed.evaluate("({gora:__snow.P.name, obiekty:__snow.S.objects.length, drzew:__snow.P.trees.length/3})"), ed.locator('#cloud').inner_text())
        ed.screenshot(path=OUT + '/e1_edytor.png')
        ed.evaluate("()=>{const s=__snow; s.setTool('building'); s.place([150,30]); s.setTool('lamprow'); s.place([205,60]); s.place([215,560]); s.setTool('select');}")
        ed.evaluate("()=>__snow.saveGH()"); ed.wait_for_timeout(1200); print('edytor zapis:', ed.locator('#cloud').inner_text(), COMMITS[-1:])
        print('drogi w edytorze:', ed.evaluate("__snow.S.objects.filter(o=>o.t==='road').map(o=>o.kind+':'+o.pts.length).join(' ')"), '| napisy:', ed.evaluate("__snow.S.objects.filter(o=>o.t==='label').map(o=>o.text).join(', ')"))
        ed.evaluate("__snow.setNight(true)"); ed.wait_for_timeout(800); ed.screenshot(path=OUT + '/e2_noc.png')
        ed.evaluate("__snow.setNight(false)")
        ed.click('#imp'); ed.set_input_files('#fnmt', OUT + '/nmt.asc'); ed.set_input_files('#fnmpt', OUT + '/nmpt.asc'); ed.fill('#gname', 'Druga'); ed.click('#goasc')
        ed.wait_for_selector('#cropc', timeout=30000); ed.wait_for_function("!/Pobieram/.test(document.getElementById('cosm').textContent)", timeout=15000); ed.wait_for_timeout(300)
        print('edytor kadr:', ed.locator('#cosm').inner_text()); ed.screenshot(path=OUT + '/e4_kadr.png'); ed.click('[data-close]')
        ed.click('#imp'); ed.fill('#gq', 'Spytkowice'); ed.click('#gfind'); ed.wait_for_selector('.btn.place', timeout=10000); ed.click('.btn.place >> nth=1')
        ed.wait_for_function("/który ośrodek/.test(document.getElementById('gplaces').innerText)", timeout=15000); print('edytor ośrodki:', ed.locator('#gplaces').inner_text().replace('\n', ' | ')); ed.click('.btn.place >> nth=0')
        ed.wait_for_selector('#cropc', timeout=30000); ed.wait_for_timeout(1500); print('edytor geoportal:', ed.locator('#cinfo').inner_text()); ed.screenshot(path=OUT + '/e5_gp.png'); ed.click('[data-close]')
        ed.click('#gory'); ed.wait_for_timeout(800); ed.screenshot(path=OUT + '/e3_gory.png')
        # apka pobiera zmiany
        app.click('[data-act=m-sync]'); app.wait_for_timeout(2500)
        print('apka po sync:', app.locator('.card .dim').first.inner_text(), '|', app.locator('.mtn').first.inner_text().replace('\n', ' | '))
        app.screenshot(path=OUT + '/a7_po_sync.png')
        app.click('[data-act=m-osm]'); app.wait_for_timeout(2500); print('dodaj z OSM drugi raz:', app.locator('.toast, #toast').last.inner_text() if app.locator('.toast, #toast').count() else '?')
        app.click('[data-act=m-del]'); app.click('[data-act=m-del-yes]'); app.wait_for_timeout(1500)
        print('po usunięciu w apce, GitHub:', sorted(FILES), '| lista:', app.locator('.mtn').count())
        b.close()
finally:
    srv.terminate()
    print('BŁĘDY:', len(errs)); [print(' ', e) for e in errs[:15]]
    print('GP:', GP_CALLS[:12])
