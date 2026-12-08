# M1c Místnosti z importu a kontrola návrhu – plán a otázky

Stav: schváleno 8. 12. 2026 s navrženými odpověďmi (sekce 8), implementováno ve větvi `feat/m1c` (sekce 9). Navazuje na `docs/plan/M1.md` (sekce 1 a 5) a `docs/plan/M1b.md` (sekce 9).
Zdroj: SPEC Modul 1 (postup importu, body 2, 6 a 8), sonda nad `d.1_04_pudorys.pdf` (sekce 2).

Rozpoznání stěn z obrázku nebo skenu sem nepatří; podle SPEC je to M6. V M1 jde obrázek jen jako podklad
s měřítkem čarou (hotovo v M1b).

## 1. Cíl a akceptace

M1c dokončí import půdorysu:

- místnosti s čísly, názvy, výškou a plochou z tabulky místností;
- seznam návrhů ke kontrole: přijmout vše, nebo po jednom;
- ověření měřítka kótou (přesunuto z M1b);
- uzavření rohu se zesíleným zdivem, kde dnes chybí stěna i okno o.03 (známá odchylka z M1b).

Na konci se ověří všechna kritéria M1 (A1–A8).

| #   | Cíl                                                                                | Jak se ověří                                                         |
| --- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| A1  | 12 místností 101–112, název, světlá výška 2,75 m, plocha ±3 % proti tabulce        | golden test proti `floorplan.expected.json` (lokálně, PDF není v CI) |
| A2  | počty otvorů podle výpisu prvků **bez známé odchylky** o.03 / r.03                 | golden test (výjimka `KNOWN_MISSING` zmizí)                          |
| A5  | oprava jednoho chybného objektu nejvýše 2 akcemi (akce = klik nebo klávesa, M1 Q4) | e2e: smazání chybné stěny, doplnění chybějícího otvoru, změna druhu  |
| A9  | kóty nesedí na měřítko → varování s návrhem správného měřítka                      | unit nad syntetickými kótami + golden (dum-01 sedí na 1 : 50)        |

## 2. Co ukázala sonda

Import z M1b + dnešní hledání místností (`detectRooms`) nad dum-01, bez jakékoli nové logiky:

- **9 z 12 místností** se najde samo a plocha sedí na tabulku do 0,7 %:
  103 49,00 m² (0,0 %), 112 41,25 (−0,1 %), 108 18,38 (−0,1 %), 101 12,60, 106 a 107 11,70,
  102 10,79 (−0,1 %), 105 7,35 (−0,7 %), 104 3,08 (−0,6 %).
- **Chybí 109, 110 a 111** v pravém dolním rohu. Obvodová stěna vpravo končí na y = 23 869 mm
  a spodní začíná na x = 24 375 mm. Roh se zesíleným zdivem (~690 mm) se nespáruje, takže obrys
  domu tam není uzavřený a místnosti kolem rohu nevzniknou. Je to stejná příčina jako chybějící o.03.
- **Čísla místností** 101–112 jsou v půdorysu každé jednou (24 výskytů na listu = půdorys + tabulka).
  Číslo uvnitř nalezené oblasti spolehlivě určí, o kterou místnost jde.
- **Tabulka místností** (vpravo nahoře, x ≈ 2 400–2 950 pt) má hlavičku a řádky podle čísla:
  - sloupce `OZN.` (číslo), `NÁZEV MÍSTNOSTI` (VELKÝMI PÍSMENY), `SV.V. (m)` (2,75), podlahová plocha `m²`
    a vedle další `m²` = plocha stěn (33,40…) – pozor, dva sloupce se stejnou jednotkou;
  - hodnoty v řádku se rozcházejí o ±12 pt na výšku, takže se řádek skládá podle sloupce čísla, ne podle jedné osy y;
  - navíc povrchy (podlaha, sokl, stěny, podhled) a obvod v m. Do M1c je nepotřebuji (Q6).

## 3. Dopad na model (schéma v5)

