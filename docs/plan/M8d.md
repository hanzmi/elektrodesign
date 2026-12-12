# M8d – DXF výkresu podlaží a GLB rozvaděče

Zdroj:

- SPEC Roadmapa, akceptace M8: „PDF výkresy podlaží v měřítku, štítky rozvaděče, CSV/XML pro ETS ověřené importem do ETS, DXF“.
- SPEC Výstupy a exporty:
  - „Výkres podlaží – … DXF ve fázi 2“;
  - „3D – GLB – rozvaděč, později budova s trasami“;
  - `packages/io` má podle architektury nést exporty „PDF, XLSX, ETS, DXF“.

SPEC si tu odporuje: akceptace M8 DXF chce, tabulka výstupů ho odkládá do fáze 2. Rozhodne Q55.

## Co dnes je

- `floorDrawing` (M8b) dává geometrii listu v mm papíru: stěny, otvory, prvky, štítky, trasy, legenda a razítko. Značky jsou čistá data (`plan/symbols.ts`).
- `panelScene` (M7c) popisuje 3D scénu rozvaděče a web ji kreslí přes three.js (`Panel3D`). Export není.
- CSV pro ETS je hotové. Ověření importem do ETS musí udělat uživatel (aplikaci ETS nemáme).

## Cíl a akceptace

- **C1 – DXF výkresu podlaží:**
  - Soubor DXF otevřitelný v běžných CAD (AutoCAD, BricsCAD, LibreCAD, DraftSight).
  - Geometrie podle Q56 (výchozí: model 1:1 v mm).
  - Vrstvy podle druhu (Q58): stěny, otvory, místnosti, značky prvků, popisky, trasy.
  - Texty s diakritikou (Q57).
  - Obsah stejný jako PDF výkres. Legenda a razítko podle Q56.
- **C2 – GLB rozvaděče:**
  - 3D model skříně, lišt, přístrojů a svorek ze stejného popisu scény jako 3D pohled.
  - Soubor GLB se otevře v prohlížeči glTF (Windows 3D Viewer, Blender, gltf-viewer).
- **C3 – UI:**
  - dialog Výkres podlaží → „Export DXF“;
  - Rozvaděč → 3D → „Export GLB“.
- **C4 – testy:**
  - DXF writer test-first: hlavička, vrstvy, entity, kódování textu, uzavřené křivky;
  - e2e: stažení DXF obsahuje vrstvy a štítek obvodu, stažení GLB začíná `glTF`.

## Návrh řešení

- **io – `dxf.ts`:** vlastní zápis ASCII DXF bez knihovny (formát je textový a dokumentovaný). Podporuje `LINE`, `LWPOLYLINE`/`POLYLINE` (podle verze), `CIRCLE`, `TEXT`, `SOLID`/`HATCH` pro výplň stěn a tabulku `LAYER` s barvami.
- **electrical:** `floorDrawing` dostane volbu souřadnic. Pro DXF se položky ponesou s vrstvou a souřadnicemi v mm modelu, aby CAD měřil skutečné rozměry. Značky a texty budou zvětšené měřítkem (5 mm na papíře = 250 mm v modelu při 1:50).
- **web – GLB:** `GLTFExporter` z `three/examples/jsm` (součást balíčku three, MIT, už v LICENSES.md, žádná nová závislost). Exportuje scénu rozvaděče bez kamer a světel, texty jako geometrie se vynechají.

## Nové závislosti

Žádné.

## Otázky

- **Q55 – Rozsah:**
  - Návrh: DXF výkresu podlaží i GLB rozvaděče (obojí ve SPEC u M8).
  - Alternativa: jen DXF.
  - Alternativa: nic z toho, protože DXF je podle tabulky výstupů až fáze 2.
- **Q56 – Souřadnice DXF:**
  - Návrh: model 1:1 v mm (CAD měří skutečné rozměry). Značky a texty zvětšené podle zvoleného měřítka. Legenda a razítko v modelu vedle půdorysu.
  - Alternativa: list v mm papíru jako PDF (rozměry jen v měřítku).
- **Q57 – Verze DXF:**
  - Návrh: AutoCAD R12 (AC1009) s českými znaky jako `\U+XXXX`. Otevře ho skoro každý CAD.
  - Alternativa: R2018 (AC1032) s UTF-8. Je modernější, ale writer je výrazně složitější (handles, objekty).
- **Q58 – Názvy vrstev:**
  - Návrh: česky s prefixem `E-` (`E-STENY`, `E-OTVORY`, `E-MISTNOSTI`, `E-PRVKY`, `E-POPISKY`, `E-TRASY`, `E-RAZITKO`), bez diakritiky kvůli kompatibilitě.
  - Alternativa: anglicky (`A-WALL`, `E-DEVICE`… podle zvyklostí AIA).

## Rozhodnutí (odpovědi 2026-12-12)

- **Q55:** M8d obsahuje DXF výkresu podlaží i GLB rozvaděče.
- **Q56:** DXF je v souřadnicích modelu 1:1 v mm. Značky a texty jsou zvětšené podle měřítka, legenda a razítko leží vedle půdorysu.
- **Q57:** Formát R12 (AC1009), české znaky se zapisují jako `\U+XXXX`.
- **Q58:** Vrstvy mají české názvy bez diakritiky s prefixem `E-`: `E-STENY`, `E-OTVORY`, `E-MISTNOSTI`, `E-PRVKY`, `E-POPISKY`, `E-TRASY`, `E-RAZITKO`.

## Upřesnění při realizaci

- **DXF:**
  - Zápis je vlastní (`@ed/io` `writeDxf`), entity jsou `LINE`, `POLYLINE` s `VERTEX`/`SEQEND`, `SOLID`, `CIRCLE` a `TEXT`.
  - Výplně (stěny v řezu, plné značky) jsou `SOLID`: čtyřúhelník jako jeden, ostatní mnohoúhelníky vějířem z těžiště. `HATCH` R12 nezná.
  - Čárkované čáry (trasy, N, PE, skryté) mají typ čáry `DASHED` se vzorem 2/1 mm papíru přepočteným měřítkem.
  - Vrstva se určuje už ve `floorDrawing` (`DrawingItem.layer`). Rámeček, nadpis, grafické měřítko, legenda a razítko jsou na `E-RAZITKO`.
  - Geometrie je ověřená vykreslením entit. Otevření v CAD (AutoCAD, LibreCAD) zbývá ověřit ručně.
- **GLB:**
  - `GLTFExporter` z balíčku three (MIT, už v LICENSES.md), žádná nová závislost.
  - Model je v metrech a vycentrovaný. Obsahuje skříň bez dvířek, lišty, přístroje, svorky, propojky a vodiče jako čáry, vždy s názvy uzlů. Popisky přístrojů se nepřenášejí.
  - Vodiče se exportují podle přepínače „Vodiče“ ve 3D pohledu.
  - Barvy vodičů a svorek jsou společné s 3D pohledem (`panel-colors.ts`).
