# Fixtures souboru projektu .edc

- `v0-minimal.project.json` – `project.json` z fiktivní prototypové verze schématu 0.
  Test v `packages/io` ho zabalí do .edc a ověří migraci na aktuální verzi.
  Při každé nové verzi schématu sem přibude fixture předchozí verze.
- `v1-one-floor.project.json` – projekt verze 1 (M0) s jedním podlažím; migrace v1 → v2 (M1).
- `v2-hst-door.project.json` – projekt verze 2 se stěnou, HST a dveřmi; migrace v2 → v3
  (dělení HST a PSK na dílce).
- `v3-hst-door.project.json` – týž projekt ve verzi 3; migrace v3 → v4 (kopie importních profilů, M1b).
- `v4-room.project.json` – projekt verze 4 se stěnou, otvory a místností; migrace v4 → v5
  (stav kontroly návrhu `review`, původ místností, M1c).
- `v5-room.project.json` – týž projekt ve verzi 5; migrace v5 → v6 (prvky, rámečky, vlastní
  katalogové položky a výchozí montážní hodnoty, M2).
- `v6-device.project.json` – týž projekt ve verzi 6 s jednou zásuvkou; migrace v6 → v7 (rozvaděče,
  přístroje, připojení a ovládací vazby, M3).
- `v7-device.project.json` – týž projekt ve verzi 7 (prázdné rozvaděče a připojení); migrace
  v7 → v8 (instalační režim, obvody s fází, KNX linie a skupinové adresy, M3b).
- `v8-device.project.json` – týž projekt ve verzi 8 (klasika, bez linií); migrace v8 → v9 (kabelové
  trasy, stoupačky, kabely, rezervy, M4).
- `v9-routes.project.json` – týž projekt ve verzi 9 s druhým podlažím, dvěma navazujícími drážkami,
  stoupačkou, odděleným žlabem a kabelem s průchozím uzlem; migrace v9 → v10 (pojmenované trasy
  T1/T2/S1, volba tras u kabelu).
- `v10-bus-line.project.json` – projekt z `v9-routes` ve verzi 10 s linií KNX 1.1 a jedním účastníkem;
  migrace v10 → v11 (ruční pořadí řetězu linie, M4b).
- `v11-cable.project.json` – týž projekt ve verzi 11 (linie s automatickým pořadím, vodič se zvolenou
  trasou); migrace v11 → v12 (body zalomení volného vodiče, M4b).
- `v12-panel.project.json` – projekt z `v11-cable` ve verzi 12 s rozvaděčem RP, chráničem FI01 a jističem
  FA01 pod ním; migrace v12 → v13 (skříň rozvaděče, přívod z vývodu, šířka a poloha přístrojů, M5).
- `v14-panel.project.json` – projekt z `v12-panel` ve verzi 14 (skříň s rezervou 20 %, přístroje bez
  polohy a fází); migrace v14 → v15 (údaje z výkresu rozvaděče: popis, vypínací schopnost, kabel
  a poznámka přístroje, stav kontroly; rozměry, krytí, max. proud a rezerva skříně, M7a).
- `v15-panel.project.json` – týž projekt ve verzi 15; migrace v15 → v16 (popisky obvodů z výkresu
  elektroinstalace, M7b).
