# UX-05a: jeden výběr výrobku

Výrobky se hledají a vybírají ve stejném okně, ať se otevře z katalogu prvků, z rozvaděče nebo u přístroje.

| Odkud                               | Co nabídne                | Hlavní tlačítko                                 |
| ----------------------------------- | ------------------------- | ----------------------------------------------- |
| Katalog → Všechny výrobky a ceny    | Všechny katalogy          | Vložit do výkresu                               |
| Rozvaděč → Přístroj DIN z katalogu  | Přístroje na DIN lištu    | Vložit do rozvaděče                             |
| Přístroj → Vybrat, Nahradit výrobek | Jen stejný druh přístroje | Vybrat pro FA1, Nahradit u FA1 a přehled dopadu |

## Pravidla

- Hledá se v názvu, kategorii, kódu, objednacím čísle, řadě a výrobci. Na diakritice, velikosti písmen a pořadí slov nezáleží.
- Filtry: kategorie, výrobce, druh položky, oblíbené a poslední. Každý jde zrušit zvlášť nebo všechny jedním tlačítkem. Omezení podle místa je vidět vedle nich a zrušit nejde.
- Obecný typ, výrobek a vlastní položka mají vlastní označení a vysvětlení.
- Neznámá cena je „Cena neznámá“, chybějící údaj se nevypisuje.
- Před nahrazením okno vypíše hodnoty, které se doplní, změní a zůstanou. Nahrazení je jeden krok, Zpět ho vrátí.
- Hledání, filtry, vybraná položka a místo v seznamu zůstanou pro každé místo zvlášť do zavření aplikace.
- Šipky, Page Up, Page Down, Home a End chodí seznamem, Enter použije výrobek, Escape zavře okno.
- Dlouhý seznam se vykresluje postupně. Okno se stahuje až při prvním otevření, po výpadku nabídne Zkusit znovu.
- Ceny a údaje bere ze stejného seznamu jako nástroj MCP `list_products` a výkaz.

Další katalogy na stejném okně popisuje [UX-05b](UX-05b.md).

![Výrobek pro jistič](UX-05a/jistic.png)

![Údaje na telefonu](UX-05a/telefon.png)

Ověřuje `e2e/product-picker.spec.ts`, `e2e/products.spec.ts`, `productPicker.test.ts` a `search.test.ts`.
