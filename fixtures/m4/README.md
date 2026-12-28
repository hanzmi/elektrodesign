# Referenční dům

[Stáhnout ukázku](./reference.edc) a otevřít v aplikaci Stavonaut přes Domů → Otevřít .edc.

Spuštění z kořene repozitáře

```sh
ED_REFERENCE_PATH=./reference.edc pnpm exec vitest run fixtures/m4/reference.test.ts
```

Bez proměnné prostředí test nic nezapisuje. Zadaný výstupní soubor se přepíše.

Dvě fiktivní podlaží 6 × 4 m podle dum-trasy.json rozšiřujeme o garáž s oknem a dveřmi, rack a pásek. Osm ručně spočítaných kabelů má celkem 57 100 mm bez rezerv. LED pásek 2,5 m při 8 W/m a 120 Kč/m představuje 20 W a 300 Kč. Rack má 12 U, switch má 16 měděných portů a 2 SFP. Pásek i rack jsou samostatné ukázky bez navrženého napájení.

Projekt je úmyslně nedokončený. Dvě tlačítka nemají vazbu, KNX nemá zdroj, tři jističe nemají fázi ani jmenovitý proud, dva zásuvkové obvody nemají chránič a chybí SPD. Spolu se čtyřmi nálezy chybějících hodnot očekáváme 16 nálezů collectFindings. Chybějící rezervy všech osmi kabelů se ověřují zvlášť. Nejde o vzor bezpečné instalace.

Samostatný test importu měří kalibraci a rekonstrukci z vektorových úseček domu 10 × 6 m v import/house-outline.json. Ověřuje 7 stěn, 6 uzlů s odchylkou pod 1 mm, dva T-styky a polohu otvoru. Nepokrývá extrakci z PDF ani OCR.
