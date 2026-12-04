# Paczka góry Snow (`*.snowgora.json`)

Plik zapisywany przez edytor gór (przycisk Eksportuj) i czytany przez apkę (Importuj górę).

| pole | znaczenie |
|---|---|
| `format`, `v` | `"snowgora"`, `1` |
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
- `label`: `p`, `text`

Źródła: NMT i NMPT z geoportal.gov.pl (GUGiK), wyciągi/trasy/budynki z OpenStreetMap (© współtwórcy OSM, ODbL).
