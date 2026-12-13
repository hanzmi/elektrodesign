# v2 Slaboproud – návrh specifikace a otázky

Zdroj:

- SPEC Cíl a rozsah: „v2 slaboproud (data, TV, EZS, kamery)“.
- SPEC Doménový model, tabulka obecných pojmů:
  - prvek: datová zásuvka, kamera;
  - vedení: UTP, koax;
  - trasa: trubka, žlab;
  - rozdělovač: datový rozvaděč;
  - logická skupina: síť, okruh EZS.
- SPEC Roadmapa: „Každá [profese] přináší vlastní katalog, pravidla, typy vedení a rozdělovače.“

SPEC slaboproud dál nerozepisuje. Tento dokument navrhuje rozsah, model a milníky. Po odpovědích na otázky se z něj stane závazná specifikace v2 (doplněk SPEC).

## Co už jádro umí a co se využije

| Hotové (v1)                                                         | Využití ve slaboproudu                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Půdorys, podlaží, místnosti, podklady                               | beze změny                                                                |
| `Device` s katalogem, umístěním, výškou, rámečky (`Assembly`)       | datové a TV zásuvky ve stejném rámečku jako silové (2× zásuvka + 2× RJ45) |
| Přípojná místa v katalogu (`ports`: power, knx, signal)             | rozšíření o `data`, `coax`, `alarm`                                       |
| Trasy, stoupačky, automatické vedení kabelů a kabelová tabulka (M4) | slaboproudé kabely ve stejných trasách; oddělení od silových je pravidlo  |
| Rozvaděče, rozložení, čelní pohled, schéma, štítky (M5, M8)         | datový rozvaděč 19″ má jiný model (U pozice), ale stejné výstupy          |
| Profil pravidel, nálezy s proklikem                                 | nová pravidla slaboproudu v profilu CZ                                    |
| `DisciplineRegistry` v `core`                                       | registrace profese `lowVoltage`; zatím ji nic nevyužívá                   |
| Exporty PDF/SVG/DXF/XLSX                                            | vrstvy a tabulky slaboproudu                                              |

Co je dnes svázané s elektro a bude potřeba zobecnit:

- `CATALOG_CATEGORIES` a `CABLE_KINDS` (`power`, `bus`) jsou pevné výčty. Slaboproud přidá kategorie a druhy kabelu.
- Kabel dnes patří k prvku a vede k rozvaděči jeho obvodu nebo k předchozímu účastníkovi linie. Slaboproud potřebuje kabel z portu prvku do portu rozdělovače (patch panel), často dva kabely na jednu zásuvku.
- `Panel` je elektrický rozvaděč (řady × moduly DIN). Datový rozvaděč má U pozice a jiné přístroje.

## Navrhovaný rozsah v2

1. **Strukturovaná kabeláž:** datové zásuvky (1×/2× RJ45), Wi-Fi AP, IP kamery, TV/SAT zásuvky, napojení z datového rozvaděče do hvězdy.
2. **Datový rozvaděč:**
   - 19″ rack s U pozicemi a přístroji: patch panel, switch (porty, PoE rozpočet), router, police, PDU, rozbočovač TV/SAT (multipřepínač).
   - Automatické přiřazení zásuvek na porty patch panelu a vyvedení na switch.
3. **EZS:**
   - Ústředna s klávesnicí, čidla (PIR, magnetický kontakt, sirény), zóny a podsystémy.
   - Vedení sběrnicí nebo hvězdou podle ústředny.
   - Vazba magnetického kontaktu na okno a dveře přes stávající vazbu na otvor.
4. **Výstupy:**
   - patch list (XLSX/PDF);
   - štítky zásuvek a patch panelu;
   - čelní pohled racku;
   - výkres podlaží s vrstvou slaboproudu (PDF/SVG/DXF);
   - kabelová tabulka slaboproudu;
   - soupis prvků.

Mimo rozsah v2 (návrh):

- EPS (elektrická požární signalizace): vyhrazené požárně bezpečnostní zařízení s vlastní projektovou praxí.
- Konfigurace aktivních prvků (VLAN, IP adresy).
- Výpočet útlumu TV rozvodu.
- Bezdrátové pokrytí Wi-Fi (heatmapa).

## Model (návrh)

| Entita / změna                 | Atributy                                                                                                       | Poznámka                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Katalog: nové kategorie        | `dataOutlet`, `tvOutlet`, `wifiAp`, `camera`, `ezsDetector`, `ezsContact`, `ezsKeypad`, `ezsSiren`, `intercom` | zůstávají v jednom katalogu trhu; skupina `lowVoltage` pro paletu a filtry |
| Katalog: `lowVoltage` atributy | `dataPorts`, `coaxPorts`, `poeW` (odběr PoE), `ezsBus` (sběrnice / smyčka)                                     | hodnoty, které katalog nezná, jsou null                                    |
| `Cable.kind`                   | + `data`, `coax`, `alarm`                                                                                      | migrace schématu; kabel nese i `port` (číslo portu prvku)                  |
| `Rack` (datový rozvaděč)       | označení, výška v U, hloubka, umístění v půdorysu, napájení z obvodu elektro                                   | vlastní entita vedle `Panel`; napájecí zásuvka racku je silový prvek       |
| `RackDevice`                   | katalog, U pozice, výška v U, porty, PoE rozpočet                                                              | patch panel, switch, router, police, PDU, multipřepínač                    |
| `PortLink`                     | zásuvka:port → patch panel:port → (switch:port)                                                                | `origin`, `locked` jako ostatní automatika                                 |
| `AlarmZone`, `AlarmPartition`  | číslo, název, typ (okamžitá, zpožděná, 24 h), čidla                                                            | logická skupina „okruh EZS“                                                |
| `AlarmPanel` (ústředna)        | katalog, umístění, sběrnice / počet vstupů                                                                     | rozdělovač EZS                                                             |

