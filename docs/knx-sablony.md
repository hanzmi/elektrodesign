# KNX: skupinové adresy, šablony místností a kontroly

Návrh spustíte v záložce **KNX → Navrhnout adresy a vazby** nebo přes MCP nástrojem `preview_room_templates` ([mcp-edit.md](mcp-edit.md)). Vždy jen doplňuje chybějící. Existující adresy, vazby kláves a zamčené ani ruční položky nemění a do výkresu nic nepřidá. Uloží se po potvrzení jako jedna dávka, kterou vrátí jeden krok Zpět.

## Struktura skupinových adres

Hlavní skupina je oblast, střední skupina role a podskupina číslo funkce. Jedna funkce má ve všech rolích stejnou podskupinu, takže spínání `1/0/5` patří ke stavu `1/3/5`.

| Hlavní | Oblast       | Střední skupiny (datový typ)                                                                                                                                                 |
| ------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | Centrální    | vyhrazeno, návrh ji nepoužívá                                                                                                                                                |
| 1      | Osvětlení    | 0 spínání (1.001), 1 relativní stmívání (3.007), 2 hodnota (5.001), 3 stav spínání (1.001), 4 stav hodnoty (5.001), 5 teplota chromatičnosti (7.600), 6 stav teploty (7.600) |
| 2      | Žaluzie      | 0 nahoru/dolů (1.008), 1 krok/stop (1.007), 2 poloha (5.001), 3 lamely (5.001), 4 stav polohy (5.001), 5 stav lamel (5.001)                                                  |
| 3      | Okna a dveře | 0 stav kontaktu (1.019)                                                                                                                                                      |
| 4      | Pohyb        | 0 detekce (1.002)                                                                                                                                                            |
| 5      | Barvy světel | 0 barva RGB (232.600), 1 stav RGB (232.600), 2 barva RGBW (251.600), 3 stav RGBW (251.600)                                                                                   |

- Struktura je uložená v projektu (`knxScheme`) a upravuje se v záložce KNX při volbě **oblast / role / funkce**. Změna platí pro nové adresy, založené se nepřečíslují. Projekty se staršími strukturami se otevřou beze změny a přepne je až první uložený návrh nebo uživatel.
- Podskupiny se obsazují od 1 do 255 a nula až jako poslední. Adresa 0/0/0 se nepoužije nikdy. Plná hlavní skupina skončí chybou s názvem funkce, která se nevešla.
- Pořadí funkcí je podlaží, číslo místnosti a poloha. Stejný projekt dá vždy stejný výsledek.
- Název má tvar `101 Zádveří – Stropní svítidlo – spínání`. Víc stejných prvků v místnosti dostane pořadové číslo.
- LED pásek CCT na dvou kanálech aktoru je jedno světlo s jednou sadou adres.
- Stmívání dostanou jen světla na stmívacím nebo LED kanálu, teplotu bílé jen pásky CCT a barvu jen pásky RGB, RGBW a RGB+CCT na stmívacích nebo LED kanálech. Barva má stejnou podskupinu jako zbytek světla, jen v jiné hlavní skupině. Objekty, které nemusí mít každý přístroj (hodnota, stavy, poloha, lamely, teplota bílé), nesou poznámku **ověřit podle přístroje**. Katalog o nich u obecných položek nic neví.
- Prvky mimo KNX aktor a kontakty mimo binární vstup adresu nedostanou, návrh je vypíše.

Export pro ETS je v CSV a v XML (`http://knx.org/xml/ga-export/01`), obojí v UTF-8 s datovými typy.

## Simulace ovládání

Záložka **KNX → Simulace ovládání** nebo MCP `simulate_knx` přehraje stisk klávesy, pohyb před čidlem nebo časový program nad návrhem. Vypíše cestu tlačítko → skupinová adresa → kanál aktoru → spotřebič a stav, který aktor pošle zpět. K instalaci se nepřipojuje a nic neukládá.

- Klávesa s povelem přepnout vysílá opak stavu, který zná. Se stavovou adresou zná skutečný stav světla.
- Bez zpětné vazby se o centrálním vypnutí nedozví a první stisk propadne. Vyzkouší se vypnutím **Aktor posílá stav**.
- Žaluzie po povelu jede, krok ji zastaví. Doba přejezdu v návrhu není, na doraz dojede po **Uplynul čas**.
- Scéna nastaví hodnoty ze sady scén. Scéna bez uložených hodnot se ohlásí.
- Krok stmívání 25 % a zapnutí na 100 % jsou zjednodušení simulace, ne vlastnost výrobku.

## Co přenese export a co zůstává na ETS

