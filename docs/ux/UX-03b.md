# UX-03b: Domů

Domů je stránka v pracovní ploše, ne okno. Je stejná v jednoduchém i úplném režimu a otevřený pohled pod ní zůstává.

| Část        | Co tam je                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------ |
| Moje stavby | nová stavba, průvodce, přehled staveb, zálohy s obnovou, uložení a otevření souboru .edc   |
| Importy     | půdorys, popisky obvodů, rozvaděč, katalog CSV, IFC, odkaz na porovnání s ETS              |
| Exporty     | projekt, soupis, podlaží, rozvaděče, kabely, KNX, rack, IFC, odkaz na Rozpočet a Realizaci |
| Nastavení   | rozsah aplikace, stav a správa připojení MCP                                               |

## Pravidla

- **Tři místa uložení** mají vlastní řádek: průběžné uložení v prohlížeči, zálohy v prohlížeči a soubor na disku. Před otevřením jiné stavby se uloží poslední změna. Když to nejde, stavba se nepřepne a důvod je vidět.
- **Jeden export, jeden kód.** Tlačítka v Kabelech, KNX, Racku, u rozvaděče a v Domů jsou tytéž komponenty.
- **Rozsah** se volí u položky: celý projekt nebo jeden rozvaděč, u výkresu podlaží. Exporty rozvaděče z oblasti Rozvaděče předvyberou ten otevřený. Otevření Domů z hlavní lišty začíná celým projektem.
- **Nedostupný export** říká, co chybí.
- Převzatý import ukáže výsledek, po zrušení zůstane otevřené Domů.
- Klávesy výkresu v Domů neplatí, takže Delete pod ním nic nesmaže. Zpět a Vpřed platí.
- Klient MCP s ovládáním editoru vidí Domů bez přehledu staveb a záloh. Stav připojení ukazuje Nastavení i tlačítko vpravo dole.

## Ověření

`e2e/home.spec.ts`: shodné schéma SVG z detailu rozvaděče a z Domů, předvolba, chybný soubor .edc, jednoduchý režim, šířky 390 a 1024 px bez vodorovného posunu. `project-file.spec.ts` ověřuje cestu .edc tam a zpět, `backups.spec.ts` obnovu zálohy vedle původní stavby. Testováno v Chromiu, ne na skutečném telefonu.

![Exporty s vybraným rozvaděčem](UX-03b/exporty-1280.png)
