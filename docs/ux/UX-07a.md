# UX-07a: Rychlé hledání a oblíbené

Tlačítko Hledat v horní liště nebo Ctrl+K (na macOS ⌘K) najde funkci i objekt v otevřeném projektu.

## Co je nové

- **Funkce.** Hledají se podle názvu, oblasti i podle dřívějších a běžných slov, například „kabelová tabulka" nebo „jistič". Enter udělá totéž co tlačítko v liště. Co není v jednoduchém režimu nebo potřebuje podlaží, je vidět i s důvodem a nespustí se.
- **Objekty.** Místnosti, rozvaděče a jejich přístroje, racky, prvky, kabely, zařízení TZB a skupinové adresy podle názvu, označení, místnosti, podlaží nebo ID. Stěny a otvory jen podle ID. Výsledek ukazuje druh, podlaží a místnost, stejně popsané objekty odliší konec ID.
- **Přechod a návrat.** Objekt se vybere a ukáže ve svém pohledu. Hledání nic v projektu nemění. Skrytou skupinu ve výkresu zapne a „Zpět na předchozí místo" vrátí pohled, podlaží, výběr, filtr i výřez.
- **Klávesnice.** Šipky, Enter, Escape, hledání bez diakritiky. Po zavření se fokus vrátí. Otevřené okno má před Ctrl+K přednost.
- **Oblíbené.** Funkci jde připnout do horní lišty, seřadit a odebrat. Co se nevejde, je v nabídce „…", lišta se nezvětší. Volba je jen v tomto prohlížeči, do projektu se neukládá.

Deník, doklady a výdaje se nehledají, jsou soukromé. Jiné stavby v prohlížeči také ne. MCP má stejné hledání objektů v nástroji `find_objects`.

Seznam funkcí je na jednom místě v `apps/web/src/functions.ts`. Nová funkce v liště se přidá i tam, slova pro hledání jsou v překladech pod `search.words`.

## Ověření

| Případ                                                                                   | Test                                     |
| ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| „osvetleni", „navrhnout trasy", dřívější název, obvod FA2, dvě Ložnice na dvou podlažích | `quick-search`                           |
| Přesný cíl a návrat do pohledu, ze kterého se hledalo                                    | `quick-search`, `navigate.test.ts`       |
| Prázdný výsledek, Escape a fokus, zamčený prvek, data jiného projektu                    | `quick-search`                           |
| Připnutí, pořadí, obnovení stránky, odebrání, šířka 1000 a 390                           | `quick-search`, `functions.test.ts`      |
| Jednoduchý režim                                                                         | `quick-search`, `functions.test.ts`      |
| 3 000 prvků v prohlížeči do 500 ms, 5 000 prvků v jádru do 100 ms                        | `quick-search`, `project-search.test.ts` |
| `find_objects` bez dat z deníku                                                          | `mcpEdit.test.ts`                        |

Na vývojovém počítači trvala odezva ve 3 000 prvcích kolem 10 až 20 ms. Na skutečném telefonu a na macOS ověřeno není.

![Hledání funkce](UX-07a/osvetleni.png)
![Dvě stejně pojmenované místnosti](UX-07a/loznice.png)
![Úprava oblíbených](UX-07a/pripnout.png)
![Šířka 390](UX-07a/telefon.png)
