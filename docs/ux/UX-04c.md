# UX-04c: kontroly s přechodem k nápravě a návratem

Tlačítko Kontroly v horní liště ukazuje zvlášť chyby a upozornění. Rady do čísla nepatří. Každý objekt s nálezem se počítá zvlášť, i když je v seznamu sbalený do skupiny.

| Místo nápravy     | Co přechod otevře                                                                   |
| ----------------- | ----------------------------------------------------------------------------------- |
| Výkres            | Podlaží, objekt uprostřed výkresu a pole k opravě, u vazeb a obvodů okno Připojit k |
| Kabely            | Řádek kabelu v seznamu                                                              |
| Rozvaděče         | Přístroj v čelním pohledu, obvod v tabulce, nebo Ochrany                            |
| KNX               | Řádek adresy nebo zařízení na linii                                                 |
| Pravidla projektu | Pravidlo v přehledu norem, kterému chybí hodnota                                    |

## Pravidla

- Všechny nálezy počítá jedna funkce `projectFindings`. Používají ji Kontroly i nástroj MCP `validate_project`, proto se počty shodují.
- Seznam jde filtrovat podle závažnosti a podle místa nápravy. Stejný nález u více objektů je jedna skupina, po rozbalení má každý objekt svůj řádek s označením, místností a obvodem.
- Po přechodu se seznam zavře a nad pohledem je lišta: pořadí nálezu, předchozí, další a návrat. Po opravě napíše Vyřešeno a Další nález pokračuje tím, který byl v seznamu za ním.
- Návrat ukáže seznam se stejným filtrem, rozbalenými skupinami a na stejném místě.
- Nález objektu, který už v projektu není, nic nevybere a aplikace to napíše.
- Procházení projekt nemění. Zpět v záhlaví dál vrací jen změny projektu.

![Seznam kontrol](UX-04c/seznam.png)

![Nález v rozvaděči](UX-04c/rozvadec.png)

Ověřuje `e2e/findings.spec.ts` a `findingNav.test.ts`.
