# Datové úpravy online přes MCP

Přehled všech nástrojů, pokrytých scénářů a výjimek je v [mcp-nastroje.md](mcp-nastroje.md).

Odkaz pro aktuální kartu nemá časový limit. Volba **Trvalý odkaz do ručního zrušení** uloží tajný klíč a zvolená oprávnění v prohlížeči pro tento projekt a adresu webu. Po otevření projektu se připojení obnoví. Při zavřené kartě není projekt dostupný. Trvalý odkaz odvolejte v Domů → MCP → Zrušit trvalý odkaz.

V Domů → MCP vytvořte odkaz pro návrhy. Sdílení obrazovky není nutné. Projekt zůstává v otevřené kartě. Klient vidí náhled, změny provede až člověk v aplikaci. Nástroj pro vzdálené potvrzení neexistuje.

## Čtení

- `list_geometry` přijímá volitelné `floorId`. Rozměry jsou v mm, úhly ve stupních. Polohy otvorů a překladů se měří od začátku stěny. Překlady používají geometrii kontroly kabelových tras.
- `list_catalog` vyhledává podle `search` a `category`. Stránkování používá `offset` od nuly a `limit` od 1 do 100.
- `render_plan` přijímá `floorId` nebo `roomId`. PNG je schematický pohled z modelu bez podkladového souboru, otevřených oken nebo ovládacích prvků.
- `list_devices` vrací `connectionId`, `list_circuits` vrací `circuitId` a `list_cables` vrací `settingsId`. Hodnota null znamená, že daný záznam není založený. Použijte create. Označení kabelu ve výkresu není ID jeho nastavení.

- `list_room_templates` vrací šablony místností KNX a místnosti s přiřazenou šablonou, s `templateId` obsah jedné šablony. `ets_csv` s `format: "xml"` vrátí skupinové adresy v XML pro ETS.

## Šablony místností a adresy KNX

`preview_room_templates` navrhne vazby kláves podle šablon a chybějící skupinové, případně fyzické adresy. Bez `rooms` pro celý projekt. Pravidla a formát šablon popisuje [knx-sablony.md](knx-sablony.md).

```json
{
  "rooms": [
    {
      "roomId": "<místnost>",
      "templateId": "bedroom",
      "variant": "comfort",
      "choices": { "light.main": "<key z options>", "light.second": null }
    }
  ],
  "groupAddresses": "matched",
  "busAddresses": true
}
```

- `status: needsChoice` – některá místnost nemá jednoznačnou šablonu nebo je pro slot víc přístrojů. Nic nečeká na potvrzení. Volby jsou v `details` s `type: choice`; pošlete je znovu jako `templateId` nebo `choices`, null slot vynechá. S `partial: true` se navrhne jen to, co je jednoznačné.
- `status: pending` – návrh čeká na potvrzení v aplikaci, kde uživatel může jednotlivé položky vyřadit. Vrací se jako jeden krok přes `undo_proposal`.
- `status: nothingToDo` – všechno už je hotové.

Odpověď začíná souhrnem `summary` (počty položek, konfliktů, chybějících přístrojů a změna počtu nálezů kontrol). `details` má po 25 položkách, další stránku čekajícího návrhu vrátí `proposal_status` s `offset` rovným `nextOffset`. Po uložení je v `proposal_status` počet uložených položek `applied`.

Místní server ze souboru (`Stáhnout server MCP`) tyto nástroje nemá, protože neumí počkat na potvrzení v aplikaci.

## Dávka preview_edit

Dávka obsahuje 1 až 100 operací. Každá má action, entity a data. Pro update, move, copy a delete zadejte id. Novou položku lze pojmenovat přes tempId začínající znakem $. V dalších operacích ji použijte na místě ID. Dopředné odkazy nejsou možné. Při chybě nevznikne návrh. Příklad pro existující podlaží a rozvaděč, kde zástupné hodnoty v úhlových závorkách nahradíte ID z projektu.