- **`Room` dostane `Provenance`** (`confidence`, `reason`) jako stěny a otvory, aby místnosti z importu
  šly do seznamu ke kontrole a nesly důvod („číslo 109 v půdorysu, tabulka: Koupelna s WC 7,50 m²“).
- **Stav kontroly návrhu** – viz Q2. Návrh: `Provenance.review: 'pending' | 'accepted' | null`
  (`null` = ručně kreslené). Import zakládá `pending`, přijetí přepne na `accepted` a nezamyká (M1 Q7),
  ruční úprava entitu přepne na `manual`.
- Migrace v4 → v5 s testem a fixture: existující entity dostanou `review: null`, místnosti `confidence/reason: null`.

## 4. Balíčky a práce

### packages/geometry (test-first, fixtures v `/fixtures/import/`)

1. **Uzavření rohu.** Když se dva konce stěn přibližně kolmých stěn nepotkají, ale jejich prodloužení se
   protne blízko obou konců (do Q4 mm), stěny se prodlouží do společného uzlu. Mezera, která po prodloužení
   vznikne ve stěně, se vyhodnotí jako otvor stejně jako ostatní (tím se najde o.03).
   Fixture: roh s posunutými konci (syntetický, žádná soukromá data).
2. **Místnosti z importu.** `detectRooms` nad navrženými stěnami + semínko z textu čísla místnosti.
   Oblast bez čísla se nabídne jako místnost bez čísla s nízkou jistotou.

### packages/import (test-first)

3. **Tabulka místností.** Najde hlavičku podle klíčových slov (`OZN.` / `Č.`, `NÁZEV`, `SV.V.` / `SVĚTLÁ VÝŠKA`,
   `PLOCHA` / `m²`). Sloupce určí podle x hlavičky, řádky podle sloupce čísla. Ze dvou sloupců `m²` vezme
   ten, jehož hodnota sedí na plochu nalezené místnosti, jinak první. Výsledek: `{ number, name, clearHeightMm, areaM2 }[]`.
   Slovník hlaviček je součástí importního profilu, aby šel rozšířit pro jiné CAD programy.
4. **Název a druh místnosti.** Název převedený z VELKÝCH PÍSMEN (Q3). Druh podle slovníku klíčových slov
   (KOUPELNA → bathroom, GARÁŽ → garage, SPÍŽ → storage…); bez shody `room` s nízkou jistotou.
5. **Ověření měřítka kótou.** Texty kót (čísla v mm) se spárují s nejbližší rovnoběžnou kótovací čarou
   (třída `dimension`). Medián poměru „text / naměřená délka“ ukáže skutečné měřítko; odchylka nad 1 %
   = varování „Kóty odpovídají měřítku 1 : 100, ne 1 : 50“ s tlačítkem pro použití (Q5).
6. **Návrh importu** vrátí i místnosti a varování: chybějící číslo z tabulky, odchylka plochy nad 3 %,
   místnost bez čísla.

### apps/web

7. **Import** založí místnosti ve stejné dávce jako stěny a otvory (jeden krok zpět).
8. **Panel „Ke kontrole“** (po importu se otevře sám):
   - seznam návrhů se stavem `pending` seřazený podle jistoty (nejméně jisté nahoře) a varování importu;
   - u každé položky důvod; klik vybere entitu a přiblíží na ni;
   - „Přijmout“ u položky, „Přijmout vše“, Delete smaže;
   - entity ke kontrole jsou v plánu zvýrazněné (např. přerušovaný obrys), přijaté vypadají normálně.
9. **A5 – oprava do 2 akcí** (e2e): chybná stěna = klik + Delete; chybějící otvor = nástroj Otvor + klik
   na stěnu (druh a kód z výpisu se doplní v liště); špatný druh otvoru = klik + volba druhu.

## 5. Postup (větev `feat/m1c`, malé commity)