| Údaj                                             | Z aplikace                                      | V ETS                                                 |
| ------------------------------------------------ | ----------------------------------------------- | ----------------------------------------------------- |
| Skupinové adresy, názvy, datové typy             | CSV nebo XML, **Skupinové adresy → Importovat** | nic, jen zkontrolovat                                 |
| Struktura hlavních a středních skupin            | názvy skupin v exportu                          | zvolit tříúrovňový styl adres                         |
| Linie, fyzické adresy, místnosti                 | seznam **Co nastavit v ETS**                    | založit topologii, budovu a přístroje                 |
| Výrobky a aplikační programy                     | nejsou                                          | vybrat z katalogu výrobce                             |
| Vazby adres na komunikační objekty               | seznam po přístrojích a kanálech                | přiřadit ručně, první adresa je vysílací              |
| Klávesy, hodnoty scén, zpoždění, časové programy | seznam                                          | zadat jako parametry aplikace, hodin nebo logiky      |
| Příznaky objektů, stmívací křivky, doby přejezdu | nejsou                                          | nastavit podle dokumentace výrobku a měření na stavbě |
| KNX Secure, filtry spojek, nahrání, zkoušky      | nejsou                                          | celé v ETS                                            |

**Načíst z ETS (.knxproj)** porovná hotový projekt zpět: adresy a názvy, datové typy, přístroje podle fyzické adresy a u každého přístroje, které navržené adresy na jeho objektech chybí. Na kterém objektu adresa je, neposuzuje.

Porovnání je ověřené na zkušebních projektech složených podle struktury ETS5 a ETS6. Na exportu skutečného domu ověřené není.

## Ověření výrobku (.knxprod)

**KNX → Ověřit výrobek** přečte databázi výrobků ETS a porovná komunikační objekty s rolemi, které návrh od vybraného přístroje chce. Do projektu nic neuloží.

| Shoda               | Kdy                                                                   |
| ------------------- | --------------------------------------------------------------------- |
| Stejný datový typ   | objekt uvádí stejný podtyp, například 5.001                           |
| Stejný hlavní typ   | data mají stejný tvar, význam podtypu je potřeba ověřit               |
| Sedí jen velikost   | výrobce typ neuvádí                                                   |
| Vhodný objekt chybí | nesedí typ ani směr (povel potřebuje zápis, stav vysílání nebo čtení) |

- Vlastnosti odkazu na objekt mají přednost před objektem samotným. Jeden objekt tak může mít víc podob podle parametrů.
- Parametry a dynamická část aplikace se nečtou. Přehled ukazuje, co výrobek umí nabídnout, ne co je po nastavení v ETS vidět.
- U aplikací s moduly se počet opakování nezná, proto se nehlásí nedostatek objektů.
- Podpis souboru se neověřuje a nic se z něj nespouští.
- Čtení je ověřené na zkušebním souboru složeném podle struktury OpenKNX, ne na databázi konkrétního výrobce.

## Centrální funkce, scény a časování

Zadávají se v záložce **KNX → Centrální funkce, scény a časování** nebo přes MCP (`knx_functions`, příkazy `knxFunction.set` a `knxFunction.remove`).

| Druh             | Obsah                                                                                        | Adresa                                |
| ---------------- | -------------------------------------------------------------------------------------------- | ------------------------------------- |
| Centrální povel  | světla zapnout/vypnout nebo jas, žaluzie nahoru/dolů nebo poloha; dům, podlaží nebo místnost | centrální skupina, střední 0 nebo 1   |
| Sada scén        | scény 1–64 s hodnotami přístrojů (spínání, jas, teplota bílé, barva, poloha, lamely)         | centrální skupina, střední 2 (17.001) |
| Zpožděné vypnutí | schodišťový automat světla nebo doběh čidla pohybu v sekundách                               | nemá, je to parametr přístroje        |
| Časový program   | dny, čas nebo posun od východu či západu slunce, centrální povel nebo scéna                  | nemá, vysílá na adresu funkce         |

- Adresy doplní **Navrhnout adresy a vazby**. Bez změny zůstanou ty, které už existují.
- Klávesa volá funkci v okně **Připojit k → Centrální funkce nebo scéna**.
- Seznam ovládaných prvků se počítá ze zapojení. Vyjmuté prvky se odškrtnou.
- Číslo scény je stejné jako v ETS (1–64). Na sběrnici se posílá o jedničku nižší.
- Kontrola hlásí funkci bez prvků nebo bez adresy, scénu s hodnotou, kterou přístroj neumí, a volání scény, která v sadě není.

