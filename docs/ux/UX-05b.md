# UX-05b: jedno okno pro všechny katalogy

Okno z [UX-05a](UX-05a.md) slouží všem oborům. Staré rozbalovací seznamy výrobků v rozvaděči, racku, Osvětlení a kladečském plánu jsou pryč.

## Prověřené katalogy

| Obor                 | Vložení                              | Změna výrobku                              | Co okno hlídá                                                       | Test                                            |
| -------------------- | ------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------- | ----------------------------------------------- |
| Elektroprvky         | Katalog → Vložit do výkresu          | Vlastnosti → Změnit výrobek                | Stejný druh, montáž, počet míst v rámečku, zapojení                 | `product-swap`, `device-swap.test.ts`           |
| KNX tlačítka         | Katalog → Vložit do výkresu          | Vlastnosti → Změnit výrobek                | Navíc počet kláves použitých v ovládání                             | `product-swap`, `device-swap.test.ts`           |
| Přístroje DIN        | Rozvaděč → Přístroj DIN z katalogu   | Přístroj → Nahradit výrobek                | Stejný druh, dopad na jmenovité hodnoty                             | `product-picker`, `products`                    |
| Příslušenství skříně | Rozvaděč → Přidat příslušenství      | Odebrat a přidat jiné                      | Dvojí přidání stejného kusu                                         | `panel-view`                                    |
| Kabely dat a TV      | Síť → Z katalogu                     | Stejné tlačítko                            | Druh kabelu; vlastní text jde psát dál                              | `product-swap`, `rack`                          |
| LED pásky            | Katalog → Vložit do výkresu          | Vlastnosti a Osvětlení → Vybrat jiný pásek | Rozsah, napětí, přesunuté kanály a odpojené prvky v dalším kroku    | `led`, `lighting`, `strip-swap.test.ts`         |
| Přístroje racku      | Síť → Model z katalogu               | Přístroj → Nahradit výrobek                | Druh, volné místo, zapojené porty, zásuvky RJ45 a SFP, pozice disků | `product-swap`, `rack`, `rack-commands.test.ts` |
| Zdivo                | Kladečský plán → Tvárnice z katalogu | Stejné tlačítko                            | U PORFIX AKU nastaví svislou spáru 2 mm a posun 125 mm              | `masonry`                                       |

Silové, sběrnicové a signální kabely katalog neobsahuje. Jejich typ se dál zapisuje textem a výchozí bere z prvku.

## Pravidla změny

- Změna výrobku nemění polohu, označení, zapojení, trasy ani hodnoty zadané ručně. Okno je vypíše předem.
- Výrobek, který nevyhoví, jde prohlédnout, ale ne použít. Důvod je pod tlačítkem.
- Zavření okna nic nezmění. Změna je jeden krok a Zpět ji vrátí.
- Zamčený prvek, přístroj ani rozvaděč výrobek nezmění.
- Údaj, který výrobek neuvádí, je „neuvedeno“, ne nula.
- MCP: výměnu navrhne `preview_replace_product`, LED pásek `preview_strip_swap`. Obojí čeká na schválení.

## Odkud je cena

1. Vlastní cena projektu v rozpočtu má přednost. Je vázaná na kód výrobku, po změně výrobku se na nový nepřenese a po návratu zase platí.
2. Bez ní platí cena položky katalogu: vlastní položky projektu, osobní knihovny nebo vestavěné položky. Tu ukazuje okno výběru.
3. Nabídky a faktury mají ceny uložené samy v sobě. Změna katalogu ani výrobku je nepřepíše.

Dva typy pásku jsou ve výkazu samostatně, každý s vlastní délkou a cenou.

![Výměna zásuvky](UX-05b/zasuvka.png)

![Výrobek, který nevyhoví](UX-05b/odmitnuti.png)

![Model přístroje v racku](UX-05b/rack.png)