1. schéma v5 (Room + Provenance, stav kontroly) s migrací a fixture
2. geometrie: uzavření rohu (test-first) → golden A2 bez výjimky o.03 / r.03
3. tabulka místností a názvy/druhy (test-first nad syntetickými texty)
4. místnosti z importu + golden A1 (12 místností, plochy ±3 %)
5. ověření měřítka kótou (test-first)
6. web: místnosti v importu, panel Ke kontrole, e2e A5
7. závěrečné ověření A1–A8, aktualizace `docs/plan/M1.md`

## 6. Nové závislosti

Žádné.

## 7. Otázky

- **Q1 – Ověření tabulky místností.** `floorplan.expected.json` má pořád `verified: false`. Golden test A1
  se proti němu bude měřit, takže ho potřebuji potvrdit. Hodnoty z tabulky ve výkresu:
  101 Zádveří 12,60 · 102 Tech. místnost 10,80 · 103 Obývací pokoj s KK 49,00 · 104 Spíž 3,10 ·
  105 Chodba 7,40 · 106 Pokoj 11,70 · 107 Pokoj 11,70 · 108 Ložnice 18,40 · 109 Koupelna s WC 7,50 ·
  110 Pracovna 11,90 · 111 Koupelna s WC 8,50 · 112 Garáž 41,30 m²; všude světlá výška 2,75 m.
  Druhy jsem doplnil já: hall, technical, living-kitchen, storage, hall, room, room, bedroom, bathroom,
  room, bathroom, garage. Sedí? Na druhu záleží v M3 (koupelny, garáž).
- **Q2 – Stav kontroly v projektu.** Ukládat stav „ke kontrole / přijato“ do projektu (schéma v5, přežije
  zavření a otevření souboru), nebo jen po dobu sezení? Navrhuji do projektu.
- **Q3 – Názvy místností.** Tabulka je VELKÝMI PÍSMENY. Převést na „Koupelna s WC“ (první písmeno velké,
  zkratky jako KK a WC ponechat), nebo nechat jak je ve výkresu? Navrhuji převést.
- **Q4 – Uzavření rohu.** Do jaké vzdálenosti smí import sám prodloužit stěny do rohu? Navrhuji do 1 000 mm
  a jen u přibližně kolmých stěn; větší mezery půjdou do seznamu ke kontrole jako varování.
- **Q5 – Nesoulad měřítka a kót.** Jen varování s tlačítkem „Použít 1 : n podle kót“, nebo měřítko
  z kót rovnou převzít? Navrhuji varování s tlačítkem – razítko i kóty se mohou mýlit.
- **Q6 – Další údaje z tabulky** (podlaha, sokl, stěny, podhled, obvod): ukládat už teď k místnosti,
  nebo až budou k něčemu potřeba (soupisy, exporty v M8)? Navrhuji později.
- **Q7 – Co jde do seznamu ke kontrole.** Všechny entity z importu (u dum-01 ~70 položek), nebo jen nejisté
  (jistota pod 0,8) a varování, zbytek přijatý rovnou? Navrhuji všechny jako `pending`
  s „Přijmout vše“ nahoře a nejistými na začátku seznamu – nic se nepřijme bez tvého potvrzení.
- **Před začátkem:** sloučit PR #6 (M1b), aby M1c vycházelo z `master`.

## 8. Rozhodnutí (schváleno 8. 12. 2026 s navrženými odpověďmi)