```json
{
  "operations": [
    {
      "action": "create",
      "entity": "device",
      "tempId": "$z",
      "data": {
        "floorId": "<podlaží>",
        "catalogCode": "GEN-ZAS-1",
        "placement": { "kind": "wall", "wallId": "<stěna>", "side": "right", "offsetMm": 1500 }
      }
    },
    {
      "action": "create",
      "entity": "panelDevice",
      "tempId": "$fa",
      "data": { "panelId": "<rozvaděč>", "kind": "breaker", "label": "FA02" }
    },
    {
      "action": "create",
      "entity": "connection",
      "data": {
        "deviceId": "$z",
        "to": { "kind": "panelDevice", "panelDeviceId": "$fa", "channel": 1 }
      }
    },
    { "action": "create", "entity": "circuit", "data": { "panelDeviceId": "$fa", "phase": "L1" } }
  ]
}
```

| Entita                      | Použití                                                                                                                                                                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| floor                       | název name, elevationMm a clearHeightMm. move mění offsetMm a rotationDeg. Kopie vytváří podlaží bez obsahu.                                                                                                                                               |
| wall, wallNode              | stěna vyžaduje floorId, points a thicknessMm. Při kopii zadejte nové points. move používá offsetMm, u uzlu x a y. Uzly vznikají se stěnou.                                                                                                                 |
| opening, room               | otvor používá wallId, kind a offsetMm. Místnost používá floorId a boundary s kind manual a polygon nebo auto a seed.                                                                                                                                       |
| device, assembly            | placement typu wall, opening s openingId, alongMm a side nebo free s x, y a rotationDeg. Pro strop mounting ceiling. Rámeček vznikne z deviceIds, orientation a pitchMm. Kopie s placement vytvoří nové členy bez připojení. Smazání rámečku uvolní členy. |
| panel, panelDevice          | rozvaděč má deviceId a label. Pro napájení použijte update s feedDeviceId vývodu nebo fedFrom nadřazeného rozvaděče. Přístroj používá panelId a kind. move přístroje vyžaduje row a index.                                                                 |
| circuit, connection         | circuit je záznam fáze jističe. Smazání neruší jistič ani zapojení. Větev přesuňte přes connection a nový cíl to.                                                                                                                                          |
| cable, reserves             | nastavení kabelu podle deviceId, kind a port. Hodnoty cableType, viaRoutes, entry, free a bends. Smazání obnoví automatiku. Rezervy jsou společné pro projekt bez id, hodnoty boxMm, panelMm a pct.                                                        |
| route, routeNode, routeEdge | create trasy používá floorId, points, laying a zMm. Přesun a kopie vodorovné trasy používají dxMm a dyMm. Uzly vznikají s cestou. Hrana podporuje změnu uložení a výšky, stoupačka se zakládá přes nodeId, toFloorId a zMm.                                |
| busLine, busMember          | linie používá area, line a panelId. Člen používá lineId, index a member typu device s deviceId nebo panelDevice s panelDeviceId.                                                                                                                           |
| groupAddress, controlLink   | společné položky target a function. Adresa používá address ve formátu H/S/P a volitelně role a dpt (např. 1.001). Vazba používá controllerId a volitelný binding s key, long a action.                                                                     |

Změny jsou omezené na kombinace podporované příkazy editoru. Kopie nepřenáší celý graf závislostí. Nejdříve ověřte impact.diff, deleted, introduced, resolved, lengths a ids. Neznámá délka je null. Změny na zamčených položkách včetně kaskád se odmítnou.

Stav zjišťujte přes proposal_status s proposalId. Při změně projektu se čekající dávka zneplatní. undo_proposal s proposalId připraví ke schválení vrácení poslední provedené dávky v relaci, dokud mezitím nedošlo k jiné změně. Při HTTP 429 počkejte podle Retry-After.

## Společný katalog výrobků

V online MCP použijte `list_products` s volitelnými parametry `catalog`, `search`, `offset` a `limit`. Skupiny jsou `electrical`, `led`, `din`, `series`, `cable`, `rack` a `block`. Záznam obsahuje původní parametry. Cena je katalogová v Kč za ks nebo m. Neznámá cena je null. Ruční rozpočtové ceny zůstávají oddělené.

