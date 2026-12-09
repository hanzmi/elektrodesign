# M3b Návrh zapojení, fáze a KNX sběrnice – plán a otázky

Stav: **návrh, čeká na schválení**. Větev `feat/m3b` vychází z `feat/m3` (PR #9), PR se skládají
na sebe. Navazuje na [M3.md](M3.md); M3a (ruční propojení jako v UniFi) je hotové.

Zdroje: SPEC Modul 3 (automatické přiřazení, KNX sběrnice), Doménový model (Circuit, BusLine,
ControlLink), Normy a profil pravidel, akceptace M3; video UniFi (Auto-draw cables jako návrh,
Topology) – M3.md sekce 4a.

## 1. Cíl a akceptace

SPEC, akceptace M3: „automatické přiřazení obvodů a fází; ruční přepis přežije opakovaný přepočet
(test); KNX linie s kontrolou počtu zařízení a odběru; generované skupinové adresy.“

| #   | Cíl (M3b)                                                                                                                                                                                                                                                        | Jak se ověří                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| B1  | **Instalační režim** projektu (klasika / KNX / hybrid) a přepis u prvku; hybrid = zásuvky a pevné přívody klasicky, světla a žaluzie přes KNX                                                                                                                    | unit                        |
| B2  | **„Navrhnout zapojení“** (jako Auto-draw v UniFi): nepřipojené prvky se seskupí podle druhu obvodu a místnosti, rozdělí podle pravidel profilu (max. vývodů na obvod, vlastní obvod, samostatné obvody koupelny a venku) a připojí k volnému jističi nebo kanálu | unit test-first (fixtures)  |
| B3  | pořadí v průběžném obvodu: řetěz nejbližší soused od prvku nejbližšího rozvaděči; klasické světlo jistič → spínač → svítidla téže místnosti (Q4 z M3)                                                                                                            | unit                        |
| B4  | chybí-li volný přístroj, návrh přidá jistič nebo aktor (označení FA/AK další v řadě, parametry `null`) – nic se nevymýšlí                                                                                                                                        | unit                        |
| B5  | **fáze** L1 / L2 / L3 / 3f u jističe; rozložení podle odhadovaného zatížení (součet příkonů z katalogu); bilance fází v panelu rozvaděče a v topologii                                                                                                           | unit + e2e                  |
| B6  | **náhled s rozdíly** proti současnému stavu (přidá / přepojí / odebere, po místnostech); přijetí = jeden příkaz, jeden krok zpět; zamítnutí nic nemění                                                                                                           | unit + e2e                  |
| B7  | **opakovaný přepočet zachová `origin: manual` a `locked`** (povinný test), zbytek přepočítá a ukáže změny                                                                                                                                                        | unit (povinný)              |
| B8  | **KNX linie** (BusLine): fyzická adresa oblast.linie, zdroj (mA), zařízení linie (prvky na sběrnici + aktory v rozvaděči), fyzické adresy 1.1.n; kontrola počtu (TP1-64/256, 4 × M + N < 257) a odběru (součet ≤ proud zdroje)                                   | unit test-first             |
| B9  | **skupinové adresy** z ovládacích vazeb ve tříúrovňové struktuře podle šablony; ruční adresa se zamkne a přepočet ji nezmění; export CSV pro ETS (US-09)                                                                                                         | unit (formát exportu) + e2e |
| B10 | Topologie: fáze u jističů, KNX linie jako druhý strom; přepínač vrstev KNX ukáže sběrnici                                                                                                                                                                        | e2e                         |

Mimo M3b: délky kabelů a kontrola délek TP1 (1 000 / 350 / 700 m) – potřebují trasy (M4);
dimenzování a Ib ≤ In ≤ Iz, DIN rozložení (M5); zóny s více rozvaděči podle místností (viz Q12).

## 2. Dopad na model (schéma 7 → 8)

- `Project.installMode: 'classic' | 'knx' | 'hybrid'` (výchozí `classic`), `Device.installMode`
  jako přepis (`null` = podle projektu). SPEC říká „přepsat pro jednotlivý obvod“; obvod se u nás
  odvozuje, proto přepis nese prvek (a celý jeho obvod se řídí prvním prvkem za přístrojem).
- `PanelDevice.phase: 'L1' | 'L2' | 'L3' | '3f' | null` a `PanelDevice.origin/locked` (už máme v
  `EntityBase`) – navržený jistič má `origin: auto`.
- `PanelDevice.busCurrentMa: number | null` u KNX aktorů (odběr ze sběrnice; zadá uživatel nebo
  katalog).
- `BusLine`: `area`, `line` (fyzická adresa), `supplyMa | null`, `panelId | null`.
- `Device.busLineId`, `Device.busIndex` (fyzická adresa = oblast.linie.index); totéž u aktoru.
- `ControlLink.groupAddress` už existuje; přibude `Project.groupAddressTemplate`.
- `Project.rulesOverrides`: hodnoty parametrů profilu zadané uživatelem (viz Q11), aby šlo počítat,
  i když balíček profilu má `null`.

Migrace 7 → 8 doplní výchozí hodnoty (`classic`, `null`, prázdné linie).

## 3. Algoritmus návrhu (packages/electrical, čistá funkce)

```
proposeWiring(project, profile, catalog) → Proposal { changes[], warnings[] }
```

1. Vezme prvky bez připojení nebo s připojením `origin: auto` a `locked: false`. Ruční a zamčené
   připojení, přístroje a vazby jsou pevné – návrh je jen obchází (a počítá s jejich obsazeností).
2. Režim prvku (B1) → druh cíle: jistič (klasika), kanál aktoru (KNX), sběrnice (tlačítka, čidla).
3. Seskupení: rozvaděč (Q12) → druh obvodu z katalogu → místnost; koupelna a venek samostatně,
   pokud je pravidlo v profilu zapnuté; `ownCircuit` prvky po jednom.
4. Rozdělení skupin podle `maxOutlets` z profilu; pořadí v řetězci nejbližší soused.
5. Přiřazení: nejdřív volné vývody/kanály existujících přístrojů v pořadí označení, pak nové.
6. Fáze: greedy – obvody seřazené podle odhadu zatížení sestupně, každý na nejméně zatíženou fázi;
   3f obvody na všechny tři. Pevné (ruční/zamčené) fáze se započítají předem.
7. KNX: zařízení se sběrnicovým portem do linie rozvaděče (vytvoří 1.1, pokud žádná není), indexy
   od nejnižšího volného; aktory dostanou adresy první.
8. Skupinové adresy pro vazby bez ruční adresy podle šablony.
9. Výstup je seznam rozdílů; `applyProposal` je jeden dávkový příkaz (`actor: 'automation'`), takže
   `AutomationGuardError` hlídá i chybu v algoritmu.

## 4. UI

- Tlačítko **„Navrhnout zapojení“** na liště (a v záložce Topologie) → panel s náhledem:
  souhrn (přidáno N připojení, M nových jističů, fáze L1/L2/L3 v W), seznam po místnostech,
  upozornění (chybí příkon, chybí parametr profilu, plná linie). Plátno v náhledu ukáže navržené
  čáry čárkovaně. Tlačítka **Použít** / **Zrušit**.
- U jističe v panelu rozvaděče výběr fáze; v hlavičce rozvaděče pruhy L1/L2/L3 (jako „PoE Power
  Used“ ve videu).
- Okno KNX linie: adresa, zdroj, počet zařízení x/64 (x/256), odběr y/zdroj mA s varováním.
- Skupinové adresy: tabulka vazeb (ovladač, cíl, funkce, adresa), úprava adresy ji zamkne, export CSV.
- Vlastnosti projektu: instalační režim, šablona adres; vlastnosti prvku: přepis režimu.
- Texty přes i18n.

## 5. Otázky (s navrženou odpovědí)

- **Q11 – Hodnoty z norem pro návrh obvodů.** Návrh potřebuje maximální počet vývodů na zásuvkový a
  světelný obvod (ČSN 33 2130 ed. 4) a to, zda koupelna a venek mají mít samostatné obvody.
  Hodnoty nevymýšlím: do profilu CZ-2026-12 přidám pravidla `CIRCUIT.MAX_OUTLETS_SOCKET`,
  `CIRCUIT.MAX_OUTLETS_LIGHTING`, `CIRCUIT.OWN_BATHROOM`, `CIRCUIT.OWN_OUTDOOR` s `null` + TODO a
  v projektu je půjde vyplnit (`rulesOverrides`). Dokud jsou `null`, návrh skupinu nedělí a ukáže
  upozornění „doplň parametr“. **Jaké hodnoty chceš pro svůj dům** (např. podle výkresu RP:
  kolik zásuvek je typicky na jednom FA)? A mám v profilu uvést článek normy, nebo ho doplníš ty?
- **Q12 – Který rozvaděč dostane prvek.** SPEC: „každá místnost patří do zóny, každá zóna má
  rozvaděč“. Navrhuji jednoduše: rozvaděč má seznam podlaží, která napájí (výchozí všechna); při
  více rozvaděčích na podlaží vyhraje nejbližší k místnosti. Garáž s RG tak jde vyřešit přiřazením
  místnosti. Stačí to, nebo chceš zóny jako samostatnou entitu?
- **Q13 – Odhad zatížení pro fáze.** Katalog má příkon (W) jen u části položek. Návrh: zatížení
  obvodu = součet `powerW` jeho prvků; prvek bez příkonu se počítá 0 W a návrh to vypíše jako
  upozornění (nic nedosazuji). Pro zásuvky to znamená rozkládání hlavně podle počtu obvodů. OK,
  nebo chceš v nastavení projektu zadat „odhad na zásuvku“?
- **Q14 – Nové přístroje z návrhu:** jistič B/C a In nechám `null` (M5 doplní kontrolou), jen
  označení a fáze. Aktor: když chybí volný kanál, přidám aktor stejného typu kanálu s počtem kanálů
  podle nejbližšího existujícího aktoru, jinak `null` a upozornění. Souhlas?
- **Q15 – Klasické světlo:** svítidla místnosti se přiřadí k nejbližšímu spínači v téže místnosti
  (připojení + vazba), spínače místností se zřetězí do světelného obvodu. Více spínačů v místnosti
  (schodišťové zapojení) zatím jen první – zbytek upozornění. Souhlas?
- **Q16 – Šablona skupinových adres** (3 úrovně): hlavní = funkce (1 spínání, 2 stmívání,
  3 žaluzie, 4 scény), střední = podlaží (0, 1…), podskupina = pořadové číslo v podlaží. Název
  „Obývák – světlo strop – spínání“. Varianta podle SPEC: podlaží / funkce / místnost+kanál. Kterou?
- **Q17 – KNX linie:** jedna linie 1.1 na rozvaděč, zdroj `null` (zadáš 320/640 mA); kontrola
  počtu podle typu z katalogu (TP1-64/TP1-256, vzorec 4 × M + N < 257 – zdroj KNX Association ve
  SPEC) a součtu odběrů. Fyzické adresy 1.1.1… aktory první. Souhlas?
- **Q18 – Náhled:** náhled jako postranní panel + čárkované navržené čáry na plátně, přijetí najednou
  (bez výběru jednotlivých změn). Výběr po místnostech („použít jen tuto místnost“) až později.
  Souhlas?

## 6. Postup (malé commity, test-first)

1. Profil: nová pravidla s `null` + TODO, `rulesOverrides`, testy schématu profilu.
2. Model a migrace 7 → 8, testy migrace (fixture `v7-…`), round-trip io.
3. `proposeWiring` test-first nad fixtures (`fixtures/m3b/*.json`: klasika, KNX, hybrid, ruční a
   zamčené připojení, plné přístroje), povinný test zachování manual/locked při opakování.
4. Fáze a bilance, KNX linie a kontroly, skupinové adresy + export CSV (test-first).
5. UI: tlačítko a náhled, fáze v rozvaděči, okno linie, tabulka adres, režim.
6. e2e, výsledky sem, PR.