| #   | Rozhodnutí                                                                                                                                                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Tabulka místností a druhy podle Q1 platí; `floorplan.expected.json` je ověřený (`verified: true`).                                                                                                                                             |
| Q2  | Stav kontroly se ukládá do projektu (schéma v5).                                                                                                                                                                                               |
| Q3  | Názvy se převedou z VELKÝCH PÍSMEN (první písmeno velké, zkratky jako KK a WC zůstanou).                                                                                                                                                       |
| Q4  | Import sám uzavře roh do 1 000 mm u přibližně kolmých stěn; větší mezery jdou do kontroly.                                                                                                                                                     |
| Q5  | Nesoulad měřítka a kót = varování s tlačítkem „Použít 1 : n podle kót“.                                                                                                                                                                        |
| Q6  | Další údaje z tabulky (povrchy, obvod) až později.                                                                                                                                                                                             |
| Q7  | Do kontroly jde vše z importu jako `pending`, nejisté nahoře, „Přijmout vše“.                                                                                                                                                                  |
| Q4+ | Upřesnění při implementaci: když se vnější líce obou stěn ve výkresu potkají v rohu, roh se uzavře i přes delší mezeru os (dum-01: 2 470 mm, z toho okno 970 mm); úsek bez líce je otvor. Limit 1 000 mm platí pro rohy bez nakreslených líců. |
| PR  | PR #6 zatím nesloučený (slučuje se jen na výslovný pokyn): `feat/m1c` vychází z `feat/m1b`, po sloučení se přepojí na `master`.                                                                                                                |

## 9. Výsledek a ověření (8. 12. 2026)

| #   | Kritérium                                     | Ověření                                                                                                 | Stav |
| --- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---- |
| A1  | 12 místností, název, druh, výška, plocha ±3 % | golden `import.golden.test.ts` (lokálně nad dum-01): všech 12, plochy do 0,7 %                          | ✔    |
| A2  | otvory a žaluzie podle výpisu, bez odchylky   | golden: o.03 / r.03 4×, žádná varování, `KNOWN_MISSING` zrušen                                          | ✔    |
| A3  | obvod 19 380 × 9 630 mm ± 20 mm               | golden `extract.golden.test.ts`                                                                         | ✔    |
| A4  | uložený profil bez ručního třídění            | golden A4 + e2e                                                                                         | ✔    |
| A5  | oprava objektu nejvýše 2 akcemi               | e2e `pdf-import.spec.ts` (kontrola návrhu: druh otvoru, smazání stěny, doplnění otvoru) a `plan-editor` | ✔    |
| A6  | ruční kreslení s přichytáváním                | unit + e2e `plan-editor.spec.ts`                                                                        | ✔    |
| A7  | podklad z obrázku s ručním měřítkem           | e2e `plan-editor.spec.ts` (hero-floorplan.png) a `pdf-import.spec.ts` (obrázek, sken)                   | ✔    |
| A8  | více podlaží, zarovnání přes 2 body           | unit + e2e                                                                                              | ✔    |
| A9  | nesoulad kót a měřítka → návrh měřítka        | unit `dimensions.test.ts`, golden A9 (1 : 100 → návrh 1 : 50), e2e tlačítko „Použít 1 : n podle kót“    | ✔    |

Testy: 284 unit/golden, 27 e2e.

### Co přibylo

- Schéma v5: `review` (`pending` / `accepted` / `null`) u stěn, otvorů a místností, místnosti s `confidence`
  a `reason`; migrace v4 → v5 (`fixtures/edc/v4-room.project.json`); příkaz `review.accept`.
- Geometrie: uzavření rohu (Q4 + upřesnění Q4+) a T-styk se zesíleným koncem příčky (líc pokračuje
  ke stěně, dum-01 mezi 109–111); vzdálenější rohy jako varování `openCorner`.
- Import: tabulka místností (`rooms/table.ts`, slovník hlaviček v profilu `roomTableHeaders`), názvy a druhy
  (`rooms/names.ts`), místnosti z oblastí s číslem (`rooms/propose.ts`), ověření měřítka kótami
  (`pdf/dimensions.ts`).
- Web: místnosti v importní dávce, panel „Ke kontrole“, zvýraznění návrhů, tlačítko měřítka podle kót.

### Odchylky a poznámky

- Druh místnosti a název se odvozují slovníkem klíčových slov; neznámý název dá `room` s nižší jistotou.
- Oblasti bez čísla pod 1 m² (šachty, dutiny) se nenabízejí; bez tabulky místností se nevaruje.
- Varování importu jsou v panelu jen po dobu sezení; stav `pending` se ukládá do projektu.
