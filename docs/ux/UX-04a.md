# UX-04a: vlastnosti výběru

Vybraný objekt má vpravo vždy stejné záhlaví: druh, název nebo označení, místnost a podlaží, stav, ručně nastavené odchylky, chyby a upozornění a hlavní akce. Pod ním jsou oddíly Umístění, Zapojení, Parametry, Výsledky a Pokročilé. Prázdný oddíl se nevypisuje.

## Co kde je

| Objekt              | Akce v záhlaví              | Umístění                        | Zapojení                           | Parametry                             | Výsledky                                | Pokročilé                                              |
| ------------------- | --------------------------- | ------------------------------- | ---------------------------------- | ------------------------------------- | --------------------------------------- | ------------------------------------------------------ |
| Stěna               | Zdivo a elektroinstalace    | –                               | –                                  | Tloušťka, výška, typ                  | Položky ve výkazu, fotky a kontroly     | Vrstvy, důvod návrhu, zámek                            |
| Otvor               | –                           | Odstup od začátku stěny, okraje | –                                  | Druh, rozměry, parapet, křídla        | Položky ve výkazu                       | Podlaha pro výšku, označení, kód žaluzie, zámek        |
| Místnost            | Navrhnout prvky a trasu     | –                               | –                                  | Číslo, název, typ, světlá výška       | Rozpočet, fotky a kontroly, stěny v PDF | Vlastní skladba podlahy a stropu, způsob obrysu, zámek |
| Rámeček             | –                           | Orientace, výška, rozteč        | –                                  | Pozice, krabice                       | Položky ve výkazu                       | –                                                      |
| Prvek a jeho pozice | Připojit k…, Vybrat rámeček | Výška, okno, řada zásuvek       | Rozvaděč, LED, kabely              | Označení, typ zatížení                | Položky ve výkazu, fotky a kontroly     | Vedení kabelu, instalační režim, zámek                 |
| Světlo              | Připojit k…                 | jako prvek                      | Napájení a kanály LED, kabel       | Označení. Světelné údaje má Osvětlení | jako prvek                              | jako prvek                                             |
| Kabel               | Vybrat prvek                | Zalomení, návrat na trasy       | Typ, délka, průchod trasami, zámek | –                                     | –                                       | –                                                      |
| Trasa               | –                           | Uložení, výška, délka           | –                                  | Označení, profese, průměry, oddělení  | Obsazení, seznam kabelů                 | Zámek                                                  |
| Zařízení TZB        | –                           | –                               | Přípojky                           | Název, řízení                         | –                                       | Zámek                                                  |
| Přístroj rozvaděče  | Duplikovat                  | Řada a pozice                   | Napájení z                         | Typ, proud, póly, moduly              | –                                       | Poznámka. V pohledu Rozvaděče                          |
| Switch v racku      | –                           | Pozice U                        | Tabulka portů pod vlastnostmi      | Porty, výška, příkon, PoE             | –                                       | Zámek. V pohledu Racky                                 |

Přístroj a switch mají stejné záhlaví, pole zatím zůstávají v původním pořadí. Rozdělí se s pohledy Rozvaděče a Síť.

## Pravidla

- Úprava rámečku platí pro všechny pozice. Jedna pozice se vybere v Parametrech rámečku a zpět vede Vybrat rámeček. Pozice ukazuje své pořadí a že výška patří rámečku.
- Jednoduchý režim má stejná pole, jen sbalené Pokročilé. Sbalená pole zůstávají na stránce, takže rozepsaná hodnota nezmizí.
- Ručně nastavené odchylky, chyby a upozornění jsou v záhlaví, i když je oddíl s nimi sbalený.
- Zamčený objekt je možné číst i ručně upravit. Zámek platí pro automatiku a hlásí se v záhlaví.
- U více prvků se hromadné úpravy nabídnou, jen když žádný není zamčený. Jinak je napsáno proč.
- Pořadí panelu: běžící nástroj, výběr, postup projektu, Ke kontrole, legenda. Vlastnosti zůstávají i pod otevřeným návrhem.
- Místnost prvku se určuje podle strany stěny (`deviceRoomIds`), stejně jako v kabeláži slaboproudu.

![Zásuvka v rámečku](UX-04a/zasuvka.png)

Ověřuje `e2e/selection-card.spec.ts`, `selectionInfo.test.ts` a `site-place.test.ts`.
