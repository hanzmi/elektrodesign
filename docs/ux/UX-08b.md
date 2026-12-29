# UX-08b: Zachování funkcí, dat, MCP a výkonu

Srovnává se verze před redesignem (`572fd95`) s dnešní.

## Inventura

[Inventura](inventura.md) má u každé akce dnešní i původní cestu, test v GUI a scénář MCP. Test hlídá, že cesta začíná existující oblastí a že žádná akce nezůstala bez testu.

- Šest akcí bez testu ho dostalo v `kept-actions`: smazání zálohy, úprava podkladu, odebrání podlaží, postup projektu, meze kontrol a rychlé úpravy.
- Zrušené je jen tlačítko Nový projekt. Stejnou stavbu založí Domů → Moje stavby → Vytvořit stavbu bez názvu.

## Data a výstupy

Obě verze načetly referenční stavbu, stavbu se 301 prvky a 15 starších formátů souboru `.edc`.

| Co                                  | Výsledek                                         |
| ----------------------------------- | ------------------------------------------------ |
| Počty, vazby, kabely a jejich délky | Shodné, přibyly jen prázdné seznamy nových oborů |
| Nálezy kontrol                      | Shodné                                           |
| Soupis a ceny                       | Shodné, navíc prázdné pole objednacího čísla     |
| Skupinové adresy pro ETS (CSV, XML) | Shodné                                           |
| Uložení a nové otevření             | Obsah stejný                                     |
| Procházení všech oblastí a oken     | Uložený projekt ani historie se nezmění (test)   |

Dům KNX z `fixtures/knx` stará verze neotevře, protože je v novějším formátu. Export IFC v ní ještě nebyl. PDF, XLSX, DXF a SVG porovnalo [UX-B4](UX-B4.md) se svou předchozí verzí, tady se znovu neporovnávaly.

## Přechod ve stejném profilu

Stará verze založila stavbu, ruční zálohu a trvalý odkaz MCP. Na téže adrese ji pak nahradila nová.

- Stavba se otevřela se stejnými počty a záloha šla obnovit jako samostatná stavba.
- Odkaz MCP fungoval bez nového párování: čtení, návrh, schválení v aplikaci.
- Po další aktualizaci běžela hned nová verze a otevřela se i bez signálu. Soubory předchozí verze zůstávají pro karty, které ji mají ještě otevřenou.

## MCP

- Hned po načtení stránky, bez otevření jediného panelu, odpovědělo všech 30 čtecích nástrojů, které nemají povinný parametr. Tři z nich správně řekly, co je potřeba zadat.
- Živý worker: 19 testů. Pokrývají odmítnutí zastaralého návrhu, schválení, zamítnutí, vrácení celé dávky, omezené profese, soukromé okno a to, že si klient nic neschválí sám. Zámky a ruční prvky hlídají testy bez DOM.

## Výkon na stavbě se 301 prvky a 728 trasami

| Co                                  | Před redesignem | Dnes     |
| ----------------------------------- | --------------- | -------- |
| Start aplikace (medián z 9)         | 383 ms          | 428 ms   |
| První vykreslení                    | 320 ms          | 124 ms   |
| JavaScript při startu               | 2 534 kB        | 3 147 kB |
| Otevření stavby, nejdelší blokace   | 200 ms          | 195 ms   |
| Posouvání výkresu, nejdelší blokace | 85 ms           | 86 ms    |
| Posun prvku, nejdelší blokace       | 62 ms           | 56 ms    |
| Úprava trasy, nejdelší blokace      | 111 ms          | 112 ms   |
| Přepnutí na Rozvaděče               | 97 ms           | 99 ms    |
| Přepnutí na Kabely                  | 426 ms          | 560 ms   |
| Přepnutí na Topologii               | 11,8 s          | pod 1 s  |

Dvě věci se opravily:

- **Puštění výkresu po posunu** trvalo 165 ms. Aplikace při něm hledala prvek pod myší a vybrala ho, když tah skončil na místě, kde začal. Teď posun nic nevybere.
- **Topologie** počítala štítky celého domu pro každé tlačítko znovu. Tak to bylo i před redesignem. Teď se počítají jednou.

Skriptů při startu přibylo o 24 %. Jsou to nové funkce editoru a jejich texty. Zkoušené úpravy sestavení ušetřily nejvýš 3 % a start nezrychlily, proto zůstalo původní.

## Neověřeno

Skutečný telefon, čtečka obrazovky, macOS, nasazená aplikace, klienti MCP třetích stran, otevření v ETS a v programech pro IFC, tisk na papír a soukromý skutečný dům.
