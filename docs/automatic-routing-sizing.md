# Automatic Cable Routing & Sizing

## Výchozí stav a pořadí prací

1. Geometrie a ochrana. Zachovat graf routeNodes (souřadnice v mm, podlaží, zMm), routeEdges a routes. Geometrie stěn, dveří a ochranných oblastí pochází z modelu. Uzamčení celé trasy použije stávající zámky úseků. Při resetu chránit celou částečně uzamčenou trasu, potrubí a odkazy zamčených kabelů. Rozlišit reset automatických tras a výslovné smazání odemčených. Ověřit sdílené uzly, znovunačtení a Zpět.
2. Vyhledávání. Rozšířit stávající Dijkstrův graf v electrical/routing. Doplnit stav směru a délku rovného úseku pro poloměr ohybu, výškové přechody, schválené prostupy a zakázané objemy. Vzorkovat volný prostor po 50 mm s přesnými vrcholy otvorů. Tvrdá omezení filtrují hrany před oceněním i po slučování. Bez cesty vrátit důvod. Neznámé překážky včetně neověřených PDF vyžadují kontrolu.
3. Topologie. Oddělit návrh zapojení v proposal od fyzických cest ve specs. Pro každou kategorii katalogu přidat profil povolených topologií, vrstev a konektorů. Testovat hvězdu Ethernetu, acyklický KNX, samostatné LED výstupy a sdílení bez elektrického propojení.
4. Výkaz. Vycházet z cableTable, segmentResolver a occupancy. U každého kabelu oddělit svislice, vodorovné úseky, konce, smyčky a nákup. Počítat fyzickou trasu jen jednou. Nákupní přirážku držet odděleně od vstupů cableSizing a led.
5. Ověření. Rozšířit profiles a norms o verzované zdroje, rozsah, účinnost, článek, změnu, ověření a nápravu. Matice dvojic kabelů potřebuje napětí, izolaci, stínění, souběh, bariéry, PWM a PoE. Pro EN 50174-2 použít jen ověřené podklady. Chybějící údaje vrací UNKNOWN nebo REVIEW_REQUIRED. Dále testovat KNX délky a zdroje, PoE porty a svazky, DC přívody a proud společného vodiče.
6. Dimenzování. V cable-sizing vyhodnotit každou metodu uložení a obsazenost zvlášť, rozhoduje nejhorší úsek. Doplnit impedanci, odpojení a zkratové namáhání. Doporučení vyžaduje potvrzení. Nenahrazuje revizi.
7. UI a výkon. Zachovat routePlan.worker a analysis.worker, přidat porovnání strategií, výběr obvodu a kategorie, postup, zrušení a zvýraznění nálezů. MCP používá stejné příkazy a schvalování. Otestovat determinismus na velkém projektu.

## Uložení

První fáze používá stávající schéma a historii. Pro nové struktury plánovat volitelné routingPolicy s verzí, profily kategorií, kompatibilitou a odkazy na ověřená pravidla. Přechod v io/migrations a io/schema musí zachovat původní rezervy, ruční vedení a identifikátory. Ověřit cyklus EDC i lokální úložiště. Výsledky odvozovat z dat projektu, neukládat druhý graf.
