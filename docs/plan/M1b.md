# M1b Import PDF – plán a otázky

Stav: schváleno 8. 12. 2026 s navrženými odpověďmi (sekce 8). Navazuje na `docs/plan/M1.md` (sekce 4 a 5) a rozhodnutí Q1–Q9.
Zdroj: SPEC Modul 1, FINDINGS §1, sonda nad `d.1_04_pudorys.pdf` (sekce 2).

## 1. Cíl a akceptace

M1b převede vektorové PDF půdorysu na návrh stěn a otvorů, které uživatel zkontroluje a přijme.
Zároveň doplní PDF jako podklad podlaží (zatím jde jen obrázek).

| #   | Cíl (z M1.md)                                                                    | Jak se ověří                                                            |
| --- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A2  | počty otvorů podle výpisu prvků (o.01–o.05, d.01–d.04, v.01) a žaluzie r.01–r.04 | golden test nad `floorplan.expected.json` (lokálně)                     |
| A3  | vnější rozměr 19 380 × 9 630 mm ± 20 mm                                          | golden test                                                             |
| A4  | uložený importní profil zpracuje výkres znovu bez ručního třídění                | test: import → uložit profil → nový import bez zásahu = stejný výsledek |
| A0  | PDF jako podklad podlaží s automatickým měřítkem z razítka                       | unit (měřítko) + e2e (podklad se zobrazí ve správné velikosti)          |

Do M1c zůstává: místnosti z importu (čísla, názvy, plochy z tabulky – A1), kontrolní seznam
návrhů s přijetím po jednom a oprava nejvýše 2 akcemi (A5).

## 2. Co ukázala nová sonda

- Styly čar podle tloušťky (pt): 0,37 (3 091 cest), výplně bez čáry (1 203), 0,51 (201), 0,71 (199),
  0,99 (93), 1,42 (61). Dveřní oblouky jsou Bézierovy křivky ve stylu 0,51 pt (34 kusů).
- **Styl 1,42 pt má i rámeček listu** (2 cesty přes celý list 52 500 × 29 700 mm v měřítku).
  Import ho musí vyřadit (cesta přes ≥ 90 % listu = rámeček), jinak by z něj vznikla „stěna“.
- Stěny 1,42 pt jsou **otevřené lomené čáry jen z úseček** (žádné oblouky), 1–41 úseček na cestu.
  Krátké samostatné úsečky (150, 250 mm) jsou uzavření ostění u otvorů = tloušťka stěny v otvoru.
- Mezi stěnami jsou celé obrysy domu: 19 380 × 9 630 mm (vnější líc přes zateplení – A3)
  a 18 800 × 9 050 mm.

## 3. Dopad na model

- **Schéma beze změny** (zůstává v3). `Underlay.kind: 'pdf'` už existuje; doplní se jen vykreslení.
- **`ImportProfile`** (nově, v `packages/import`, ne v projektu):
  `{ id, name, generator, styleRules: { key, class }[], wallThicknessesMm[], scaleHint? }`.
  Profil se ukládá do IndexedDB (knihovna profilů prohlížeče) a exportuje/importuje jako JSON.
  Do projektu se uloží jen odkaz `importProfileId` na podlaží? → **Q3**.
- Import zakládá stěny a otvory s `origin: auto`, `confidence` a `reason`; jedna dávka = jeden krok zpět.

## 4. Balíčky a práce

### packages/import (čisté TS, test-first; pdf.js jen v tenkém adaptéru)

1. **Extrakce** (`pdfjs-dist`, Node i Web Worker): stránka → `{ sheetPt, paths[], texts[] }`.
   Cesta = úsečky a Bézierovy křivky + styl `{ widthPt, stroke, fill, dash, ocg }`.
   Text = řetězec, poloha, natočení, velikost. Adaptér je jediné místo, které zná pdf.js;
   zbytek pracuje s tímto čistým modelem, takže unit testy mají malé syntetické fixtures v `/fixtures/import/`.
2. **Měřítko:** regex `1\s*:\s*(\d+)` v textu (razítko) → `mmPerPt = 25,4 / 72 × M`. Kontrola kótou
   (text kóty vs. délka kótovací čáry) jako varování. Když měřítko chybí, kalibrace dvěma body (už existuje).
3. **Styly:** stylový klíč = šířka (zaokrouhlená na 0,01 pt) + barva + čárkování + vrstva.
   Seskupení, počty a náhled. Profil přiřadí klíči třídu: `wall | opening | dimension | hatch | furniture | ignore`.
   Rámeček listu se vyřadí vždy.
4. **Stěny** (geometrie v `packages/geometry`, test-first):
   úsečky stylu „stěna“ → spojení do obrysů → párování rovnoběžných protilehlých hran
   (vzdálenost = tloušťka, přesah ≥ min. délka) → osa a tloušťka → přichycení tloušťky na hodnoty profilu
   (125, 200, 250, 440 = 300 + 140 s vrstvami) → sloučení konců do uzlů (rohy, T-styky) s tolerancí.
   Každá stěna nese `reason`, např. „obrys stylu 1,42 pt, tloušťka 125 mm“, a `confidence`.
