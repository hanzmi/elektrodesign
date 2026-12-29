# UX-06g: Rozpočet a Realizace

Rozpočet drží soupis, ceny, nabídky, doklady a skutečné náklady. Realizace drží deník, postup, fotografie a dokumentaci. Obě okna na sebe odkazují a stejný údaj se upravuje jen na jednom místě.

## Co je nové

- **Hledání a filtr v soupisu.** Položky jde hledat podle názvu a kódu a zúžit na ty bez ceny nebo s ručně zadanou cenou. Filtr ukáže počet a součet zobrazených. Celkový součet, tisk a Excel dál obsahují celý rozsah a je to u filtru napsané.
- **Skutečné náklady v Rozpočtu.** Výdaje, vlastní práce a zůstatek materiálu mají svou část v Rozpočtu a upravují se jen tam. Karta Náklady v deníku ukazuje stejná čísla a vede k úpravě.
- **Odkazy.** Položka → doklady a zápisy, doklad → položky a zápisy, zápis → položka, doklad a místnost nebo stěna ve výkresu. Cíl je označený rámečkem.
- **Návrat.** Další okno se otevře nad předchozím a zavření vrátí na stejné místo. Z výkresu vede lišta Zpět do Rozpočtu nebo Zpět do Realizace, část, rozsah, filtr i položka zůstanou.
- **Rozepsané se neztratí.** Doklad, nabídka i výdaj se před zavřením okna nebo přepnutím části zeptají.
- **Domů → Exporty.** Rozpočet má výběr rozsahu a stáhne stejný XLSX jako okno Rozpočet. Deník PDF jde stáhnout přímo odtud.
- Stejný filtr používá i seznam zásuvek v Síti. Hledá i bez diakritiky.
- Tabulka portů switche má hlavičku, která zůstane vidět i při posunu.

Doklady, výdaje a deník zůstávají pro MCP soukromé a čtou se jen se zvláštním souhlasem. Budoucí funkce deníku patří dál do #57.

## Ověření

| Případ                                                                                  | Test                   |
| --------------------------------------------------------------------------------------- | ---------------------- |
| Dva různé LED pásky s vlastní cenou, filtr, mezisoučet, beze změny celku a XLSX         | `budget-site`          |
| XLSX z Domů a z Rozpočtu je bajt po bajtu stejný                                        | `budget-site`          |
| Doklad a zápis u položky právě jednou, cesta tam a zpět, po obnovení na šířce 390       | `budget-site`          |
| Rozepsaný doklad při přepnutí části a při zavření                                       | `budget-site`          |
| Jedna faktura ve dvou zápisech se do výdajů počítá jednou, úprava výdajů jen v Rozpočtu | `diary-costs`          |
| Doklady a zápisy k položce bez zdvojení                                                 | `item-records.test.ts` |

Projekt se dvěma přidanými LED pásky a třemi cenami jsme porovnali s předchozí verzí. Sešity Souhrn, Materiál, Práce a Náklady i zobrazený součet jsou shodné.

Zkoušeno na smyšlených datech a v okně velikosti telefonu, ne na skutečném telefonu ani na papíře.

![Filtr soupisu](UX-06g/filtr.png)

![Doklad a zápis u položky](UX-06g/odkazy.png)

![Odkazy ze zápisu](UX-06g/zapis.png)

![Doklady na šířce telefonu](UX-06g/telefon.png)