Kód: nový balíček `packages/lowvoltage` pro doménovou logiku profese (rack, přiřazení portů, PoE, EZS zóny, výkresy). Registruje se do `DisciplineRegistry` a `core` ho neimportuje. Společné změny (kategorie, druhy kabelů) jdou do `core` a `catalog` jako obecné pojmy.

## Pravidla (profil CZ) – hodnoty doplní uživatel

Hodnoty z norem nevymýšlím. V profilu budou `null` + TODO a pravidlo se bez hodnoty jen nevyhodnotí. Za každým pravidlem je zdroj, kde hodnotu hledat.

| Pravidlo (id)            | Co kontroluje                                                 | Zdroj, kde hodnotu hledat                             |
| ------------------------ | ------------------------------------------------------------- | ----------------------------------------------------- |
| `LV.PERMANENT_LINK_MAX`  | maximální délka trvalého spojení zásuvka → patch panel        | ČSN EN 50173-1 / ISO/IEC 11801-1                      |
| `LV.SEPARATION_POWER`    | minimální odstup datových kabelů od silových v souběhu        | ČSN EN 50174-2                                        |
| `LV.BEND_RADIUS`         | minimální poloměr ohybu UTP a koaxu (zalomení volného vodiče) | údaje výrobce kabelu                                  |
| `LV.POE_BUDGET`          | součet odběrů PoE na switchi proti jeho rozpočtu              | katalog (switch, kamera, AP); není to normová hodnota |
| `LV.OUTLETS_PER_ROOM`    | doporučený počet datových zásuvek podle typu místnosti        | doporučení, ne norma; uživatelský parametr            |
| `EZS.ZONE_MAX_DETECTORS` | počet čidel na zónu / smyčku                                  | katalog ústředny                                      |
| `EZS.ENTRY_COVERED`      | vstupní dveře mají kontakt nebo PIR a zpožděnou zónu          | ČSN EN 50131-1 (stupeň zabezpečení)                   |

## Milníky (návrh)

- **S1 Základ slaboproudu:**
  - kategorie, katalog a značky;
  - rozmístění včetně společného rámečku se silovými prvky;
  - paleta slaboproudu;
  - filtr profese v půdorysu;
  - migrace schématu.
- **S2 Datový rozvaděč a kabeláž:**
  - rack a jeho přístroje;
  - automatické přiřazení portů;
  - vedení do hvězdy po trasách;
  - kabelová tabulka slaboproudu;
  - PoE rozpočet;
  - čelní pohled racku.
- **S3 EZS:**
  - ústředna, zóny a podsystémy;
  - kontakty vázané na otvory;
  - vedení sběrnicí nebo hvězdou;
  - kontroly.
- **S4 Výstupy slaboproudu:**
  - patch list;
  - štítky;
  - výkres podlaží s vrstvou slaboproudu;
  - soupis;
  - souhrnná dokumentace.

Každý milník bude mít vlastní větev, PR a plán s otázkami (`docs/plan/S1.md` …).

## Otázky

- **Q59 – Rozsah v2:**
  - Návrh: kabeláž (data, TV, Wi-Fi, kamery) i EZS, v pořadí S1–S4.
  - Alternativa: jen kabeláž, EZS jako v2b.
  - Alternativa: přidat i domácí telefon nebo videotelefon jako samostatnou část.
- **Q60 – Datový rozvaděč:**
  - Návrh: vlastní entita `Rack` s U pozicemi, patch panely, switchem a PoE rozpočtem.
  - Alternativa: zjednodušeně jen seznam portů bez U pozic, rack až později.
- **Q61 – Půdorys:**
  - Návrh: jeden společný půdorys s filtrem profese (Elektro / Slaboproud / Vše). Ribbon ukáže nástroje podle profese, prvky jiné profese jsou ztlumené.
  - Alternativa: oddělené pohledy podle profese.
- **Q62 – Normové hodnoty:**
  - Návrh: pravidla `LV.*` a `EZS.*` v profilu s `null` + TODO. Hodnoty doplníš z norem, dokud nejsou, pravidlo se nevyhodnotí.
  - Alternativa: máš hodnoty k dispozici a zadáš je hned.

## Rozhodnutí (odpovědi 2026-12-12)

- **Q59:** v2 obsahuje kabeláž (data, TV, Wi-Fi, kamery) i EZS, po milnících S1–S4. Domácí telefon v rozsahu není.
- **Q60:** Datový rozvaděč je vlastní entita `Rack` s U pozicemi, patch panely, switchem a PoE rozpočtem.
- **Q61:** Jeden společný půdorys s filtrem profese (Elektro / Slaboproud / Vše). Prvky jiné profese jsou ztlumené a nejdou vybrat.
- **Q62:** Pravidla `LV.*` a `EZS.*` jsou v profilu s `null` + TODO. Hodnoty doplní uživatel z norem.
