# Snow ↔ telefon: co leci przez Bluetooth

Połączenie: BLE, usługa Nordic UART (`6E400001-…`), nazwa `Snow`.
Telefon wysyła komendy tekstem, a Snow odpowiada liniami JSON zakończonymi `\n` (jedna linia to jeden komunikat).
Paczki Bluetooth mogą przeciąć linię w środku, dlatego apka skleja bajty aż do `\n`.

Czas: `ms` to zegar Snowa (milisekundy od włączenia). Gdy apka wyśle `time <ms od 1970>`, każdy komunikat ma też pole `ts`, czyli czas rzeczywisty.

## Wysyłane na żywo (nie zapisywane)
| `t` | kiedy | pola |
|---|---|---|
| `hello` | 0,7 s po połączeniu, powtarzane co 1,5 s (max 10×), aż apka wyśle `time` | `v` wersja, `boot` nr włączenia, `ms`, `seq` ostatni nr raportu, `imu` |
| `sleeping` | Snow zasypia (`why`: `app` albo `auto`), albo śpiący Snow na chwilę się obudził i pyta apkę (`since` czas zaśnięcia w s, `every` co ile s się budzi) | apka odpowiada `wake` albo `zzz` |
| `live` | co 1 s | `s` stan (`jazda`/`postoj`/`wyciag`), `e` krawędź [°] (+ palce, − pięty), `g` przeciążenie, `run` nr zjazdu (0 = brak), `rt` czas zjazdu [s], `tn` skręty w zjeździe, opcjonalnie `raw` (min do końca nagrywania surowych danych), `bat` |
| `state` | zmiana stanu | `s` |
| `turn` | po każdym skręcie | `s` `T`/`H`, `max` [°], `dur` [s], `c` 0–1 (1 = cięty, 0 = ześlizg), `g` max przeciążenie |
| `run_start` | początek zjazdu | `n`, `manual` |
| `run_drop` | fałszywy zjazd anulowany | `n` |
| `msg` / `status` / `sync_end` / `error` | odpowiedzi na komendy | |

## Raporty (zapisywane w Snow, numerowane `i`, z `b` = nr włączenia)
- **`run`** – koniec zjazdu. Pola: `n`, `ms` start, `dur` [s], `turns`, `toe`, `heel`, `maxT`, `maxH`, `carve` (% ciętych), `gmax`, `jumps`, `air` (najdłuższy lot), `crash`, `vib` (średnie drgania [g]).
  Wykresy:
  - `e5`: krawędź 5×/s
  - `g1`: max g ×10, co sekundę
  - `v1`: drgania ×100, co sekundę

  Wykresy zaczynają się `tl0` ms po `ms`. `tl` to lista skrętów `[ms od startu, ±1, max°, czas×10, cięcie%]`.
- **`jump`** – skok. Pola:
  - `air`: lot [s]
  - `h`: wysokość [cm] liczona jak na płaskim
  - `to` / `ld`: `[nos°, krawędź°]` przy wybiciu i lądowaniu
  - `spin`: obrót [°]
  - `imp`: uderzenie [g]
  - `att`: ułożenie deski co ok. 50 ms
- **`crash`** – wywrotka (eksperymentalne). Pola: `imp` [g].
- **`skate`** – koniec jazdy na łyżwach (tryb `skate`). Pola:
  - `n`, `ms` start, `dur` [s], `mv` czas w ruchu [s]
  - `st` kroki (odepchnięcia obiema nogami), `cad` średnio kroków/min w ruchu, `cadmax` najszybciej
  - `lapn` kółka, `laps` lista `[start od ms ×0,1 s, czas ×0,1 s, kroki, ±1]` (+1 przeciwnie do zegara)
  - `spr` sprinty, `sprs` ich łączny czas [s], `tl` / `tr` ostre zwroty w lewo / w prawo, `falls` upadki
  - `yaw` łączny obrót [°], `k5` kroki co 5 s

Apka pamięta ostatni odebrany numer `i` i po połączeniu wysyła `sync <ten numer>`. Snow dosyła wtedy wszystko nowsze i kończy komunikatem `sync_end`.

## Komendy
`hello`, `status`, `start`, `stop`, `cal`, `raw <min>`, `raw off`, `time <ms>`, `sync <nr>`, `files`, `del raw`, `del events`, `cal nose`, `cal gyro`, `stance regular|goofy`, `arm <cm>`, `mode skate|snow`, `sleep` (albo `zzz`), `wake`, `fw ...`, `help`