5. **Otvory:** mezera v ose stěny mezi dvěma ostěními (krátké úsečky přes tloušťku).
   - mezera + oblouk (Bézier 0,51 pt) = dveře; závěs a strana otevírání z polohy středu oblouku
   - mezera + rovnoběžné čáry v ose = okno
   - široká mezera s kódem v.xx = vrata
     Kód (d.xx, o.xx, v.xx, r.xx) nejbližší k otvoru → `code`, `blindCode`. Kontrola počtů:
     výskyt kódu v textu − 1 = počet otvorů; nesoulad = varování v importu.
     Druh podle výpisu prvků (posuvné do pouzdra, HS portál…) → **Q4**.
6. **Výsledek importu:** návrh `{ walls, openings, warnings }` → příkaz `import.apply` (dávka, `origin: auto`).

### apps/web

- **Podklad z PDF:** výběr souboru PDF v panelu Podklad, výběr stránky, vykreslení stránky do bitmapy
  ve Web Workeru (pdf.js), měřítko automaticky z razítka s potvrzením.
- **Průvodce importem** (dialog, kroky):
  1. soubor a stránka
  2. výřez (obdélník tažením; výchozí celý list bez rámečku)
  3. měřítko (návrh z razítka, potvrzení nebo kalibrace)
  4. třídění stylů: seznam stylů s počty a náhledem; klik na čáru v náhledu vybere celý styl; přiřazení třídy
  5. náhled návrhu stěn a otvorů s varováními (počty kódů) → „Importovat“
  6. uložit profil (název; příště se nabídne sám podle shody stylů)
- Import jen do prázdného podlaží (rozhodnutí Q8); jinak nabídne nové podlaží.
- Texty přes i18n, import běží ve Web Workeru s průběhem a možností zrušit.

### Výkon

Extrakce + návrh nad `d.1_04_pudorys.pdf` do 3 s (Node test měří čas; v prohlížeči ve Workeru).

## 5. Postup (větev `feat/m1b`, malé commity)

1. pdfjs-dist + adaptér extrakce, golden test extrakce (počty cest a textů podle sondy) – lokálně
2. měřítko z razítka
3. styly a importní profil (model, uložení, shoda)
4. geometrie: párování hran → osy, tloušťky, uzly (test-first nad syntetickými fixtures)
5. otvory a kódy, kontrola počtů
6. golden test A2–A4 nad dum-01 (lokálně; v CI se přeskočí, výsledek uvedu v PR)
7. web: PDF podklad, průvodce importem, e2e nad syntetickým PDF (vygenerované v testu, žádná soukromá data)

## 6. Nové závislosti

| Knihovna   | Licence    | Použití                                               |
| ---------- | ---------- | ----------------------------------------------------- |
| pdfjs-dist | Apache-2.0 | čtení PDF (cesty, styly, texty) a vykreslení podkladu |

Clipper2 zatím nepotřebuji (M1a vystačil bez něj); přidám ho jen, kdyby párování obrysů narazilo.

## 7. Otázky

- **Q1 – Výchozí profil Allplan:** smím do repozitáře dát výchozí importní profil „Allplan – projekce A“
  odvozený z tvého výkresu? Obsahuje jen styly čar (tloušťky, barvy) a tloušťky stěn, žádná jména ani adresy.
  Bez něj se při prvním importu třídí ručně (to je ale i test A4).
- **Q2 – Import do podlaží s ručně kreslenými stěnami:** v tvém projektu už stěny ručně máš.
  Navrhuji import jen do prázdného podlaží a jinak nabídnout nové podlaží (pak ho jde zarovnat přes 2 body
  a staré smazat). Stačí to, nebo chceš import „přes“ existující stěny?
- **Q3 – Kde žije importní profil:** jen v knihovně prohlížeče (IndexedDB, export do JSON),
  nebo i kopie v souboru projektu `.edc`, aby se dal opakovat import na jiném počítači? Navrhuji obojí.
- **Q4 – Druhy dveří a oken z výpisu prvků:** máme teď druhy dveře, francouzské dveře, posuvné do pouzdra,
  HST, PSK, vrata. Druh se dá odvodit z textu výpisu prvků (např. „posuvné“, „HS portál“).
  Které kódy u tvého domu jsou co (d.01–d.04, o.01–o.05, v.01)? Doplním je do `floorplan.expected.json` jako očekávaný výsledek.
- **Q5 – Výřez:** stačí jeden obdélníkový výřez na stránku (vynechá razítko a tabulky), nebo jsou na listu
  dva půdorysy (např. 1.NP a 2.NP na jednom listu), které by se měly importovat do dvou podlaží?
- **Připomínka z M1 (Q2):** `floorplan.expected.json` má pořád `verified: false`. Ověření názvů, typů a ploch
  místností budu potřebovat před M1c, ne teď.

## 8. Rozhodnutí (schváleno s navrženými odpověďmi)

| #   | Rozhodnutí                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------- |
| Q1  | Výchozí profil „Allplan – projekce A“ smí do repozitáře (jen styly čar a tloušťky stěn).                   |
| Q2  | Import jen do prázdného podlaží; jinak nabídne nové podlaží.                                               |
| Q3  | Profil v knihovně prohlížeče i jako kopie v projektu.                                                      |
| Q4  | Druh otvoru se odvodí z výpisu prvků; očekávané druhy v `floorplan.expected.json` doplní uživatel později. |
| Q5  | Jeden půdorys na list, jeden obdélníkový výřez.                                                            |
