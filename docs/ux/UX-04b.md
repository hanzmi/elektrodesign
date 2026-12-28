# UX-04b: z objektu do modulu a zpět

Vybraný objekt má v záhlaví odkazy na místa, která k němu patří. Klik otevře modul rovnou na správném řádku. Zpět do výkresu vrátí pohled, ze kterého se vyšlo.

| Vybráno             | Odkazy                                                               |
| ------------------- | -------------------------------------------------------------------- |
| Světlo, LED pásek   | Osvětlení místnosti s vybraným světlem, obvod, kabely, KNX           |
| Místnost            | Osvětlení místnosti                                                  |
| Stěna, otvor        | Osvětlení místnosti na každé straně. Stěna má navíc Zdivo            |
| Zásuvka a ostatní   | Obvod v rozvaděči, kabel v seznamu, KNX adresy, port switche v racku |
| Rozvaděč ve výkresu | Rozvaděč, jeho obvod a kabel                                         |
| Kabel               | Tentýž kabel v seznamu, podle druhu obvod nebo KNX                   |

Odkaz, který pro objekt neexistuje, se nevypíše.

## Pravidla

- Místnost určuje jedna funkce `roomFinder` podle polohy a strany stěny. Používá ji osvětlení, kabeláž, kontroly, tabulka obvodů i MCP.
- Světlo mimo místnost nevybere cizí místnost, aplikace se zeptá.
- Seznamy místností mají jedno pořadí (`roomChoices`): podle českého názvu, čísla přirozeně. Stejné názvy rozliší podlaží nebo pořadí. Místnost bez názvu má pořadí na podlaží.
- Zpět do výkresu vrátí podlaží, posun, měřítko, výběr, vrstvy a filtr profesí. Zpět a Vpřed v záhlaví dál vracejí jen změny projektu.
- Když objekt mezitím z projektu zmizel, vrátí se pohled bez výběru a aplikace to napíše.
- Z modulu do dalšího modulu se návrat nemění, vede pořád do výkresu.
- Navigace projekt nemění ani neukládá.

![Obvod vybrané zásuvky](UX-04b/obvod.png)

Ověřuje `e2e/related.spec.ts`, `navigate.test.ts` a `site-place.test.ts`.
