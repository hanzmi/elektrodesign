# UX-07c: Vícenásobný výběr a hromadné změny

## Pravidla

- **Rozsah výběru.** Vlastnosti ukážou počet, typy, podlaží a zvlášť pozice z rámečků. Výběr obdélníkem dál vynechá zamčené prvky, rámečky a prvky vázané na otvor, protože je skupina neumí přesunout. Tlačítko je do výběru přidá.
- **Společná hodnota.** Pole s různými hodnotami to napíše a nic nepřepíše, dokud uživatel nezadá novou.
- **Náhled.** Zadání nic nemění. Náhled ukáže počet změn, hodnoty před a po a prvky, u kterých zadání nejde použít, s důvodem.
- **Celá dávka, nebo nic.** Dokud je ve výběru nevhodný prvek, potvrdit nejde. Uživatel ho vynechá tlačítkem, nebo upraví zadání. Potvrzená dávka je jeden krok zpět.
- **Rámeček.** Výška a vedení kabelu patří celé sestavě, takže chtějí všechny její pozice. Typ zatížení a výrobek patří jednotlivé pozici.
- **Kopírování.** Přenáší montážní výšku, vedení kabelu, instalační režim, typ zatížení, vlastní svícení a na výslovnou volbu výrobek. ID, označení, poloha, zapojení a zámek ne.
- **Společný výpočet.** Editor i MCP (`preview_bulk_edit`) používají `planBulk`. MCP návrh schvaluje uživatel a po jiné změně projektu zastará. V editoru se náhled po změně projektu přepočítá a starý potvrdit nejde.

Vedení nastavené u jednotlivého kabelu má dál přednost před vedením u prvku.

## Ověření

| Případ                                                                                      | Test                        |
| ------------------------------------------------------------------------------------------- | --------------------------- |
| 15 zásuvek s rámečkem, zámkem a různou výškou: náhled, zrušení, opravená dávka, jediné Zpět | `bulk-edit`, `bulk.test.ts` |
| Kopírování vlastností přes místní nabídku                                                   | `bulk-edit`                 |
| Okenní kontakty na stropní přívod, zapojení a zbytek projektu beze změny                    | `bulk.test.ts`              |
| MCP dá stejné příkazy jako editor, odmítne zastaralý návrh a vrátí se jedním krokem         | `mcpAutomation.test.ts`     |

![Náhled dávky](UX-07c/nahled.png)
![Kopírování vlastností](UX-07c/kopie.png)
