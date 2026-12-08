# Zjištění z průzkumu výkresů (8. 12. 2026)

Průzkum proběhl nad soubory v `fixtures/`. Skripty jsou v `prototypes/` – jde o rychlé
sondy v Pythonu, ne o produkční kód. Produkční implementace je v TS (pdf.js, OpenCV.js,
Tesseract.js) podle `docs/SPEC.md`.

## 1. Půdorys z Allplanu (`fixtures/dum-01/d.1_04_pudorys.pdf`)

- Čistě vektorové PDF: 4 848 kreslicích objektů, 636 textů, žádný obrázek.
- List 2976 × 1684 pt = 1 050 × 594 mm (10× A4), měřítko 1 : 50 v razítku
  → mm na bod = 25,4 / 72 × 50.
- 10 vrstev (OCG), ale stěny nejsou na vlastní vrstvě; většina objektů je bez vrstvy.
- Styly per tloušťka čáry (pt): 0,37 šrafy a tenké čáry; 0,51 otvory, dveřní oblouky,
  obvodové zdivo; 1,42 obrysy většiny nosných a vnitřních stěn (uzavřené polygony).
  → třídění podle stylu + potvrzení uživatelem (importní profil), ne pevné pravidlo.
- Text: místnosti 101–112, tabulka místností (výška 2,75 m, plochy), legenda materiálů
  s tloušťkami (125, 200, 250, 300 + 140 mm), kódy prvků d.01–d.04, o.01–o.05, v.01,
  r.01–r.04 (žaluziové kotlíky).
- Kontrola počtů: výskyt kódu v textu = počet v půdorysu + 1 (řádek ve výpisu prvků).
- Skript: `pdf_inspect.py`, `pdf_layers.py`, `pdf_render_by_style.py`.

## 2. Výkresy z ELMERu (RP, RG, elektroinstalace 1.NP)

- Vektorové, bez vrstev, text jako Courier; svislé popisky mají dir = (0, −1).
- Elektroinstalace 1.NP: 650 × 520 mm, 1 : 50, barvy: šedá = stavební podklad,
  červená = silové prvky a trasy, modrá = osvětlení, hnědá = přívody.
- 150 popisků obvodů ve tvaru `RP/FA20.1` (130 RP, 20 RG).
- Schéma RG: každý vývod je svislý sloupec textů (FAx, B16A/1, 6 kA, CYKY-J 3x2,5,
  "6 - ZÁSUVKY 230V 16A GARÁŽ"). `sld_parse.py` jen nad textem PDF našel všechny
  přístroje, kabely a popisy; jmenovité hodnoty zčásti (rozdělené do více textů).
  Lepší je sloupce určovat podle svislých čar schématu, ne jen podle x textu.
- Nalezené nesrovnalosti (testy je musí hlásit):
  - RG: označení FA10 použité dvakrát (vývod 10 i 11),
  - výkres 1.NP odkazuje na RG/FA11, který v RG neexistuje.

## 3. OCR (Tesseract.js 7, ces + eng, data z npm `@tesseract.js-data/*`)

RG vykreslený do PNG (300 i 600 dpi), režim řídkého textu (PSM 11), normálně i otočený
o 90°, sloučení průchodů, opravy záměn podle očekávaného vzoru (O→0, I/T/l→1):

| Údaj | Nalezeno |
| --- | --- |
| označení FA/FI/QA | 11 z 15 |
| jmenovité hodnoty | 13 z 14 |
| kabely | 20 z 24 |
| slova s diakritikou | 111 z 117 |

Běžné OCR celé stránky bez těchto kroků: jen 4 z 15 označení.
Závěr: OCR jen pro předvyplnění ke kontrole; PDF vždy z textové vrstvy.
Skript: `ocr_tesseractjs.js`, `ocr_eval.py`.

Rastrové plány: hero-floorplan – názvy místností, rozměry a plochy většinou OK;
two-bedroom – po zvětšení 3× všechny názvy a kóta 41' 0"; ruční skica – nepoužitelné.

## 4. Stěny z rastru (OpenCV, bez naučených modelů)

Otsu → otevření jádrem k (odhad z distance transform: medián + 97. percentil půlšířky
tahu) → odstranění malých komponent → HoughLinesP. Výsledek: `docs/walls_demo.png`.

- hero-floorplan: všechny stěny,
- stock a two-bedroom: obvodové stěny ano, tenčí příčky ne → nástroj „vzorová stěna"
  (uživatel klikne, z tloušťky se nastaví k), případně druhý průchod s menším k,
- ruční skica (fotka): selhání kvůli stínování → jen podklad k obkreslení;
  zkusit adaptivní práh, ale nepočítat s tím.

Skript: `raster_walls_cv.py`.