## Fyzické adresy

Přístroj bez adresy dostane první volné číslo od 1 na linii svého rozvaděče, prvek v půdorysu na nejbližší linii. Doplní se i aktory, binární vstupy a brány v rozvaděči. Nová linie vznikne jen v projektu bez linie nebo u rozvaděče s vlastním zdrojem KNX.

## Šablony místností

Šablony jsou datové soubory v `packages/catalog/data/room-templates`. Schéma kontroluje `packages/catalog/src/room-templates.ts`. Názvy šablon a slotů jsou v překladech (`knxTemplate` v `cs.json`), v souborech jsou jen neutrální identifikátory.

```json
{
  "schemaVersion": 1,
  "id": "bedroom",
  "roomTypes": ["bedroom"],
  "suggestFor": ["room"],
  "variants": {
    "basic": {
      "slots": [
        { "id": "button.main", "kind": "button", "required": true, "when": { "minKeys": 1 } },
        { "id": "light.main", "kind": "light", "required": true }
      ],
      "keys": [
        {
          "button": "button.main",
          "key": 1,
          "press": "short",
          "action": "toggle",
          "slot": "light.main"
        }
      ],
      "links": []
    },
    "comfort": { "slots": [{ "id": "light.main", "kind": "light" }] }
  }
}
```

| Pole         | Význam                                                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `roomTypes`  | typy místností, kterým šablona patří bez ptaní                                                                                                |
| `suggestFor` | typy, pro které se jen nabízí; vybere uživatel                                                                                                |
| `slots`      | role v místnosti: `kind` je light, blind, contact, motion nebo button, `take` je `one` (jeden přístroj) nebo `all` (všechny zbylé)            |
| `when`       | podmínky přístroje: `dimmable`, `cct`, `minKeys`                                                                                              |
| `keys`       | stisk klávesy (`short`, `long`), povel (`toggle`, `on`, `off`, `brighter`, `darker`, `up`, `down`, `stepUp`, `stepDown`) a slot, který ovládá |
| `links`      | vazba bez klávesy, čidlo pohybu spíná světlo                                                                                                  |

Přidání šablony: nový soubor, zápis do seznamu v `room-templates.ts` a překlad názvu a nových slotů. Test `fixtures/knx/templates.test.ts` ohlásí chybějící překlad i neplatný odkaz.

Párování:

- Pro slot `one` s víc vhodnými přístroji se nic nevybere samo, uživatel dostane seznam.
- Klávesa, která už má jakoukoli vazbu, zůstane celá beze změny a návrh ji vypíše jako konflikt.
- Konfliktem je i klávesa, kterou tlačítko nemá, povel, který přístroj neumí, a zamčený ovladač.
- Tlačítko, u kterého katalog nezná počet kláves (displej, termostat), se nepáruje.

## Kontroly

| Kód               | Závažnost  | Co hlásí                                                             |
| ----------------- | ---------- | -------------------------------------------------------------------- |
| `gaInvalid`       | chyba      | skupinová adresa mimo rozsah nebo 0/0/0                              |
| `gaDuplicate`     | chyba      | stejná skupinová adresa dvakrát                                      |
| `paInvalid`       | chyba      | fyzická adresa mimo rozsah nebo bez linie                            |
| `paDuplicate`     | chyba      | stejná fyzická adresa dvakrát                                        |
| `linkNoTarget`    | chyba      | vazba na neexistující nebo neobsazený cíl                            |
| `busSegmentFull`  | chyba      | víc než 64 zařízení TP1-64 v segmentu (4 × TP1-64 + TP1-256 nad 256) |
| `busLineFull`     | chyba      | víc než 256 zařízení na linii                                        |
| `gaMissingStatus` | upozornění | povel bez stavové adresy                                             |
| `gaMissingDpt`    | upozornění | adresa s neznámým datovým typem                                      |
| `gaDptMismatch`   | upozornění | datový typ neodpovídá roli                                           |
| `cctSplitKeys`    | upozornění | dvě klávesy ovládají zvlášť teplou a studenou bílou jednoho pásku    |
| `gaUnlinked`      | informace  | světlo nebo žaluzie s adresou, kterou nic neovládá                   |

Zařízení bez uvedeného typu TP1 se počítá jako TP1-64, limity jsou v profilu pravidel `KNX.TP1_SEGMENT`.

## Zkušební projekt

`fixtures/knx/house.ts` staví smyšlený dům a `house.project.json` je jeho uložená podoba pro e2e testy. Po změně domu ho přepíše `UPDATE_FIXTURES=1 npx vitest run fixtures/knx/addresses`.