Příklad vstupu `preview_products` pro fiktivní model

```json
{
  "items": [
    {
      "catalog": "din",
      "code": "DIN-TEST",
      "kind": "breaker",
      "name": "Ukázkový jistič",
      "manufacturer": "Test",
      "orderCode": "REF-123",
      "priceCzk": 240,
      "unit": "ks",
      "parameters": { "characteristic": "B", "ratedCurrentA": 16, "poles": 1, "modules": 1 }
    }
  ]
}
```

Po schválení vyberte model ve vlastnostech rozvaděče nebo navrhněte jeho přidání přes `preview_add_din` s `panelId` a `modelCode`. Přístroj dostane kopii technických parametrů a odkaz na výchozí model. Ruční změny parametrů nemění katalog. Při změně druhu přístroje se odkaz odstraní.

Nový formát .edc v26 zachovává starší přístroje bez odkazu na model. Společný přehled je v postranním katalogu pod „Všechny výrobky a ceny“. Umístění prvků zůstává v editorech jednotlivých profesí.

## Společný výkaz stavby

`bill_of_materials` vrací stejné řádky, množství a ceny jako Materiál a rozpočet, tisk a XLSX. Obsahuje elektro, KNX, osvětlení, kabely, racky, patch kabely, zdivo, překlady, věnce, izolace a práce. Stránkuje se přes `offset` a `limit` (nejvýše 500).

- `roomId` omezí výkaz na místnost, `none` na společné položky a prvky mimo místnost. `entityId` vrátí jen podíl jednoho prvku, rámečku, přístroje, stěny nebo otvoru. `group` vybere skupinu řádků.
- `sources: true` přidá ke každému řádku zdroje: `id` entity, místo ve výkresu `at`, místnost a množství. Součet zdrojů je množství řádku.
- `comparison` porovnává součet místností a společných položek s celkem. Množství musí souhlasit přesně, `mismatched` je proto prázdné. `roundingCzk` je rozdíl zaokrouhlením na haléře.
- `issues` jsou stěny bez kladečského plánu (`noPlan`), s neplatným plánem (`invalid`) nebo k ověření (`check`). Zdivo prvních dvou ve výkazu chybí.
- Cenu lze navrhnout příkazem `project.materialPrice` s klíčem řádku `key`.

`network_bom` popisuje porty a zakončení. Kusy a kabely z něj už společný výkaz obsahuje, nesčítají se.

Dořez se počítá jako celá tvárnice. Izolace je plocha v ose stěny po odečtení otvorů, bez nároží a prořezu. SDK konstrukce, malta, výztuž věnce, keystony a délky patch kabelů v modelu nejsou, a proto ve výkazu chybí.

## Zálohy a obnova

Zálohy jsou v prohlížeči u otevřeného projektu. Vznikají po uložení nejvýš jednou za 10 minut, zůstává posledních 10 a jedna z každého ze 14 posledních dnů práce. Ruční zálohy se samy nemažou. Odkaz MCP vidí jen zálohy otevřeného projektu.

- `list_backups` vrací `backupId`, čas, `reason` a počty podlaží, stěn a prvků.
- `compare_backup` ověří čitelnost zálohy a vrátí rozdíl proti výkresu po skupinách. `links` jsou připojení, ovládací vazby a propojky portů. `identical: true` znamená shodu včetně vazeb. Deník a faktury se neporovnávají.
- `preview_create_backup` navrhne ruční zálohu.
- `preview_restore_backup` navrhne obnovu. Po potvrzení se záloha otevře jako samostatná stavba a dosavadní zůstane v Moje stavby, takže se nepřepíší ani zamčené položky. Stav `dispatched` znamená, že obnova běží, `applied`, že je hotová.

Obnova není krok historie výkresu, `undo_proposal` ji nevrátí. Předchozí stav obnovíte ze zálohy s `reason: restore`. Změna výkresu čekající návrh zneplatní. Mazání záloh a jejich stažení zůstávají v aplikaci.
