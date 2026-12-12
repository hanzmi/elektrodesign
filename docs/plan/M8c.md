# M8c – Čelní pohled a štítky rozvaděče, tabulka obvodů (PDF, XLSX)

Zdroj: SPEC Výstupy a exporty:

- „Čelní pohled a štítky – PDF – rozmístění přístrojů, popisky k vytištění“;
- „Tabulka obvodů – XLSX, PDF – obvod, jistič, chránič, fáze, kabel, místnosti, příkon“.

Modul 5 popisuje čelní pohled jako „DIN lišty, přístroje v měřítku, popisky“. Každý tiskový výstup
nese datum, verzi projektu, verzi profilu pravidel a právní poznámku.

Mimo M8c:

- DXF → fáze 2;
- GLB → později.

## Co dnes je

- **Čelní pohled** se kreslí jen v UI (`PanelView` → `Front`, React/SVG) nad rozložením
  z `packages/electrical/src/panel/layout.ts`. Export nemá.
- **Tabulka obvodů:** `circuitTable()` (electrical) a pohled Rozvaděč → Tabulka obvodů. Export nemá.
- **Sdílené prostředky z M8a/M8b:**
  - `@ed/io` zapisuje vektorové listy do SVG/PDF a sešity do XLSX (`writeXlsx`);
  - razítko a právní poznámka jsou z M8a/M8b.

## Cíl a akceptace

- **C1 – čelní pohled:**
  - list v měřítku (viz Q51) s rámečkem skříně a DIN lištami po řadách;
  - přístroje v šířce podle modulů (1 TE = 17,5 mm);
  - u každého přístroje označení a jištění (`FA01`, `B16`), pod lištou popis vývodu;
  - rezerva volných TE je vyznačená.
- **C2 – štítky:**
  - list k vytištění v měřítku 1:1 s pásky štítků pro každou řadu;
  - šířka buňky přesně podle modulů přístroje, aby se pásek dal nalepit nad lištu;
  - v buňce označení a popis vývodu (viz Q52);
  - značky pro střih a ořez na A4.
- **C3 – tabulka obvodů:**
  - XLSX se stejnými sloupci jako pohled (obvod, jistič, chránič, fáze, kabel, délka, místnosti, prvky, příkon, Ib);
  - PDF jako tabulka na listu s razítkem (viz Q53).
- **C4 – export v UI:**
  - v pohledu Rozvaděč → Čelní pohled tlačítka „Export čelního pohledu (PDF/SVG)“ a „Štítky (PDF)“;
  - v Tabulce obvodů „Export XLSX“ a „Export PDF“;
  - souhrnný export na Domů viz Q54.
- **C5:** Geometrie čelního pohledu, štítků a tabulky jsou čisté funkce v `packages/electrical` (test-first). UI je jen kreslí a ukládá.

## Návrh řešení

- **electrical** (vše vrací stejné listy jako `panelDrawing`):
  - `panelFrontDrawing(p, panelId, tr, meta)`;
  - `panelLabelSheets(p, panelId, tr, meta)`;
  - `circuitTableSheets(rows, panel, tr, meta)`;
  - rozložení bere z uloženého `slot` a nerozmístěné přístroje vypíše v poznámce (nic se nedomýšlí);
  - testy nad RG z testu M8a: počty buněk, šířky (TE × 17,5 mm × měřítko), texty, prázdný rozvaděč, rozvaděč bez skříně.
- **web:**
  - tlačítka v podzáložkách;
  - XLSX přes `writeXlsx` (jako soupis materiálu);
  - náhled čelního pohledu zůstává dnešní (interaktivní), export kreslí doménovou geometrii.
- **e2e:** rozvaděč s chráničem a dvěma jističi → stáhne se čelní pohled (SVG obsahuje `FA01`), štítky (PDF), tabulka (XLSX začíná `PK`, PDF `%PDF-`).

## Nové závislosti

Žádné.

## Otázky

- **Q51 – Měřítko čelního pohledu:**
  - Návrh: list A3 na šířku, měřítko 1:2. Když se skříň nevejde, 1:5. Rozměry skříně v mm, pokud jsou zadané, jinak orientační z M7c.
  - Alternativa: měřítko vždy tak, aby skříň vyplnila list (nestandardní měřítko).
- **Q52 – Obsah štítku:**
  - Návrh: 2 řádky – označení (`FA01`) a zkrácený popis vývodu, nebo místnosti, když popis chybí. Výška pásku 12 mm (moje volba, ne údaj z normy či od výrobce). Úzká buňka (1 TE) má text menší, případně jen označení.
  - Alternativa: navíc 3. řádek s jištěním (`B16 / 30 mA`).
- **Q53 – Formát tabulky obvodů v PDF:**
  - Návrh: A4 na šířku, pokračování na dalších listech s opakovaným záhlavím.
  - Alternativa: A3 na šířku.
- **Q54 – Souhrnný export na Domů:**
  - Návrh: tlačítko „Dokumentace rozvaděčů“ vytvoří jedno PDF. Pro každý rozvaděč obsahuje schéma, čelní pohled, tabulku obvodů a štítky.
  - Alternativa: nic dalšího; stávající „Schémata rozvaděčů“ nechat a nové exporty jen v pohledu Rozvaděč.

## Rozhodnutí (odpovědi 2026-12-12)

- **Q51:** List A3 na šířku v měřítku 1:2. Když se skříň nevejde, použije se 1:5.
- **Q52:** Štítek má dva řádky: označení a zkrácený popis vývodu (když popis chybí, místnosti). Pásek je vysoký 12 mm.
- **Q53:** Tabulka obvodů v PDF je na A4 na šířku. Na dalších listech pokračuje s opakovaným záhlavím.
- **Q54:** Na Domů přibude „Dokumentace rozvaděčů“: jedno PDF, které pro každý rozvaděč obsahuje schéma, čelní pohled, tabulku obvodů a štítky.

## Upřesnění při realizaci

- **Čelní pohled:**
  - V přístroji je svisle jeho označení a jištění (`FA01`, `B16`, chránič `40/0,03`).
  - Popis vývodu se do čelního pohledu nevejde (v 1:5 má 1 TE na papíře 3,5 mm). Je na štítcích a v tabulce obvodů.
  - Volné moduly jsou čárkovaně, nerozmístěné přístroje jsou vypsané pod nadpisem.
  - Rozměry bez `dimensionsMm` jsou orientační, podle konstant z M7c.
- **Štítky:**
  - Řady bez přístrojů a volné moduly za posledním přístrojem se netisknou. Volné moduly mezi přístroji zůstávají jako prázdné buňky.
  - Řada delší než 180 mm se rozdělí na rovnoměrné části na hranicích buněk.
- **Tabulka obvodů:** XLSX i PDF mají stejné buňky (`circuitTableCells`). Délka je v metrech, v XLSX jako číslo.
