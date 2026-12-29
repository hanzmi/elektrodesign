# UX-07b: Místní nabídky, dvojklik, zkratky a historie

## Pravidla

- **Místní nabídka.** Pravé tlačítko, Shift+F10 nebo klávesa nabídky a podržení prstu otevřou nabídku objektu nebo výběru ve výkresu, v čele rozvaděče, v racku, v tabulkách obvodů a kabelů, v zásuvkách a v topologii. Obsahuje jen akce, které pro objekt platí. Zakázaná akce řekne proč.
- **Detail.** Dvojklik i Enter spustí první položku nabídky. Ve výkresu otevře Vlastnosti a přesune do nich fokus, u rozvaděče a racku jejich pohled.
- **Mazání.** Delete, tlačítko v detailu, lišta u výběru i nabídka volají jednu operaci (`removeObjects`, pravidla v `deletionOf`). Zamčený objekt nebo skříň se zamčeným obsahem odmítne. Na skříň s přístroji se zeptá. Vše je jeden krok zpět. Rámeček se jen rozpojí. Dřív Delete zamčený prvek smazal bez upozornění.
- **Historie.** Záhlaví ukáže název kroku, čas, u hromadných úprav počet a u návrhů obsah. Jde se vrátit k libovolnému stavu a zase dopředu. Platí do zavření projektu. Posun, vrstvy, výběr a přepnutí pohledu v ní nejsou.

| Kde            | Enter                         | Escape                                   | Delete           | Ctrl+Z, Ctrl+Y                                |
| -------------- | ----------------------------- | ---------------------------------------- | ---------------- | --------------------------------------------- |
| Pole           | potvrdí hodnotu               | vrátí původní hodnotu                    | maže text        | mění jen text                                 |
| Okno           | podle zaměřeného prvku        | zavře nejvyšší okno, rozepsané se zeptá  | na výkres nesahá | s průběžným ukládáním jen změny z tohoto okna |
| Kreslení       | dokončí                       | zahodí kresbu, další stisk vypne nástroj | –                | projekt                                       |
| Výkres         | otevře detail výběru          | vypne nástroj                            | smaže výběr      | projekt                                       |
| Rozvaděč, rack | vybere, podruhé otevře detail | –                                        | smaže přístroj   | projekt                                       |

Přehled zkratek je v Nápovědě na kartě Klávesové zkratky. MCP má čtecí nástroj `list_history`, vrací názvy kroků bez hodnot. Vracení změn přes MCP zůstává jen u posledního schváleného návrhu.

Nový příkaz potřebuje název v `history.command` (`cs.json`), jinak test neprojde.

## Ověření

| Případ                                                                               | Test                              |
| ------------------------------------------------------------------------------------ | --------------------------------- |
| Světlo, číslice v poli, zavřené okno, smazání na plátně, Zpět a Znovu proti historii | `object-menu`                     |
| Pravé tlačítko nad výběrem více prvků, jeden krok, návrat o víc kroků                | `object-menu`                     |
| Nabídka a detail bez myši, návrat fokusu                                             | `object-menu`                     |
| Dvojklik, zámek u Delete, tlačítka i nabídky                                         | `object-menu`, `deletion.test.ts` |
| Escape při kreslení trasy                                                            | `object-menu`                     |
| Escape ve vnořeném dialogu                                                           | `windows`, `quick-search`         |
| Podržení prstu (emulovaný dotyk)                                                     | `object-menu`                     |
| Názvy všech příkazů, pohled neplní historii                                          | `historyText.test.ts`             |
| Historie přes MCP bez hodnot                                                         | `mcpSession.test.ts`              |

Na skutečném telefonu, tabletu a na macOS ověřeno není.

![Nabídka výběru](UX-07b/nabidka.png)
![Historie změn](UX-07b/historie.png)
![Přehled zkratek](UX-07b/zkratky.png)
