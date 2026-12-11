# M8a – Jednopólové schéma rozvaděče jako výkres (PDF/SVG)

Zdroj: SPEC Modul 5 („jednopólové schéma generované z modelu, značky podle IEC 60617, export
PDF/SVG“) a Výstupy a exporty („Jednopólové schéma – PDF, SVG – pro každý rozvaděč“; každý tiskový
výstup nese datum, verzi projektu, verzi profilu a právní poznámku). Vzor podoby: výkresy RP a RG
z `fixtures/dum-01` (export z programu ELMER). Bereme z nich **uspořádání**, ne texty, firmu ani
razítko projektanta.

## Co dnes je

- `singleLineDiagram()` (electrical, M5b) – strom: přívod → hlavní vypínač → sběrnice → větve
  (SPD, chránič s podsběrnicí, samostatné jističe/RCBO) → vývody s fází, kabelem a místnostmi.
- `PanelSchema` (web) to kreslí jako SVG v pohledu Rozvaděč → Schéma. Export není.

## Cíl – podoba jako výkres RP/RG

1. **Hlavní sběrnice** nahoře přes celou šířku, pod ní souběžně **N** (modrá čárkovaná)
   a **PE** (zelená čárkovaná) s popisem sítě: `3+N+PE~50Hz, 230/400V, TN-S` z projektu.
2. **Přívod vlevo**: kabel a zdroj (`Hlavní přívod z RP` = napájecí vývod nadřazeného rozvaděče),
   hlavní vypínač s parametry, značka počtu pólů (`///`).
3. **Přepěťová ochrana** jako sloupec napojený na PE.
4. **Sloupec na každý vývod**, svisle pod sebou:
   značka přístroje (IEC 60617: jistič, chránič, RCBO, vypínač, SPD) → označení (`FA20`) →
   jistič (`B16A/1`, `B10/1+N`) → vypínací schopnost (`6 kA`) → u RCBO citlivost (`30mA (A)`);
   dole otočený o 90° kabel (`CYKY-J 3x2,5`) a `číslo – popis vývodu`; poznámka přístroje
   (např. „jištění dle požadavku výrobce“) svisle vedle sloupce.
5. **Chránič se skupinou**: chránič nad vlastní vodorovnou podsběrnicí, pod ní jeho jističe;
   vlastní N chrániče (`N FI01`) jako krátká modrá čára.
6. **Rezervní vývod** (jistič bez obvodu) se kreslí s popisem „rezerva“.
7. **Blok skříně** pod schématem z `PanelEnclosure`: výrobce a typ, moduly (`min. 48 + 8 TE`),
   rozměry, krytí, montáž, max. proud, poznámky k rezervě – jen vyplněné hodnoty, nic se nedomýšlí.
8. **Razítko** vpravo dole (vlastní, jednoduché): projekt, rozvaděč, datum, verze projektu,
   profil pravidel, „Návrh – ověřit projektantem a revizním technikem“.

Texty norem a ochranných opatření z výkresu (odstavce o ČSN) **nepřebíráme** – jsou to texty
projektanta; kontrola norem patří do nálezů.

## Návrh řešení

- **electrical:** nová čistá funkce `panelDrawing(p, panelId, rows)` → geometrie výkresu
  v mm (sloupce, čáry, značky, texty s úhlem, blok skříně, razítko). Stávající
  `singleLineDiagram` nahradí – jedna geometrie pro obrazovku i export (pohledy si neodporují).
  Test-first: RG (sestavený v testu podle výkresu) → 14 sloupců ve správném pořadí (přívod, SPD, FA1,
  FA2, FARB, FA3, FI01 + 6 jističů, FA10, FA10), texty sloupců, N skupiny FI01.
- **Pořadí sloupců:** přívod → SPD → samostatné trojpólové jističe/RCBO → ostatní větve
  (samostatné jističe, RCBO, skupiny chráničů) podle nejnižšího čísla označení; uvnitř skupiny
  podle označení (číselně). Ruční pořadí zatím ne. Číslo vývodu model nemá (výkres „20 – …“),
  sloupec proto nese označení přístroje a popis vývodu.
- **Mimo v1 výkresu:** KNX aktory, stykače, relé a svorky se do schématu nekreslí (jen silové
  jištění); „verze projektu“ v razítku je verze formátu dat, jinou verzi model nemá.
- **io / web – export:** SVG je přímý převod geometrie (bez knihovny). PDF viz otázka 1.
- **web:** Rozvaděč → Schéma kreslí novou geometrii (klik na sloupec vybere přístroj jako dnes);
  tlačítka „Export SVG“ a „Export PDF“; Domů → Export „Schémata rozvaděčů“ (všechny najednou).
- **e2e:** rozvaděč se 2 jističi a chráničem → schéma má sloupce, export SVG se stáhne a obsahuje
  označení přístrojů a právní poznámku.

## Otázky

1. **PDF:** v projektu dnes není knihovna pro zápis PDF. Návrh: `pdf-lib` (MIT) + `@pdf-lib/fontkit`
   (MIT) a písmo Noto Sans (SIL OFL) kvůli češtině; zápis do LICENSES.md. Alternativa bez
   knihovny: jen SVG a PDF přes tisk prohlížeče.
2. **Formát listu:** RP má 47 přístrojů (originál 520 × 450 mm). Návrh: A3 na šířku, a když se
   sloupce nevejdou, další list (pokračování sběrnice se šipkou „list 2“). Alternativa: jeden
   list s šířkou podle počtu sloupců (jako ELMER).
3. **Razítko:** v modelu není autor, objednatel, místo stavby ani číslo zakázky. Stačí razítko
   podle SPEC (projekt, rozvaděč, datum, verze, profil, právní poznámka), nebo přidat do projektu
   volitelná pole pro razítko (schéma v17)?

## Rozhodnutí (odpovědi 2026-12-11)

1. PDF přes `pdf-lib` + `@pdf-lib/fontkit` (MIT) a písmo Noto Sans (SIL OFL), zápis do LICENSES.md.
2. A3 na šířku; když se sloupce nevejdou, pokračuje se na dalším listu.
3. Razítko podle SPEC: projekt, rozvaděč, datum, verze projektu, profil pravidel, právní poznámka.
