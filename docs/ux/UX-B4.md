# UX-B4: přejmenování ElektroDesign na Stavonaut (#206)

Nový název má vše, co čte člověk. Kde na původním názvu závisí uložená data nebo připojení, zůstal.

| Skupina                  | Kde                                                                                                 | Co se stalo        |
| ------------------------ | --------------------------------------------------------------------------------------------------- | ------------------ |
| Viditelná značka         | Lišta, první kroky, Moje stavby, karta prohlížeče, okno MCP                                         | Stavonaut (#205)   |
| Dokumenty                | Záhlaví výkresu stěn, tisk rozpočtu, údaj o původci v PDF                                           | Stavonaut          |
| Popisy MCP               | Text nástroje `preview_changes`, zobrazovaný název online i lokálního serveru, chybová zpráva       | Stavonaut          |
| Dokumentace              | README, AGENTS, PRODUCT, rozsah kontrol norem, ukázkový dům                                         | Stavonaut          |
| Oznámení změny           | Nápověda, [poznámky k vydání](../ZMENY.md)                                                          | Obsahuje oba názvy |
| Technické identifikátory | Viz níže                                                                                            | Beze změny         |
| Historické texty         | `docs/SPEC.md`, `docs/plan`, starší zprávy a snímky v `docs/ux`, `prototypes`, zadání v `CLAUDE.md` | Beze změny         |
| Uživatelská data         | Název stavby, poznámky, deník, vlastní loga a razítka                                               | Aplikace je nemění |

## Kde původní název záměrně zůstává

| Výskyt                                                                                     | Důvod                                                           |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Databáze `elektrodesign`, klíče `elektrodesign:mcp:v1:…`                                   | Jsou v nich stavby, zálohy a trvalé odkazy                      |
| Paměť souborů `elektrodesign-…`                                                            | Nová verze podle jména uklidí po staré                          |
| Jméno serveru MCP `ElektroDesign` a `elektrodesign`                                        | Klienti ho mohou mít uložené, lidé vidí nový zobrazovaný název  |
| `elektrodesign-mcp.cjs`, příkaz `codex mcp add elektrodesign`, `elektrodesign://document/` | Existující nastavení klientů a uložené odkazy                   |
| Sada vlastností `ElektroDesign` v IFC                                                      | Podle ní se vlastní údaje čtou zpět, i z dříve vydaných souborů |
| Hlavička IFC/STEP                                                                          | Obsah datových exportů se nemění                                |
| Repozitář, Worker, doména, jména balíčků, hlavička hlášení chyb                            | Změna není součástí úkolu                                       |

Nový výskyt ve zdrojovém kódu zachytí `tools/brand.test.ts`.

## Srovnání s předchozí verzí

Předchozí sestavení založilo stavbu „ElektroDesign dům“ z referenčního domu, s deníkem, fotkou a zálohou. Obě verze pak ze stejného `.edc` vydaly tytéž výstupy.

| Výstup                                               | Výsledek                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------- |
| Znovu uložené `.edc`                                 | Obsah stejný                                                     |
| XLSX soupis a rozpočet                               | Všechny listy a hodnoty stejné                                   |
| DXF, SVG, IFC                                        | Stejné, u IFC až na čas vytvoření                                |
| PDF deníku, podlaží, schémat a dokumentace rozvaděče | Stejný počet stran, texty i kresba, změnil se jen údaj o původci |
| PDF stěn (7 stran)                                   | Totéž, navíc nový název v záhlaví                                |
| Tisk rozpočtu (2 strany)                             | Liší se jen názvem v záhlaví                                     |

V témže profilu prohlížeče nová verze otevřela stavbu, obnovila zálohu z předchozí verze a ukázala deník i fotku. Trvalý odkaz MCP vytvořený předchozí verzí fungoval po výměně sestavení bez nového párování: čtení, návrh, schválení v aplikaci a vrácení, se stejným seznamem nástrojů.

| Výstup                           | Ukázka                          |
| -------------------------------- | ------------------------------- |
| Výkres stěny v barvě a černobíle | ![Stěna](UX-B4/stena.png)       |
| Tisk rozpočtu                    | ![Rozpočet](UX-B4/rozpocet.png) |

Neověřeno: export ETS referenční dům nemá, jeho kód se nezměnil. Klienti MCP třetích stran a skutečný tisk na papír.