## Sen (sleep.py)
Głęboki sen bez włącznika. ESP32 we śnie nie słyszy Bluetootha, więc śpiący Snow budzi się na ~2,5 s
(pierwsza godzina co 20 s, do doby co 60 s, potem co 5 min), nadaje i czeka na apkę.
Apka połączona w tym oknie dostaje `sleeping` z `since` i odpowiada `wake` (pełny start, to samo połączenie,
potem zwykłe `hello`) albo `zzz` (od razu śpi dalej). Bez apki: śpi dalej.
Sam zasypia po `AUTO_SLEEP_MIN` minut (config.py, domyślnie 30), gdy apka nie jest połączona i nie ma jazdy.
Przed snem IMU jest wyłączane. Przycisk RESET zawsze robi zwykły start. Gdy Snow śpi, port USB znika
(Thonny go nie widzi): RESET, a potem STOP w Thonny.

## Firmware z apki (ota.py)
Apka wozi firmware (www/fw, robi go `tools/fw_bundle.mjs` z firmware/xiao bez boot.py, config.py i testów)
i wgrywa go przez Bluetooth: `fw begin <plik> <rozmiar> <crc32 hex>`, `fw w <base64 do 150 B>`, `fw end`,
na końcu `fw commit <hash paczki>`. Odpowiedzi `{"t":"fw","ok":"begin|file|commit|abort"}` albo `{"t":"fw","err":...}`.
Po `commit` Snow podmienia pliki (stare do `fw_old/`) i robi restart. `hello` ma pole `fw` (hash wgranej paczki,
`null` = wgrany kablem; brak pola = firmware sprzed 0.5, bez aktualizacji z apki).
Nowy kod startuje na próbę: boot.py liczy starty i włącza watchdog (60 s), main.py kończy próbę po 20 s pracy
albo przy zaśnięciu. Po 3 nieudanych startach boot.py przywraca `fw_old/` i restartuje.

## Montaż i kalibracja (0.6)
Snow może być przyklejony w dowolnej pozycji. `cal` (deska płasko) zapamiętuje pion deski, `cal nose`
(przód deski podniesiony o 20–40°) zapamiętuje kierunek nosa: rzut pionu na płaszczyznę deski.
Odpowiedzi `{"t":"cal","step":"flat|nose","ok":...,"deg":...}`. `stance regular|goofy` mówi, która noga
jest z przodu, czyli która strona przechyłu to palce (`{"t":"stance",...}`). Wszystko w snow_cal.json;
`NOSE_AXIS` i `EDGE_SIGN` z config.py działają tylko zapasowo (bez kroku 2). `hello` i `status` mają `stance` i `nose`.

## Snow poza środkiem deski (0.7)
`arm <cm>`: odległość Snowa od środka deski wzdłuż nosa (+ nos, − tył), np. 25 dla przedniego wiązania.
W obrocie Snow czuje wtedy siłę odśrodkową ω×(ω×r), przy 360°/s i 25 cm około 1 g, przez co lot ze spinem
nie wyglądałby na lot. Tracker odejmuje ją od akcelerometru (część z przyspieszenia kątowego pomija).
Odpowiedź `{"t":"arm","cm":...}`; `hello` i `status` mają `arm`.

## Łyżwy (0.8)
`mode skate` / `mode snow` przełącza tryb (zapisany w snow_cal.json, odpowiedź `{"t":"mode","mode":...}`,
`hello` i `status` mają `mode`). Snow jest wtedy w kieszeni, w dowolnym ułożeniu; kalibracja deski nie jest
potrzebna. `start` / `stop` działają na jazdę na łyżwach.

- Kroki: tracker liczy obrót uda w poziomie (bez obrotu wokół pionu), skate.py co sekundę szuka osi,
  wokół której noga waha się najmocniej. Jeden cykl wahnięcia = 2 kroki (obie nogi).
- Kółka: tracker trzyma pełne ułożenie (pion i stały poziomy kierunek), skate.py liczy kurs; każde 360° = kółko.
- `cal gyro`: sam dryf żyroskopu, Snow leży nieruchomo 3 s (`{"t":"cal","step":"gyro","ok":...}`).
  W trybie łyżew dryf odświeża się też sam po 4 s zupełnego bezruchu.

Na żywo w trybie łyżew:
| `t` | kiedy | pola |
|---|---|---|
| `live` | co 1 s | `m`: `sk`, `s` (`jazda`/`postoj`), `cad` kroki/min (0 = stoi), `run` nr jazdy, `rt` czas jazdy [s], `st` kroki, `lap` kółka, `hd` stopnie bieżącego kółka, `lt` jego czas [s], `bat`, `raw` |
| `lap` | po każdym kółku | `n`, `dur` [s], `st` kroki, `d` ±1 |
| `fall` | upadek w trakcie jazdy | `imp` [g] |
| `run_start` / `run_drop` | jak przy desce, z `m`: `sk` | |
