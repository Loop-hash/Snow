# Góry Snow: import, edytor, format

Jak to działa:
1. **Apka → Mapa → Importuj górę**. Domyślnie **Z Geoportalu**: wpisujesz stok albo miejscowość (wyszukiwarka OSM Nominatim, zapasowo Photon). Gdy to miejscowość, apka pokazuje ośrodki w promieniu 8 km (nazwane obszary `landuse=winter_sports` z OSM i skupiska wyciągów), do wyboru pojedynczo albo wszystkie razem. Potem pobiera podgląd rzeźby terenu z usługi WCS GUGiK (`PZGIK/NMT/GRID1/WCS/DigitalTerrainModel`, format ASC). Na podglądzie są drogi, wyciągi, trasy i nazwy z OpenStreetMap, a ramka sama obejmuje wyciągi i trasy. Po zaznaczeniu obszaru apka pobiera NMT w oczku siatki góry i NMPT (las, `PZGIK/NMPT/GRID1/WCS/DigitalSurfaceModel`) w kafelkach po ≤ 1000 px. Alternatywnie **Z plików .asc** pobranych ręcznie z geoportalu. Przycisk **Dodaj z OSM** dociąga do istniejącej góry to, czego jeszcze na niej nie ma (np. drogi).
2. Apka wysyła górę do prywatnego repo **`snow-gory`** na GitHubie (token w Ustawieniach → Góry na GitHubie).
3. **Edytor na komputerze**: https://loop-hash.github.io/Snow/edytor/ (kod w `www/edytor/`). Otwiera góry z tego samego repo, zapisuje zmiany co kilka sekund.
4. Apka pobiera zmiany przyciskiem **Synchronizuj** na ekranie Mapa. Ten sam edytor otwiera się w apce jako podgląd 3D (bez edycji).

Token: fine-grained, tylko repo `snow-gory`, uprawnienie *Contents: Read and write*. Nigdy nie wpisuj tokenu z dostępem do repo `Snow` (apka się z niego aktualizuje).

## Repo `snow-gory`

```
gory/<id>/teren.json     teren i drzewa (format "snowgora-teren", pola jak niżej bez "objects")
gory/<id>/obiekty.json   { v, id, name, objects, updatedAt, by: "apka" | "edytor" }
```

Teren zmienia się tylko przy imporcie. Obiekty zmienia edytor (i apka przy imporcie). Wygrywa nowszy `updatedAt`.

## Paczka w jednym pliku (`*.snowgora.json`)

Edytor potrafi też zapisać i wczytać całą górę jako jeden plik (przycisk Plik), np. na kopię zapasową.

| pole | znaczenie |
|---|---|
| `format`, `v` | `"snowgora"` (paczka) albo `"snowgora-teren"` (sam teren), `1` |
| `id`, `name` | identyfikator (slug) i nazwa góry |
| `crs` | `"EPSG:2180"` (PUWG 1992) |
| `x0`, `y0` | współrzędne węzła (0,0) siatki, róg południowo-zachodni [m] |
| `step`, `nx`, `ny` | krok siatki [m] i liczba węzłów; wiersz `j` rośnie na północ, kolumna `i` na wschód |
| `zmin`, `zs` | wysokość = `zmin + dem[j*nx+i] * zs` [m n.p.m.] |
| `dem` | base64, Uint16 little-endian |
| `trees`, `ts`, `th` | base64, Uint16 trójki: `x*1/ts`, `y*1/ts` [m od x0,y0], `wysokość*1/th` |
| `objects` | lista obiektów, współrzędne `[x, y]` w metrach od `x0, y0` |

Obiekty:
- `lift`: `kind` (orczyk / krzeselko / gondola), `name`, `a` (dolna stacja), `b` (górna), `sp` (co ile podpora), `h` (wys. podpór), `cabs`
- `building`: `name`, `p`, `rot` [° od wschodu, przeciwnie do zegara], `w`, `d`, `h`, `roof` (dwuspadowy / plaski), `wall`, `roofc`
- `lamp`: `p`, `h`; `lamprow`: `a`, `b`, `sp`, `h`
- `cannon`: `p`, `rot`, `on`
- `piste`: `name`, `diff` (zielona / niebieska / czerwona / czarna), `w` [m], `pts` (od góry do dołu)
- `road`: `kind` (glowna / lokalna / dojazd / polna), `name`, `w` [m], `pts`; z OSM przycięte do krawędzi terenu
- `label`: `p`, `text`; nazwy miejscowości i szczytów z OSM mają `src: "osm"` i `osm` (place / peak)

Obiekty z OpenStreetMap mają `src: "osm"`.

Źródła: NMT i NMPT z geoportal.gov.pl (GUGiK), wyciągi/trasy/budynki z OpenStreetMap (© współtwórcy OSM, ODbL).
