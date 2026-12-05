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

Apka pamięta ostatni odebrany numer `i` i po połączeniu wysyła `sync <ten numer>`. Snow dosyła wtedy wszystko nowsze i kończy komunikatem `sync_end`.

## Komendy
`hello`, `status`, `start`, `stop`, `cal`, `raw <min>`, `raw off`, `time <ms>`, `sync <nr>`, `files`, `del raw`, `del events`, `sleep` (albo `zzz`), `wake`, `help`

## Sen (sleep.py)
Głęboki sen bez włącznika. ESP32 we śnie nie słyszy Bluetootha, więc śpiący Snow budzi się na ~2,5 s
(pierwsza godzina co 20 s, do doby co 60 s, potem co 5 min), nadaje i czeka na apkę.
Apka połączona w tym oknie dostaje `sleeping` z `since` i odpowiada `wake` (pełny start, to samo połączenie,
potem zwykłe `hello`) albo `zzz` (od razu śpi dalej). Bez apki: śpi dalej.
Sam zasypia po `AUTO_SLEEP_MIN` minut (config.py, domyślnie 30), gdy apka nie jest połączona i nie ma jazdy.
Przed snem IMU jest wyłączane. Przycisk RESET zawsze robi zwykły start. Gdy Snow śpi, port USB znika
(Thonny go nie widzi): RESET, a potem STOP w Thonny.
