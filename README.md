# Snow

Tracker na deskę snowboardową: XIAO ESP32-C3 z czujnikiem LSM6DS3 na desce plus apka na Androida.

- **`firmware/`**: kod na XIAO w MicroPythonie. Snow sam wykrywa zjazdy, skręty, skoki i wywrotki, a do telefonu wysyła gotowe raporty przez Bluetooth. W trybie łyżew (Snow w kieszeni) liczy kroki, kółka, sprinty, ostre zwroty i upadki. Opis komunikatów jest w `firmware/PROTOKOL.md`, a symulator dnia na stoku w `firmware/sim/`.
- **`www/`**: apka (Capacitor, czysty JS) z ekranami Dzień, Zjazd, Mapa i Ustawienia. Apka łączy się ze Snowem, zapisuje ślad GPS i podaje podsumowania w słuchawkach.
- **`www/edytor/`**: edytor gór 3D na komputer (wyciągi, budynki, lampy, trasy). Działa pod https://loop-hash.github.io/Snow/edytor/ i synchronizuje się z apką przez GitHuba. Opis w `GORY.md`.
- **`android/`**: projekt Androida. APK buduje się samo po każdym pushu na `main` i trafia do wydania [latest](https://github.com/Loop-hash/snow/releases/latest).

Instalacja: pobierz `Snow.apk` z wydania latest. Później aktualizujesz apkę w Ustawieniach.
