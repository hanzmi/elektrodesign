# Elektro Design Center – specifikace požadavků pro Claude Code

Aktuální produktové priority a kritéria pilotu shrnuje [produktový plán](PRODUCT.md).

Stav k 8. 12. 2026

## Cíl a rozsah

Cílem je webová aplikace (pracovní název **ElektroDesign**) pro návrh domovní elektroinstalace 230/400 V a KNX nad půdorysem. Postup práce přebírá z UniFi Design Center: nahrát půdorys, rozmístit prvky, propojit je a získat rozvaděč, kabely a soupis materiálu.

**Co přebíráme z UniFi Design Center** ([blog Ubiquiti](https://blog.ui.com/article/introducing-the-next-generation-of-unifi-design-center), [přehled funkcí](https://digital-runners.pages.dev/en/blog/unifi-design-center-2026)):

- import půdorysu z obrázku nebo PDF s automatickým generováním stěn a ruční opravou
- kalibraci měřítka natažením známé vzdálenosti
- více podlaží v jednom projektu
- rozmísťování prvků z katalogu přetažením
- propojení prvků kabely k nejbližšímu cíli (u UniFi switch nebo patch panel, u nás rozvaděč)
- vazbu mezi půdorysem a rozvaděčem (u UniFi rack) a soupis potřebného materiálu

**Co přidáváme** (UniFi nic z toho neumí): logiku silnoproudých obvodů, KNX sběrnici a ovládací vazby, kabelové trasy s instalačními zónami, více rozvaděčů a jejich editor (schéma i 3D) a kontroly podle českých norem.

**Mimo rozsah v1:** výpočet zkratových poměrů a selektivity v plném rozsahu (dílčí kontrola je v části Ochrany a podmínky odpojení), výpočet hromosvodu (kreslení a kontrola spojitosti viz docs/uzemneni.md), detailní návrh FVE, konfigurace KNX zařízení (jen export skupinových adres pro ETS), účty a souběžná práce více uživatelů.

**Další verze:** v2 slaboproud (data, TV, EZS, kamery), v3 rozvody rekuperace, v4 rozvody pitné a dešťové vody a TUV; Loxone jako druhý automatizační systém vedle KNX. Jádro proto od začátku modeluje obecné sítě (prvky, přípojná místa, vedení, trasy, rozdělovače) a elektro je jejich první profese.

**Právní rámec.** Aplikace je pomůcka pro návrh, ne náhrada projektu. Projektovou dokumentaci pro povolení stavby zpracovává projektant. Práce na instalaci smí dělat osoba odborně způsobilá podle [nařízení vlády 194/2022 Sb.](https://www.tzb-info.cz/pravni-predpisy/narizeni-c-194-2022-sb-o-pozadavcich-na-odbornou-zpusobilost-k-vykonu-cinnosti-na-elektrickych-zarizenich-a-na-odbornou-zpusobilost-v-elektrotechnice) a před uvedením do provozu se dělá výchozí revize (ČSN 33 2000-6 ed. 2). Každý export proto nese poznámku „Návrh – ověřit projektantem a revizním technikem“.

## Rozhodnutí

V1 je webová aplikace bez AI, s volbou klasické instalace, KNX nebo hybridu, postavená tak, aby se později dala nabízet jako předplatné a rozšířit o další profese.

| Téma | Rozhodnutí | Dopad na specifikaci |
| --- | --- | --- |
| Platforma | webová aplikace v prohlížeči | žádný desktop; import a výpočty běží v prohlížeči (Web Worker) |
| Uživatelé | vlastní použití, stavbu jde sdílet s více lidmi (rozhodnuto 2026-12-31), později možná předplatné | sdílení se zapíná u jednotlivé stavby, pozvánkou a bez účtů s e-mailem; model a úložiště připravené na účty, synchronizaci a platby; jen licence použitelné komerčně |
| Instalační režim | volba klasika / KNX / hybrid | pro projekt i pro jednotlivý obvod |
| Koncové prvky | Schneider Nová Unica, Legrand | výchozí katalog |
| Přístroje rozvaděče | OEZ, ABB, Hager, Eaton, Schneider, Legrand | výchozí katalog; skříně Hager podle projektu domu |
| KNX | Jung, MDT | výchozí katalog |
| AI | nepoužívat | import vektorových PDF pravidly a výběrem podle stylu, rastr klasickým zpracováním obrazu a ručním obkreslením |
| Dokumentace rozvaděče | PDF nebo obrázek | parser textu a geometrie PDF, u obrázku převod na text a kontrola uživatelem |
| Další verze | v2 slaboproud, v3 rozvody rekuperace, v4 pitná a dešťová voda a TUV | jádro obecné pro sítě a rozvody; elektro je první profese |
| Normy | otevřené pro další země | profily pravidel podle země a verze, katalogy podle trhu |
| Testovací data | výkresy vlastního domu (4 PDF) | sekce Testovací data |

Doplněná rozhodnutí (všechny otevřené otázky jsou uzavřené):

- **Loxone:** ve v1 ne, později ano (Miniserver, Tree, Link) jako další automatizační systém vedle KNX. Model ovládacích vazeb proto nesmí být svázaný jen s KNX.
- **OCR:** Tesseract.js běžící lokálně v prohlížeči, jen jako návrh ke kontrole a jen pro obrázky. Test na výkresech ukázal, že na čistých plánech funguje dobře, na drobném textu schémat a na ručních skicách ne (viz Testovací data). PDF s textovou vrstvou se nikdy neOCRuje.
- **Další testovací výkresy:** 4 přiložené rastrové plány + veřejné sady a vzorové soubory z internetu (viz Testovací data).

## Uživatelé a scénáře

Primární uživatel je technicky zdatný stavebník, který si navrhuje instalaci vlastního domu a předává ji elektrikáři a KNX integrátorovi. Sekundárně elektrikář (montáž podle výkresu) a KNX integrátor (převzetí skupinových adres).

| ID | Kdo | Chce | Aby |
| --- | --- | --- | --- |
| US-01 | stavebník | nahrát PDF půdorysu od architekta a dostat editovatelné stěny, okna a dveře | nemusel obkreslovat celý dům |
| US-02 | stavebník | vybírat zásuvky, vypínače, světla, žaluzie, okenní kontakty a KNX prvky z katalogu | měl prvky se správnou výškou a značkou |
| US-03 | stavebník | aby se prvky podle místnosti a zóny samy přiřadily do obvodů a rozvaděče | nemusel vše propojovat ručně, ale mohl to přepsat |
| US-04 | stavebník | nakreslit kabelové trasy a nechat spočítat cestu a délku každého kabelu | věděl, kolik metrů kterého kabelu koupit |
| US-05 | stavebník | vidět a upravit rozvaděč jako jednopólové schéma, čelní pohled i 3D | měl jistotu, že se vše vejde a dává smysl |
| US-06 | stavebník | nahrát existující dokumentaci rozvaděče (PDF, obrázek) | rozvaděč se předvyplnil a jen ho zkontroloval |
| US-07 | stavebník | dostat soupis materiálu | mohl objednat přístroje, krabice a kabely |
| US-08 | elektrikář | vytisknout výkres s prvky, výškami, trasami a tabulkou obvodů | mohl podle něj montovat |
| US-09 | KNX integrátor | exportovat skupinové adresy do ETS | nezakládal je ručně |
| US-10 | všichni | vidět upozornění na porušená pravidla | chyby našel v návrhu, ne na stavbě |

## Architektura a technologie

Aplikace je local-first webová aplikace v TypeScriptu: modelování, výpočty i import PDF a obrázků běží v prohlížeči. Veškerá logika (sítě, obvody, pravidla, routing, rozvaděč) žije v čistých TS balíčcích bez UI, aby šla testovat a později případně spustit i na serveru.

```
Prohlížeč (local-first)
  UI: Editor půdorysu (2D, Konva) | Editor rozvaděče (schéma, čelní, 3D) | Katalog a nálezy
        │ příkazy                      ▲ výsledky
        │                      Výpočty na pozadí (Web Workers): trasy, kabely, nálezy, návrh tras
  Doménové jádro (čisté TS): core · geometry · electrical · rules · catalog · io  ◄──►  Import (Web Worker: pdf.js, OpenCV.js, parsery)
        │ ukládání                                                                     ▲ soubory uživatele (PDF, PNG, JPG)
  IndexedDB + soubor projektu .edc  - - - ►  Backend (později: účty, sync, platby)
```

Editory mění model jen přes příkazy jádra. Import vrací návrhy geometrie a textu, které jádro ověří pravidly a teprve pak uloží; mimo prohlížeč jde jen stavba, u které uživatel zapnul sdílení, a to zašifrovaná.

| Vrstva | Volba | Poznámka |
| --- | --- | --- |
| UI | React + TypeScript + Vite | monorepo přes pnpm workspaces |
| 2D editor | Konva (react-konva) | vrstvy, hit-testing, přichytávání; při výkonových problémech přechod na PixiJS |
| 3D | three.js přes @react-three/fiber + drei | 3D rozvaděč, později 3D náhled tras |
| Stav a undo/redo | Zustand + Immer patche | každá akce = příkaz s patchem, neomezené zpět/vpřed |
| Geometrie | vlastní modul + Clipper2 (WASM) | průniky, polygony místností, osy stěn, odsazení zón |
| Náročné výpočty | Web Workers | trasy, kabelová tabulka a nálezy velkého projektu, automatický návrh tras; viz Výpočty na pozadí |
| Routing | vlastní graf + Dijkstra/A\* | váhy podle typu trasy a zón |
| Import PDF | pdf.js ve Web Workeru | cesty se stylem (tloušťka, barva, čárkování, výplň, vrstva) a text s polohou a natočením |
| Import obrázků | OpenCV.js (WASM) ve Web Workeru | klasické zpracování obrazu, žádný naučený model |
| Text z obrázků (volitelně) | Tesseract.js lokálně | schváleno: jen obrázky, jen jako návrh ke kontrole, za přepínačem v nastavení |
| Úložiště | IndexedDB (Dexie) + soubor projektu | .edc = ZIP s JSON a podklady, verze schématu + migrace |
| Účty a synchronizace | sdílení stavby s právy na výkres, záznamy a peníze; účty až s předplatným | zašifrováno v prohlížeči, server zná jen velikost, časy a práva; docs/plan/sdileni-vice-lidi.md |
| Testy | Vitest, Playwright | golden testy nad výkresy domu |

### Výpočty na pozadí a postupné načítání

- Worker jen volá doménové balíčky a vrací výsledek. Model mění dál jen příkazy v hlavním vlákně a návrh tras se zapíše až po potvrzení uživatelem.
- Malý projekt se počítá přímo, velký ve workeru. Hranici určuje `isLargeProject` podle počtu kabelů, hran a stěn.
- Workeru se posílají jen změněné části projektu. Nezměněné si drží, aby platily mezipaměti výpočtů.
- Každý výpočet má pořadí. Výsledek pro starší stav projektu se zahodí. Do dokončení přepočtu ukazuje půdorys předchozí kabely a panel nálezů oznamuje, že se počítá.
- Pohledy s exporty a soupisy počítají vždy s aktuálním stavem, nikdy s předchozím výsledkem.
- Automatický návrh tras jde během výpočtu zrušit. Po změně projektu se rozpracovaný výpočet zahodí a spustí znovu.
- Když worker selže, výpočet proběhne v hlavním vlákně.
- Vedlejší pohledy a dialogy (například osvětlení, pohled na stěnu nebo soupis místnosti) se načtou až při otevření. Příkazy se registrují při startu, aby je MCP nabízelo i bez otevření panelu.

Navržená struktura repozitáře:

```
apps/web             React aplikace (editory, panely, dialogy)
packages/core        obecný model sítí, příkazy, undo/redo (bez UI)
packages/geometry    2D geometrie, přichytávání, graf tras, routing
packages/electrical  profese elektro: obvody, KNX, rozvaděče, výpočty
packages/rules       profily pravidel podle země (cz, sk, de…) + validátory
packages/catalog     katalogy podle trhu a výrobce (JSON, import CSV/XLSX)
packages/import      PDF a obrázky: extrakce, výběr podle stylu, parsery výkresů
packages/io          projekt .edc, exporty (PDF, XLSX, ETS, DXF)
fixtures/            výkresy domu a očekávané výstupy
docs/SPEC.md         tato specifikace
```

## Doménový model

Model má dvě vrstvy: logickou (co patří do kterého obvodu a co co ovládá) a fyzickou (kterým kabelem a kudy). Každá automaticky vytvořená vazba nese původ a zámek, aby přepočet nikdy nepřepsal ruční úpravu.

| Entita | Klíčové atributy | Vazby |
| --- | --- | --- |
| Project | název, verze schématu, profil pravidel (např. CZ-2026-12), typ sítě (TN-C-S), napětí, hlavní jistič před elektroměrem | podlaží, zóny, rozvaděče |
| Floor (podlaží) | název, výška podlahy, světlá výška, podklad (soubor, stránka, ořez, měřítko mm/px, rotace, posun) | stěny, místnosti, prvky, trasy |
| Wall | osa (start, konec), tloušťka, výška, typ (obvodová, nosná, příčka, SDK), materiál, jistota detekce | otvory, místnosti |
| Opening | dveře / okno / průchod, poloha na stěně, šířka, výška, parapet, směr otevírání | stěna; okenní kontakt a žaluzie se vážou na okno |
| Room | polygon, číslo a název, typ (koupelna, kuchyň, venkovní…), plocha, vnější vlivy | podlaží, zóna |
| Zone | název, přiřazený rozvaděč, pravidla seskupení obvodů | místnosti, rozvaděč |
| Device | katalogová položka, x, y, výška montáže, rotace, umístění (stěna/strop/podlaha), sestava v rámečku | místnost, obvod, KNX linie, ovládací vazby, kabely |
| Assembly | vícenásobný rámeček (2×, 3×…), orientace, typ krabice | prvky |
| Circuit (obvod) | označení (Z3, S1…), druh (zásuvkový, světelný, pevný přívod, žaluzie, 400 V…), fáze L1/L2/L3/3f, topologie (průběžná / hvězda), jistič, RCD, výchozí kabel | rozvaděč, prvky, přístroje |
| BusLine (KNX linie) | fyzická adresa oblast.linie, zdroj (mA), typ TP1-64/TP1-256 | prvky, rozvaděč |
| ControlLink | ovladač → ovládaný (tlačítko → světlo), funkce (spínání, stmívání, žaluzie, scéna), skupinová adresa | prvky, kanál aktoru |
| RouteNode, RouteEdge | uzel s polohou x, y, z; hrana: typ uložení (drážka, trubka, lišta, žľab, podlaha, strop), kapacita | podlaží, stoupačky mezi podlažími |
| Cable | typ z katalogu, koncovky od–do, cesta (seznam hran), délka + rezerva | obvod nebo KNX linie, trasy |
| Panel (rozvaděč) | označení (RH, RP1…), skříň (řady × moduly), umístění v půdorysu, napájení z nadřazeného rozvaděče | přístroje, obvody |
| PanelDevice | katalog přístroje, řada, pozice, šířka v modulech, póly, popisek | obvody, svorky |
| Issue | pravidlo, závažnost, odkaz na entity, text, odkaz na normu | libovolné entity |

Závazné principy modelu:

- Jednotky: délky v mm, výkon ve W, proud v A. Souřadnice jsou lokální pro podlaží.
- Identifikátory ULID, stabilní přes uložení a import.
- Každá vazba a odvozená entita má `origin: auto | manual` a `locked: boolean`. Automatika mění jen `auto` a nezamčené položky.
- Veškeré změny jdou přes příkazy v `packages/core`, nikdy přímo z UI.
- Soubor projektu má číslo verze schématu a migrace mezi verzemi.

Obecné jádro pro další profese: aby šly ve v2–v4 doplnit slaboproud, rekuperace a voda, `packages/core` zná jen obecné pojmy sítě. Profese je doplňují vlastními entitami, katalogy, pravidly a editory vlastností.

| Obecný pojem (core) | Elektro (v1) | Slaboproud (v2) | Rekuperace (v3) | Voda a TUV (v4) |
| --- | --- | --- | --- | --- |
| Prvek s přípojnými místy | zásuvka, svítidlo, tlačítko | datová zásuvka, kamera | vyústka, ventil | výtok, WC, dřez |
| Vedení | kabel | UTP, koax | vzduchovod | potrubí |
| Trasa | drážka, trubka, žľab | trubka, žľab | v podlaze nebo podhledu | v podlaze nebo stěně |
| Rozdělovač | rozvaděč | datový rozvaděč | rozdělovací box, jednotka | rozdělovač, ohřívač |
| Logická skupina | obvod, KNX linie | síť, okruh EZS | větev | větev |

Profese se do jádra registrují jako moduly (typy prvků, typy vedení, validátory, editory). Jádro nesmí importovat nic z `packages/electrical` ani jiné profese; hlídá to lint pravidlo.

## Modul 1 – Import a rozpoznání půdorysu

Import funguje bez AI: z vektorového PDF se čte geometrie, styl čar a text, objekty se třídí podle stylu a pravidel a uživatel výsledek potvrdí. Ruční obkreslení nad podkladem funguje vždy.

Co ukázal rozbor výkresu domu (`d.1_04_pudorys.pdf`, export z Allplan 2026):

- PDF je čistě vektorové: 4 848 kreslících objektů, 636 textů, žádný obrázek. List 1 050 × 594 mm (10× A4), měřítko 1 : 50 v razítku.
- Má 10 vrstev, ale stěny na vlastní vrstvě nejsou. Vrstvy samy nestačí.
- Většina stěn je nakreslená jako uzavřené obrysy nejsilnějším perem (0,5 mm); obvodové zdivo se zateplením, otvory a dveřní oblouky mají jiné styly. Jedno pevné pravidlo proto nestačí, ale styl je v rámci výkresu konzistentní.
- Text nese čísla místností 101–112, tabulku místností (název, světlá výška, plocha), legendu materiálů s tloušťkami a kódy prvků u otvorů: dveře d.01–d.04, okna o.01–o.05, vrata v.01 a žaluziové kotlíky r.01–r.04 s výpisem rozměrů.

Postup importu:

1. **Nahrání.** PDF (vektorové i skenované), PNG, JPG a DXF ([import-dxf.md](plan/import-dxf.md), elektrické značky [prvky-z-dxf.md](plan/prvky-z-dxf.md)), DWG mimo rozsah. Výběr stránky a výřezu, protože vedle půdorysu bývají tabulky a razítko.
2. **Měřítko automaticky.** Z rozměru listu v PDF a měřítka z razítka („1 : 50“) vyjde přepočet na mm. Ověření kótou: aplikace změří kótovací čáru a porovná ji s textem kóty. U rastru uživatel natáhne úsečku přes známý rozměr.
3. **Třídění podle stylu.** Čáry a plochy se seskupí podle stylu (tloušťka, barva, čárkování, výplň, vrstva). Uživatel klikne na jednu stěnu, aplikace označí vše stejného stylu a uživatel přiřadí třídu: stěna, otvor, kóta, šrafa, nábytek, ignorovat. Přiřazení se uloží jako importní profil (např. „Allplan – projekce A“) a příště se použije samo.
4. **Stěny.** Z obrysů se odvodí osy a tloušťky (párování rovnoběžných hran), spojí se rohy a T-styky. Tloušťky se přichytí na hodnoty z legendy materiálů (zde 125, 200, 250 a 300 + 140 mm).
5. **Otvory.** Mezera ve stěně s obloukem = dveře, mezera s rovnoběžnými čarami = okno. Kód u otvoru se spáruje s výpisem prvků a doplní rozměry, typ (posuvné, HS portál, vrata) a žaluzii.
6. **Místnosti.** Uzavřené oblasti mezi stěnami; číslo z textu uvnitř, název, výška a plocha z tabulky. Vypočtená plocha se porovná s tabulkou a odchylka se ukáže.
7. **Žaluzie.** Kód r.xx u okna založí návrh žaluzie nebo rolety s motorem, který Modul 2 a 3 rovnou zapojí.
8. **Kontrola.** Každý návrh nese důvod („obrys stylu Stěna, tloušťka 125 mm“). Nejisté objekty jsou v seznamu ke kontrole; přijmout vše, nebo po jednom.

Rastrový podklad (sken, fotka, obrázek z jiné aplikace) bez naučených modelů: OpenCV.js – binarizace, morfologické otevření jádrem o velikosti tloušťky stěny, odfiltrování malých objektů, Houghova transformace a přichycení na pravé úhly dá návrh stěn ke kontrole. Tloušťku jádra aplikace odhadne z rozložení tlouštěk čar, ale uživatel ji může zadat kliknutím na vzorovou stěnu (stejný princip jako výběr podle stylu u PDF). Měřítko z celkové kóty přečtené OCR (např. 41' 0") a délky kótovací čáry, jinak natažením úsečky. Ručně kreslené skici jdou jen jako podklad pro obkreslení.

Editační nástroje:

- stěna jako lomená čára, rozdělení, spojení, posun uzlu, změna tloušťky a typu
- otvor tažením po stěně, šířka, výška, parapet, směr otevírání
- místnosti automaticky z uzavřených stěn, ručně jako polygon
- přichytávání: konec, střed, kolmice, pravý úhel, 45°, mřížka; kóty
- podklad: průhlednost, zamčení, skrytí
- více podlaží: každé s vlastním podkladem, zarovnání podlaží přes dva referenční body

Akceptační kritéria nad výkresem domu:

- 12 místností 101–112 se správným názvem a světlou výškou 2,75 m; vypočtená plocha v toleranci ±3 % proti tabulce (např. 103 obývací pokoj s KK 49,00 m², 112 garáž 41,30 m²).
- Počty otvorů odpovídají výpisu prvků: okna o.01 1, o.02 4, o.03 4, o.04 1, o.05 1; dveře d.01 1, d.02 8, d.03 2, d.04 1; vrata v.01 1; žaluzie r.01 1, r.02 4, r.03 4, r.04 1.
- Vnější rozměr domu 19 380 × 9 630 mm s odchylkou do 20 mm.
- Uložený importní profil zpracuje stejný výkres znovu bez ručního třídění.
- Oprava jednoho chybného objektu zabere nejvýše 2 akce.

## Modul 2 – Katalog prvků a rozmísťování

Katalog je datový soubor (JSON, import z CSV/XLSX), ne kód, a dělí se podle trhu a výrobce. Výchozí katalog pro ČR obsahuje koncové prvky Schneider Nová Unica a Legrand, přístroje do rozvaděče OEZ, ABB, Hager, Eaton, Schneider a Legrand, skříně včetně Hager FW736FT a VU48NE z projektu domu a KNX prvky Jung a MDT. Uživatel si může přidávat vlastní položky.

| Kategorie | Příklady | Připojení | Výchozí kabel (editovatelný) |
| --- | --- | --- | --- |
| Zásuvka 230 V | jednoduchá, dvojitá, s USB, venkovní IP44, spínaná | zásuvkový obvod, průběžně | CYKY-J 3×2,5 |
| Zásuvka 400 V | 16 A a 32 A, 5pólová | vlastní třífázový obvod | CYKY-J 5×2,5 / 5×6 |
| Pevný přívod | sporák/deska 400 V, trouba, myčka, bojler, TČ, wallbox | vlastní obvod | podle příkonu |
| Vypínač (klasika) | řazení 1, 5, 6, 7, tlačítko, stmívač | v obvodu světla | CYKY-J 3×1,5 / 4×1,5 |
| KNX tlačítko / panel | 1–8 kláves, displej, termostat | KNX sběrnice | EIB-YStY 2×2×0,8 Eca (4 kV) |
| Svítidlo | stropní, nástěnné, LED pásek + zdroj, DALI | světelný obvod nebo KNX aktor | CYKY-J 3×1,5 (DALI 5×1,5) |
| Žaluzie / roleta | motor 230 V (nahoru, dolů) | žaluziový vypínač nebo KNX aktor | CYKY-J 4×1,5 |
| Okenní kontakt | magnetický kontakt na okně | binární vstup KNX nebo EZS | EIB-YStY 2×2×0,8 Eca (4 kV) |
| Senzor KNX | PIR, přítomnost, teplota, CO2, vlhkost, meteostanice | KNX sběrnice | EIB-YStY 2×2×0,8 Eca (4 kV) |
| Ostatní | zvonek, kouřový hlásič, krabice, odbočná krabice | podle typu | podle typu |

Atributy katalogové položky:

- identifikace: kód, kategorie, výrobce, řada, název, objednací kód, cena
- 2D značka podle IEC 60617 (SVG), rozměry, barva vrstvy
- montáž: stěna / strop / podlaha / DIN lišta, výchozí výška, počet míst v rámečku, typ krabice
- elektrika: příkon (W), fáze, požadovaný druh obvodu, vlastní obvod ano/ne, požadavek na RCD
- porty: seznam přípojných míst (typ portu, počet žil, povolené typy kabelů)
- KNX: odběr ze sběrnice (mA), počet kanálů, typ (TP1-64 / TP1-256), funkce kanálů
- volitelně 3D model (GLB) a odkaz na datasheet

Výchozí montážní hodnoty jsou nastavení projektu, ne pevná pravidla. Pro dům se převezmou z poznámek projektu elektroinstalace: zásuvky 0,3 m, pokud není uvedeno jinak; spínače 1,0–1,2 m; krabice KU 68-190, v SDK KUL 68-45/LD; zásuvky propojené smyčkováním; kabely svítidel propojené svorkami v krabicích spínačů.

Rozmísťování:

- přetažení z katalogu; prvek se přichytí ke stěně, natočí se kolmo k ní a dostane výchozí výšku
- skládání do vícenásobných rámečků (2×, 3×, svisle i vodorovně) jako jedna sestava
- vazba na okno: okenní kontakt a žaluzie se přichytí k vybranému oknu a pohybují se s ním
- kopírování sestav mezi místnostmi, hromadná úprava vlastností, číslování
- vrstvy a filtry podle kategorie, obvodu, rozvaděče, podlaží
- popisky: označení obvodu a výška u každého prvku (zapínatelné)

Import existujícího výkresu elektroinstalace (milník M7): výkres 1.NP z projektu domu (ELMER) je vektorový a barevně rozlišený – šedý stavební podklad, červené silové prvky a trasy, modré osvětlení. Symbol z legendy se vezme jako vzor a stejné skupiny čar v půdorysu se najdou porovnáním tvaru, bez AI. Popisky u symbolů (RP/FA20.1) dávají obvod a pořadí na vývodu; výkres domu jich má 150 (130 pro RP, 20 pro RG). Podklad ve výkresu se dá použít i místo architektonického půdorysu.

## Modul 3 – Logické zapojení, obvody a KNX

Aplikace zná pro každý druh prvku pravidla zapojení a podle nich navrhne obvody, ovládací vazby a KNX linie. Instalační režim se nastavuje pro projekt a dá se přepsat pro jednotlivý obvod: klasika, KNX nebo hybrid (zásuvky klasicky, světla a žaluzie přes KNX).

| Prvek | Klasická instalace | KNX instalace |
| --- | --- | --- |
| Zásuvka 230 V | zásuvkový obvod, průběžně krabice → krabice | stejně; spínaná zásuvka hvězdicově ze spínacího aktoru |
| Světlo | rozvaděč → krabice → vypínač → svítidlo, vodiče podle řazení | aktor v rozvaděči → svítidlo hvězdicově, tlačítko na sběrnici |
| Žaluzie | žaluziový vypínač → motor | žaluziový aktor → motor hvězdicově, tlačítko na sběrnici |
| Okenní kontakt | EZS nebo nic | binární vstup v rozvaděči (hvězda) nebo v krabici poblíž |
| Senzory | – | na sběrnici |
| 400 V spotřebič | vlastní třífázový obvod | stejně, případně s KNX měřením nebo stýkačem |
| Pevný přívod 230 V | vlastní obvod | stejně |

Automatické přiřazení do obvodů:

1. Každá místnost patří do zóny, každá zóna má rozvaděč.
2. Prvky se seskupí podle druhu obvodu a místnosti nebo zóny.
3. Uplatní se pravidla z profilu: maximální počet vývodů na obvod, vlastní obvody pro vyjmenované spotřebiče, samostatné obvody koupelny a venkovních prostor.
4. Obvody se rozloží na fáze L1–L3 podle odhadovaného zatížení.
5. KNX prvky se přiřadí na kanály aktorů a do KNX linie.
6. Výsledek se zobrazí jako návrh s rozdíly proti současnému stavu. Po přijetí se ruční změny zamykají.
7. Opakované spuštění zachová vše s `origin: manual` nebo `locked`, zbytek přepočítá a ukáže, co se změní.

KNX sběrnice:

- Linie má fyzickou adresu oblast.linie, zdroj s proudem v mA a seznam zařízení. Topologie linie, strom nebo hvězda; kruh je zakázaný.
- Kontroly délek pro TP1: nejvýše 1 000 m kabelu na liniový segment, 350 m od zdroje k zařízení a 700 m mezi dvěma zařízeními ([Beckhoff](https://download.beckhoff.com/download/Document/Application_Notes/DK9222-1210-0037.pdf), [Steinel](https://manualslib.es/manual/882290/Steinel-P640-Knx.html?page=21)).
- Počet zařízení: segment se zařízeními TP1-64 unese 64, se zařízeními TP1-256 až 256 bez opakovačů. Při kombinaci platí 4 × M + N < 257, kde M je počet TP1-64 a N počet TP1-256 ([KNX Association](https://knx.org/news/new-knx-tp1-256-topology-more-devices-and-fewer-line-repeaters)).
- Energetická bilance: součet odběrů zařízení nesmí přesáhnout proud zdroje; zdroj 640 mA v praxi znamená zhruba 64 zařízení.
- Skupinové adresy se generují z ovládacích vazeb ve tříúrovňové struktuře (šablona nastavitelná, např. funkce / podlaží / místnost a kanál).

## Modul 4 – Kabelové trasy a automatické propojení

Uživatel kreslí kabelové trasy jako graf a aplikace po něm vede každý kabel z prvku do rozvaděče jeho zóny. Každý kabel jde ručně přesměrovat a zamknout.

Trasy:

- hrana trasy má typ uložení (drážka ve zdi, trubka v podlaze nebo stropě, lišta, žľab, SDK), výšku a kapacitu (průměr trubky nebo počet kabelů)
- kreslení po stěně ve zvolené výšce, po stropě a podlaze volně; svislé úseky automaticky
- stoupačky mezi podlažími jako svislé uzly se dvěma konci
- instalační zóny podle [ČSN 33 2130 ed. 4](https://www.tzb-info.cz/normy/csn-33-2130-ed-4-2024-12) se zobrazují jako pásy na stěnách; rozměry zón jsou parametry profilu pravidel, ne konstanty v kódu

Automatické vedení kabelu:

1. Prvek se napojí na trasu nejkratším svislým úsekem v instalační zóně.
2. Cílem je rozvaděč zóny; u průběžných obvodů předchozí prvek v řetězci.
3. Pořadí prvků v průběžném obvodu určí heuristika nejbližšího souseda s vylepšením 2-opt, začíná se u rozvaděče.
4. Cesta se hledá algoritmem Dijkstra nebo A\* s váhami: délka, typ uložení, penalizace za průchod stěnou, preference instalačních zón, obsazenost hrany.
5. Délka kabelu = cesta + svislé úseky + rezervy (v krabici, v rozvaděči); rezervy jsou parametry projektu.
6. Pro každou hranu se sečte počet a průřez kabelů a porovná s kapacitou.

Ruční úpravy:

- přetažení kabelu na jinou hranu, vložení průchozího bodu, zamknutí
- ruční kabel mimo trasy (čára) je povolený, ale vyvolá upozornění
- změna zóny nebo rozvaděče místnosti přepočítá jen nezamčené kabely

Zobrazení: barvy podle typu kabelu nebo obvodu, zvýraznění jednoho obvodu celého od rozvaděče po poslední prvek, číslo obsazenosti na hraně, ve fázi 2 3D náhled tras.

Akceptační kritéria:

- posun prvku přepočítá jeho kabel do 200 ms
- přepočet celého podlaží se 300 prvky do 2 s
- zamčený kabel zůstane po jakémkoli přepočtu bajtově stejný (test)
- součet délek v kabelové tabulce sedí se soupisem materiálu

## Modul 5 – Rozvaděče

Každý rozvaděč je samostatný model přístrojů na DIN lištách, který se generuje z obvodů a dá se ručně upravit. Projekt může mít hlavní rozvaděč (RH) a libovolný počet podružných (RP1, RP2…) napájených z nadřazeného.

Skříň a přístroje:

- skříň: počet řad, modulů na řadu (1 modul = 17,5 mm), zapuštěná / na omítku, požadovaná rezerva modulů v %
- silové přístroje: hlavní vypínač, přepěťová ochrana, proudové chrániče (typ AC/A/F/B, citlivost), jističe (B/C, 1P, 1P+N, 3P), chrániče s jističem (RCBO), stýkače, relé, elektroměr
- KNX: zdroj, spínací, stmívací a žaluziové aktory, binární vstupy, IP rozhraní nebo router
- svorkovnice N a PE, hřebenové propojky, řadové svorky pro přívody k prvkům

Automatické rozložení:

1. Obvody se seskupí pod proudové chrániče podle pravidel profilu (např. koupelna, venkovní obvody, maximální počet obvodů pod jedním chráničem).
2. Pořadí v rozvaděči: přívod → přepěťová ochrana → hlavní vypínač → skupiny chránič + jističe → 400 V vývody → KNX řada → svorky.
3. Řady se plní zleva doprava; skupina se nerozděluje mezi řady, pokud to není nutné.
4. Zbylé moduly se ukážou jako rezerva; při nedostatku místa aplikace navrhne větší skříň.

Pohledy (všechny nad stejným modelem, úprava v jednom se projeví ve všech):

- **jednopólové schéma** generované z modelu, značky podle IEC 60617, export PDF/SVG
- **čelní pohled 2D**: DIN lišty, přístroje v měřítku, popisky, přetahování přístrojů myší
- **3D**: parametrické modely skříně a přístrojů v three.js, volitelně GLB od výrobce; orbit, řez, otevřená dvířka
- **tabulka obvodů**: obvod, jistič, chránič, fáze, kabel, délka, místnosti, příkon

Kontroly (pravidla z profilu, výsledek jako Issue):

- koordinace jističe a kabelu podle způsobu uložení (Ib ≤ In ≤ Iz)
- úbytek napětí podle vzorců přílohy A ČSN 33 2130 ed. 4 ([oprava 1](https://ftphost.binargon.cz/technickenormy/opravy/521266.pdf) tuto přílohu nahradila)
- proudový chránič na zásuvkových obvodech a na světelných obvodech v domácnostech (ČSN 33 2000-4-41 ed. 3, [Schneider Electric](https://www.se.com/cz/cs/about-us/newsroom/news/press-releases/proudov%C3%A9-chr%C3%A1ni%C4%8De-634975ff7bb43f4a620b1a47))
- všechny obvody koupelny přes proudový chránič (ČSN 33 2000-7-701 ed. 3)
- vyvážení fází, počet modulů a rezerva, odběr KNX linie

Import technické dokumentace rozvaděče (PDF nebo obrázek, bez AI):

Výkresy rozvaděčů RP a RG z projektu domu (export z programu ELMER) jsou vektorové a každý vývod v nich tvoří svislý sloupec textů: označení přístroje (FA20), jistič (B16A/1, B10/1+N), vypínací schopnost (6 kA), chránič (40/4/0,03, 30mA (A)), kabel (CYKY-J 3x2,5) a číslo s popisem vývodu („20 - ZÁSUVKY 230V 16A 1.NP“). Skupiny pod chráničem kreslí vodorovná přípojnice. Prototyp parseru, jen pravidla nad textem PDF, z RG vytáhl označení všech přístrojů, kabely a popisy všech vývodů; jmenovité hodnoty zatím zčásti, protože jsou rozdělené do více textů.

1. Vstup: PDF z CADu, nebo obrázek (sken, fotka).
2. Z PDF se čte text s polohou a natočením a čáry. Z obrázku text přes volitelné lokální OCR, jinak ruční přepis do připravené tabulky nad obrázkem.
3. Sloupce vývodů se najdou podle svislých čar schématu; texty se přiřadí ke sloupci podle polohy.
4. Hodnoty se rozpoznají regulárními výrazy z profilu značení (pro ČR FA/FI/QA, charakteristika a proud jističe, póly, chránič In/póly/IΔn a typ, kabel a průřez). Profil jde rozšířit o další značení a jazyky.
5. Skupiny pod chrániči podle vodorovných přípojnic; přívod, hlavní vypínač a přepěťová ochrana podle polohy a značek.
6. Údaje o skříni z poznámek: výrobce a typ, počet TE, rozměry, krytí, rezervy (v RP např. prostorová rezerva pro Loxone min. 150 TE).
7. Náhled s důvodem u každého údaje; uživatel potvrdí nebo opraví.
8. Spárování s výkresem elektroinstalace podle popisků typu RP/FA20.1 (rozvaděč / přístroj . pořadí na vývodu).

Kontroly konzistence po importu, s příklady z vlastních výkresů:

- duplicitní označení: v RG je FA10 použito pro vývod 10 i 11
- popisek bez přístroje: výkres 1.NP obsahuje RG/FA11.1, ale RG žádný FA11 nemá
- vývod bez kabelu nebo jističe, nevyužité rezervy, nevyvážené fáze (projekt rozdělení do fází výslovně ukládá zhotoviteli)

Aplikace rozvaděč necertifikuje. Rozvodnice pro laiky spadají pod EN IEC 61439-3:2024, za ověření odpovídá výrobce rozvaděče.

## Normy a profil pravidel

Pravidla z norem jsou data, ne kód. Balíček `rules` obsahuje profily podle země a verze (CZ-2026-12, později např. SK nebo DE); každé pravidlo má identifikátor, odkaz na normu a článek, parametry a závažnost. Profil jde aktualizovat i přidat novou zemi bez zásahu do aplikace; se zemí se mění i jazyk výstupů, katalog trhu, výchozí typ sítě a značení přístrojů. Konkrétní číselné hodnoty doplní uživatel z textu norem; aplikace je nesmí vymýšlet. Tabulka popisuje profil CZ.

| Oblast | Norma (stav 12/2026) | Co aplikace dělá |
| --- | --- | --- |
| Vnitřní rozvody, obvody, instalační zóny, úbytek napětí | [ČSN 33 2130 ed. 4](https://agenturacas.gov.cz/wp-content/uploads/TZ_CSN_33_2130.pdf), účinná od 1. 1. 2025, nahradila ed. 3; oprava 1 z 4/2025 | zóny na stěnách, pravidla obvodů, výpočet úbytku napětí |
| Ochrana před úrazem, doplňková ochrana | [ČSN 33 2000-4-41 ed. 3](https://www.tzb-info.cz/normy/csn-33-2000-4-41-ed-3-2018-01) | kontrola proudových chráničů |
| Koupelny a sprchy | [ČSN 33 2000-7-701 ed. 3](https://www.tzb-info.cz/normy/csn-33-2000-7-701-ed-3-2025-06), účinná od 1. 7. 2025; ed. 2 souběžně do 6. 12. 2027 | zóny kolem vany a sprchy, IP prvků, chránič na všech obvodech |
| Dimenzování kabelů a způsoby uložení | ČSN 33 2000-5-52 ed. 2 | dovolené proudy podle uložení a koeficienty |
| Vnější vlivy | ČSN 33 2000-5-51 ed. 3 + Z1 + Z2 | vnější vlivy jako atribut místnosti; protokol mimo aplikaci |
| Přepětí | ČSN 33 2000-4-443 ed. 3 | upozornění na chybějící přepěťovou ochranu |
| Rozvodnice pro laiky | [EN IEC 61439-3:2024](https://normy.normoff.gov.sk/norma/140124/?lang=en) | jen evidence, aplikace necertifikuje |
| Revize | [ČSN 33 2000-6 ed. 2](https://www.tzb-info.cz/normy/trida-33) | podklady (tabulka obvodů), poznámka ve výstupech |
| KNX TP1 | specifikace KNX, [TP1-256](https://knx.org/news/new-knx-tp1-256-topology-more-devices-and-fewer-line-repeaters) | kontroly linie, délek a odběru |
| Odborná způsobilost | NV 194/2022 Sb. | právní poznámka ve výstupech |

Příklad pravidla v profilu (hodnoty `null` doplní uživatel z normy):

```json
{
  "profile": "CZ-2026-12",
  "country": "CZ",
  "id": "RCD.SOCKETS",
  "title": { "cs": "Zásuvkový obvod chráněný proudovým chráničem", "en": "Socket circuit protected by RCD" },
  "source": { "standard": "ČSN 33 2000-4-41 ed. 3", "clause": null },
  "appliesTo": { "entity": "Circuit", "kind": "socket" },
  "params": { "maxResidualCurrent_mA": 30, "maxSocketRating_A": null },
  "severity": "error",
  "enabled": true
}
```

Výstupy kontrol říkají „porušuje pravidlo X profilu CZ-2026-12“, nikdy „vyhovuje normě“.

## Výstupy a exporty

Všechny výstupy se generují z jednoho modelu, takže výkres, kabelová tabulka, soupis materiálu i rozvaděč si nikdy neodporují.

| Výstup | Formát | Obsah |
| --- | --- | --- |
| Výkres podlaží | PDF (A4/A3, měřítko), SVG; DXF ve fázi 2 | stěny, prvky se značkami, výšky, označení obvodů, trasy, legenda, razítko |
| Soupis materiálu | XLSX, CSV | prvky, rámečky, krabice, přístroje rozvaděče, kabely v metrech podle typu vrčetně rezerv |
| Kabelová tabulka | XLSX, PDF | ID kabelu, typ, od–do, obvod, délka, trasa |
| Tabulka obvodů | XLSX, PDF | obvod, jistič, chránič, fáze, kabel, místnosti, příkon |
| Jednopólové schéma | PDF, SVG | pro každý rozvaděč |
| Čelní pohled a štítky | PDF | rozmístění přístrojů, popisky k vytištění |
| KNX skupinové adresy | CSV nebo XML pro import do ETS ([KNX support](https://support.knx.org/hc/en-us/articles/115001825324)) | název, adresa, datový typ, popis |
| Projekt | .edc (ZIP: JSON + podklady) | úplná data, verze schématu |
| 3D | GLB | rozvaděč, později budova s trasami |

Každý tiskový výstup nese datum, verzi projektu, verzi profilu pravidel a právní poznámku z úvodu.

## Nefunkční požadavky

- **Výkon:** plynulé posouvání a zoom (60 fps) při 1 000 prvcích a 5 000 hranách tras na podlaží. Stav k 28. 12. 2026: cíl je splněný jen zčásti. Při velikosti z cíle drží 60 fps plynulé přiblížení (95 % snímků), posouvání ne (95 % snímků do 67 ms). Dokreslení po gestu blokuje hlavní vlákno až 238 ms. Postup a výsledky měření jsou v `README.md`.
- **Offline a data:** funguje bez připojení, automatické ukládání, obnovení po pádu prohlížeče, ruční snímky verzí projektu.
- **Zpět/vpřed:** neomezené, přes všechny moduly včetně automatických návrhů (návrh = jeden krok).
- **Determinismus:** stejná data dávají stejný automatický návrh; žádná náhoda bez pevného seedu.
- **Soukromí:** projekt i importované výkresy zůstávají v prohlížeči. Na server jde jen stavba, kterou uživatel začal sdílet, a to zašifrovaná klíčem, který server nemá.
- **Jazyk a jednotky:** UI česky, připravené na další jazyky; metrické jednotky; české formáty čísel.
- **Ovládání:** klávesové zkratky ve stylu CAD, myš i touchpad; tablet jen pro prohlížení ve v1. Jednopísmenné zkratky (V, W, O, R, P, T, S), dokončení přes Enter a mazání působí jen při fokusu půdorysu. Fokus získáte klávesou Tab nebo kliknutím na plátno.
- **Kvalita kódu:** TypeScript strict, ESLint, Prettier; pokrytí testů balíčků `core`, `geometry`, `electrical` a `rules` alespoň 80 %.
- **Licence:** každá knihovna, dataset a model má v `docs/LICENSES.md` uvedenou licenci a způsob použití.

## Testovací data

Akceptační testy importu a kontrol stojí na čtyřech výkresech vlastního domu. Patří do `fixtures/dum-01/` spolu s ručně připravenými očekávanými výstupy v JSON.

| Soubor | Zdroj | Co testuje | Očekávaný výsledek (výběr) |
| --- | --- | --- | --- |
| `d.1_04_pudorys.pdf` | Allplan 2026, vektor, 1 050 × 594 mm, 1 : 50, 10 vrstev | import půdorysu, měřítko, třídění podle stylu, místnosti, otvory | 12 místností, otvory a žaluzie podle výpisu prvků, obrys domu 19 380 × 9 630 mm |
| `d.2_ZSE_02_Elektroinstalace_1.NP.pdf` | ELMER, vektor, 650 × 520 mm, 1 : 50, bez vrstev | import prvků podle legendy, popisky obvodů | 150 popisků obvodů; všechny se spárují s přístrojem kromě RG/FA11 |
| `d.2_ZSE_05_Rozvaděč_RP.pdf` | ELMER, vektor, 520 × 450 mm | import rozvaděče, skupiny chráničů, skříň | Hager FW736FT (min. 252 TE, 1 220 × 766 × 110 mm), QA1 3 × 63 A, vývody 1–45, FI1 typ B pro TČ, FI02–FI04 typ A, vývody do RG a rozvaděče FVE, rezerva Loxone min. 150 TE |
| `d.2_ZSE_06_Rozvaděč_RG.pdf` | ELMER, vektor, list A3 | menší rozvaděč, kontrola duplicit | Hager VU48NE (48 + 8 TE), QA1 3 × 40 A, 2 vývody wallbox, FI01 se 6 vývody (FA4–FA9), nález duplicitního FA10 |

Výkresy obsahují jména a adresu investorů a údaje projektanta. Repozitář proto musí být soukromý a před jakýmkoli sdílením (ukázky, předplatné) se razítka anonymizují. Zatím jde o jeden dům a dva CAD programy; výkresy z dalších programů a sken přibudou podle Rozhodnutí.

### Rastrové plány (přiložené obrázky)

Prototyp klasického zpracování obrazu (OpenCV) a OCR (Tesseract.js, čeština + angličtina) běžel nad čtyřmi přiloženými obrázky. Zjištění zároveň slouží jako očekávání pro testy.

| Obrázek | Typ | Text (OCR) | Stěny (OpenCV) | Účel testu |
| --- | --- | --- | --- | --- |
| ruční skica (fotka, 1 899 × 2 576 px) | kresba perem, rozměry ve stopách | nepoužitelný | selhalo kvůli stínování fotky | podklad pro ruční obkreslení; import nesmí spadnout |
| hero-floorplan.png (1 181 × 924 px) | export z plánovací aplikace, stopy a palce | názvy místností, většina rozměrů a ploch (např. 154.0 SQ FT) | všechny stěny | převod ft/in na mm, kontrola ploch |
| stock půdorys bez textu (583 × 527 px) | ilustrace s nábytkem a stromy | žádný text | jen obvodové stěny, příčky ne | tloušťka podle vzorové stěny, ruční měřítko |
| two-bedroom (800 × 600 px) | nízké rozlišení, celkové kóty | po zvětšení 3× všechny názvy místností a kóta 41' 0"; svislá kóta s chybou | obvodové stěny, příčky zčásti | automatické měřítko z kóty |

OCR na schématu rozvaděče: RG vykreslený do obrázku (300 a 600 dpi), režim řídkého textu, běžně i otočeně o 90° a s opravou typických záměn podle očekávaného vzoru (O→0, I/T→1). Bez těchto kroků našlo běžné OCR jen 4 z 15 označení přístrojů.

| Údaj | Nalezeno |
| --- | --- |
| označení přístrojů (FA, FI, QA) | 11 z 15 |
| jmenovité hodnoty (B16A/1, 40/4/0,03) | 13 z 14 |
| kabely (CYKY-J, 3x2,5) | 20 z 24 |
| slova s diakritikou | 111 z 117 |

Závěr: OCR stačí na předvyplnění ke kontrole, ne na automatický import. Fotka papírového schématu bude dát horší výsledky než tento čistý obrázek. PDF se čte z textové vrstvy, kde je úspěšnost 100 %.

### Veřejné zdroje

| Zdroj | Obsah | Licence a omezení | Použití |
| --- | --- | --- | --- |
| [FloorPlanCAD](https://floorplancad.github.io) | přes 15 000 půdorysů z reálných CAD projektů jako SVG s anotacemi 30 kategorií | CC BY-NC 4.0 ([Voxel51](https://docs.voxel51.com/dataset_zoo/datasets_hf/floorplancad.html)), texty odstraněné | vektorový import (SVG cesty se chovají jako PDF), jen interně |
| [CVC-FP](https://dag.cvc.uab.es/dataset/cvc-fp-database-for-structural-floor-plan-analysis/) | 122 naskenovaných půdorysů ve 4 stylích s anotací stěn, dveří, oken a místností | volně pro výzkum | skeny a rastr |
| [CubiCasa5K](https://github.com/CubiCasa/CubiCasa5k) | 5 000 rastrových půdorysů, převážně finských, s anotací v SVG | licenci ověřit | rastr různých stylů |
| [AutoCAD Sample Files](https://autodesk.com/autocad-samples) | vzorové DWG včetně architektonického výkresu | podmínky neuvedené | import DXF ve fázi 2 (převod z DWG) |
| [Archicad Sample Projects](https://graphisoft.com/us/try-archicad/trial-sample-projects) | projekty, např. rodinný dům Hillside House | chráněné autorským právem, licenční podmínky Graphisoft | vektorové PDF z ArchiCADu (export ve zkušební verzi) |

Do repozitáře patří jen soubory, jejichž licence to dovoluje. Ostatní stáhne skript `fixtures/fetch` do lokální složky mimo git; testy nad nimi běží jen lokálně a nikdy se nedostanou do produktu.

## Roadmapa a akceptační kritéria

Vývoj v1 běží v devíti milnících. Po M5 je aplikace použitelná pro návrh celého domu nad importovaným vektorovým nebo ručně obkresleným půdorysem; import z rastru, 3D, import rozvaděčů a exporty přicházejí potom.

```
M0 Základ → M1 Půdorys → M2 Katalog a prvky → M3 Obvody a KNX → M4 Trasy a kabely → M5 Rozvaděče 2D
   ◆ MVP: návrh celého domu
→ M6 Import z rastru → M7 3D a import rozvaděče → M8 Exporty
Po v1: v2 slaboproud, v3 rozvody rekuperace, v4 pitná a dešťová voda a TUV; Loxone později.
```

Po v1 následují další profese ve stejném jádru: v2 slaboproud, v3 rozvody rekuperace, v4 pitná a dešťová voda a TUV. Každá přináší vlastní katalog, pravidla, typy vedení a rozdělovače.

Akceptační kritéria:

- **M0 Základ:** CI a `pnpm test` zelené; prázdný projekt jde vytvořit, uložit jako .edc a znovu otevřít; migrace verze schématu má test.
- **M1 Půdorys:** podklad z PDF nebo obrázku s měřítkem; ruční kreslení stěn, otvorů a místností s přichytáváním; vektorová PDF z fixtures splní cíle z Modulu 1; více podlaží.
- **M2 Katalog a prvky:** katalog z JSON a importu CSV; rozmístění s přichycením ke stěně, rámečky, vazba na okno; export soupisu prvků do XLSX.
- **M3 Obvody a KNX:** automatické přiřazení obvodů a fází; ruční přepis přežije opakovaný přepočet (test); KNX linie s kontrolou počtu zařízení a odběru; generované skupinové adresy.
- **M4 Trasy a kabely:** kreslení tras a stoupaček, zobrazení zón; automatické vedení všech kabelů; kabelová tabulka; výkonové cíle z Modulu 4.
- **M5 Rozvaděče 2D:** více rozvaděčů v hierarchii; automatické rozložení; jednopólové schéma a čelní pohled; kontroly z profilu jako seznam nálezů s proklikem na entitu.
- **M6 Import z rastru:** návrh stěn ze skenu nebo fotky klasickým zpracováním obrazu, zbytek pokryje ruční obkreslení; volitelné lokální OCR za přepínačem v nastavení.
- **M7 3D a import rozvaděče:** 3D pohled synchronní s 2D; import RP a RG z fixtures vytvoří rozvaděče shodné s očekávaným JSON (golden test) a nahlásí duplicitní FA10; import výkresu 1.NP spáruje popisky obvodů s přístroji a nahlásí RG/FA11.
- **M8 Exporty:** PDF výkresy podlaží v měřítku, štítky rozvaděče, CSV/XML pro ETS ověřené importem do ETS, DXF.

## Bilance příkonů a fází

- Instalovaný příkon obvodu je součet prvků z katalogu, nebo hodnota zadaná uživatelem. Soudobý příkon je instalovaný krát soudobost obvodu, jinak druhu spotřeby. Rozvaděč součet svých obvodů a podružných rozvaděčů násobí svou soudobostí.
- Nezadaná soudobost se neodhaduje. Počítá se plný příkon, tedy horní mez, a výsledek to uvede.
- Zásuvka, výběr zásuvek nebo hnízdo může mít typ zatížení (např. TV a konzole, PC, kávovar a konvice, téměř nevyužívaná). Dává příkon i soudobost orientačním odhadem. Stejný typ v jednom hnízdě se počítá jednou, různé se sčítají. Hodnoty zadané u obvodu mají přednost. Výsledek uvede, že jde o odhad, a hlavní jistič podle něj nepotvrdí ani nevyvrátí. Kabely se dál dimenzují podle jističe.
- Pod jednofázovým přívodem patří všechny obvody na jeho fázi.
- Hlavní jistič se navrhuje podle nejzatíženější fáze s volitelnou rezervou. Předpokládá se třífázová přípojka.
- Vyvážení přesouvá jen jednofázové obvody, které smí měnit automatika. Ruční, zamčené a vícefázové obvody a obvody s fází danou přístrojem, chráničem nebo přívodem zůstanou. Výsledek ukáže stav před a po a zapíše se až po potvrzení.

## Ochrany a podmínky odpojení

- Posuzuje se síť TN: impedance smyčky, zkratové proudy, vypínací schopnost, selektivita a přepěťové ochrany. Sítě TT a IT výsledek „nelze posoudit“.
- Impedanci smyčky a největší zkratový proud v hlavním rozvaděči zadává uživatel s původem (měření, výpočet, doklad, odhad) a zdrojem. Aplikace je neodhaduje.
- Výpočet jde po skutečných úsecích kabelů včetně přívodů podružných rozvaděčů a rozhoduje nejhorší místo obvodu. Neúplný výpočet smí prokázat jen nesplnění.
- Měření na konci obvodu se eviduje zvlášť a porovnává s přísnější mezí. Rozpor s nevyhovujícím výpočtem se neskrývá.
- Selektivita, záložní ochrana a koordinace SPD se nepočítají, platí jen doklad výrobce pro danou dvojici přístrojů. Po změně přístroje doklad neplatí.
- Stavy: vyhovuje zadání, nevyhovuje, vyhovuje bez doložení, nelze posoudit. Odhad nebo údaj bez zdroje kladný výsledek nedoloží.
- Mimo rozsah zůstávají tepelné účinky zkratu, reaktance kabelů, vypínací křivky a volba SPD podle rizika. Hraniční případy pro odborníka jsou v `docs/OVERENI-OCHRAN.md`.

## Pokyny pro Claude Code

Tento dokument se uloží do repozitáře jako `docs/SPEC.md` a Claude Code podle něj pracuje po milnících. Krátké konvence patří do `CLAUDE.md` v kořeni repozitáře:

```markdown
# ElektroDesign – pravidla pro práci

- Specifikace: docs/SPEC.md. Před každým milníkem ji přečti a napiš plán + otázky.
- Pracuj po milnících M0–M8, každý milník ve vlastní větvi a PR.
- Doménová logika jen v packages/core, geometry, electrical, rules. UI ji jen volá.
- Změny modelu výhradně přes příkazy (command + patch), kvůli undo/redo.
- Automatika nikdy nepřepíše entity s origin=manual nebo locked=true. Na to existuje test.
- Hodnoty z norem nevymýšlej. Chybí-li, nech v profilu null + TODO a zeptej se.
- Pravidla a routing piš test-first; fixtures v /fixtures.
- Nepřidávej dataset, model ani knihovnu bez zápisu licence do docs/LICENSES.md.
- Malé commity, Conventional Commits, pnpm test musí projít před commitem.
- UI texty česky přes i18n klíče, ne natvrdo.
```

Postup u každého milníku:

1. Přečíst příslušnou sekci specifikace a sepsat plán, dopad na model a otevřené otázky.
2. Nejdřív doménový model a testy, pak UI.
3. Připravit demo scénář nad fixture projektem (např. přízemí rodinného domu).
4. Ověřit akceptační kritéria a v PR popsat, co splněno a co ne.

## Zdroje

- [Ubiquiti: Meet the New UniFi Design Center](https://blog.ui.com/article/introducing-the-next-generation-of-unifi-design-center)
- [UniFi Design Center 2026 – přehled funkcí](https://digital-runners.pages.dev/en/blog/unifi-design-center-2026)
- [Agentura ČAS: tisková zpráva k ČSN 33 2130 ed. 4](https://agenturacas.gov.cz/wp-content/uploads/TZ_CSN_33_2130.pdf)
- [ČSN 33 2130 ed. 4, oprava 1](https://ftphost.binargon.cz/technickenormy/opravy/521266.pdf)
- [TZB-info: ČSN 33 2000-7-701 ed. 3](https://www.tzb-info.cz/normy/csn-33-2000-7-701-ed-3-2025-06)
- [TZB-info: ČSN 33 2000-4-41 ed. 3](https://www.tzb-info.cz/normy/csn-33-2000-4-41-ed-3-2018-01)
- [Schneider Electric: proudové chrániče](https://www.se.com/cz/cs/about-us/newsroom/news/press-releases/proudov%C3%A9-chr%C3%A1ni%C4%8De-634975ff7bb43f4a620b1a47)
- [EN IEC 61439-3:2024 (ÚNMS SR)](https://normy.normoff.gov.sk/norma/140124/?lang=en)
- [Nařízení vlády 194/2022 Sb.](https://www.tzb-info.cz/pravni-predpisy/narizeni-c-194-2022-sb-o-pozadavcich-na-odbornou-zpusobilost-k-vykonu-cinnosti-na-elektrickych-zarizenich-a-na-odbornou-zpusobilost-v-elektrotechnice)
- [KNX Association: TP1-256 topologie](https://knx.org/news/new-knx-tp1-256-topology-more-devices-and-fewer-line-repeaters)
- [Beckhoff: parametry KNX/EIB linie](https://download.beckhoff.com/download/Document/Application_Notes/DK9222-1210-0037.pdf)
- [KNX support: export a import skupinových adres](https://support.knx.org/hc/en-us/articles/115001825324)
