# UX-06e: Rozvaděče – osazení, výběr přístrojů a jištění

Rozvaděče mají vlevo nabídku přístrojů, uprostřed osazení a vpravo vlastnosti rozvaděče nebo vybraného přístroje.

## Co je nové

- **Výrobky přímo v nabídce.** Pod druhem přístroje jdou rozbalit konkrétní výrobky s výrobcem a šířkou. Hledá se podle názvu, výrobce i objednacího čísla. Klik osadí na první volné místo, přetažení na zvolené místo lišty.
- **Vlastnosti rozvaděče.** Označení, přívod z jiného rozvaděče, co rozvaděč napájí, počet řad a modulů, obsazení a nejdelší volné místo. Odkaz přívodu otevře nadřazený rozvaděč na správném jističi.
- **Rozsah a důvod.** Při tažení ukáže rámeček skutečné místo a pod výkresem stojí řada, moduly a koho přístroj posune. Nepřípustné místo je červené a má důvod: plná řada, konec řady nebo zamčený přístroj. Stejný důvod vrátí i příkaz.
- **Bez myši.** Přístroj v čelním pohledu jde vybrat klávesou Tab a posunout šipkami. Umístění ve vlastnostech nabízí řadu a modul a výsledek řekne předem.
- **Souvislosti.** U přístroje je vidět, za čím je, co je za ním, jeho svorky, obvody a napájené rozvaděče. Odkazy vedou do schématu, obvodů, ochran, kabelů a výkresu. Související přístroje jsou zvýrazněné v čelním pohledu, ve schématu i v obvodech a výběr při přepnutí zůstane.
- MCP: nový nástroj `panel_overview`. Osazení dál mění `preview_edit` (`panelDevice.add`, `panelDevice.move`, `panel.update`, `panel.feed`).

Domů, Kontroly, exporty schémat a dokumentace i volba rozsahu se nemění.

## Ověření

| Případ                                                                              | Test                     |
| ----------------------------------------------------------------------------------- | ------------------------ |
| Jistič klikem, aktor přetažením, plná řada, konec řady, přesun a zpět               | `panel-place`            |
| Osazení a přesun jen klávesnicí                                                     | `panel-place`            |
| R2 přejmenovaný na RG, přívod z RP, souvislosti, schéma po uložení a načtení `.edc` | `panel-place`            |
| Náhled a příkaz dají stejný výsledek i důvod                                        | `panel/commands.test.ts` |
| Export z detailu a z Domů je stejný a má předvybraný rozvaděč                       | `home`                   |
| MCP bez DOM: obsazení, souvislosti a důvod odmítnutí                                | `mcpComposite.test.ts`   |

Zkoušeno na smyšlených projektech, ne na telefonu.

![Konkrétní výrobek v nabídce](UX-06e/vyrobek.png)

![Plná řada](UX-06e/odmitnuto.png)

![Souvislosti jističe, který napájí jiný rozvaděč](UX-06e/souvislosti.png)

![Vlastnosti rozvaděče po načtení .edc](UX-06e/rozvadec.png)
