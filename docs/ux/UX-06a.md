# UX-06a: stěna, zdivo, skladby a 3D

Od vybrané stěny, otvoru i místnosti vede přímá cesta ke skladbám, ke kladečskému plánu, k řezu a do 3D. Výpočty zdiva, tras ani 3D se nezměnily.

## Kde co je

| Úkol                        | Cesta                                                                    |
| --------------------------- | ------------------------------------------------------------------------ |
| Kreslení stěn a otvorů      | Výkres → Půdorys                                                         |
| Skladba podlahy a stropu    | Nastavení podlaží, nebo z výběru → Výšky a skladby → Nastavení podlaží   |
| Odchylka jedné místnosti    | Výběr stěny, otvoru → Výšky a skladby → Upravit skladbu; výběr místnosti |
| Zdivo a kabely obou stran   | Výběr stěny → Zdivo a elektroinstalace                                   |
| Řez, kóty a hloubky         | Stejné okno → Řez a kóty                                                 |
| Poloha vybrané stěny ve 3D  | Výběr stěny → Ukázat ve 3D                                               |
| Z prvku ve 3D zpět do plánu | 3D → detail prvku → Ukázat ve výkresu                                    |

## Kladečský plán

- Nastavení je ve skupinách Napojení konců, Tvárnice, Spáry, převazba a dořezy, Překlady a věnec, Rozsah zdiva. Sbalená skupina ukáže svoje hodnoty.
- Formulář se posouvá samostatně, plán i uložení zůstávají vidět.
- U průběžné stěny pruh nahoře vypíše úseky, kterých se uložení týká, a zvýrazní vybraný. Zamčený úsek označí.
- Kolize kabelu s překladem má počet v souhrnu, červený kruh kolem prvku v plánu a text, co změnit.
- Plán zůstává jediným společným obrazem zdiva a kabelů obou stran.

## Řez

- Otevře se ve směru kladečského plánu, i když je úsek nakreslený opačně. Popisek říká, zda jde o přední, nebo druhou stranu, a kde úsek v průběžné stěně leží.
- Řez jde zvětšit přes celou obrazovku. Esc ho nejdřív zmenší, potom teprve zavře okno.

## Ověření

| Případ                                                                 | Test                              |
| ---------------------------------------------------------------------- | --------------------------------- |
| Průběžná příčka se dvěma protisměrnými úseky, na tupo, zakládací spára | `wall-work`                       |
| Překlad a řada věnce, uložení po posunu formuláře na konec             | `wall-work`                       |
| Stejné kusy, poloha prvku i kabelu po uložení a načtení `.edc`         | `wall-work`                       |
| Skladba podlaží, odchylka místnosti, 3D a návrat                       | `wall-work`, `site-place.test.ts` |
| Odlišné skladby domu a garáže, obě strany společné stěny               | `masonry`                         |
| Stavební otvor odlišný od dveří                                        | `masonry`                         |
| Kolize přívodu s překladem                                             | `wall-elevation`                  |

![Kladečský plán s formulářem posunutým na konec](UX-06a/zdivo.png)

![Řez protisměrného úseku](UX-06a/rez.png)

![Kolize přívodu s překladem](UX-06a/kolize.png)

![Skladba podlaží vedle vybrané stěny](UX-06a/skladby.png)

![Vybraná stěna ve 3D](UX-06a/3d.png)
