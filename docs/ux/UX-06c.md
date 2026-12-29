# UX-06c: Zapojení – topologie, obvody, kabely a trasy

Oblast Zapojení má čtyři pohledy: Topologie, Obvody, Kabely a trasy, KNX. Ve všech jsou stejné tři kroky. Všechny pokračují ve výkresu a používají stejný postup jako záložka Elektro.

| Krok               | Co řeší                                              | Co se změní                         |
| ------------------ | ---------------------------------------------------- | ----------------------------------- |
| Navrhnout zapojení | Který prvek patří na který obvod, jistič a linii KNX | Až po Použít návrh, jeden krok Zpět |
| Navrhnout trasy    | Kudy kabely povedou, spočítá program                 | Až po Použít návrh, jeden krok Zpět |
| Nakreslit trasu    | Vlastní vedení nakreslené ručně                      | Hned, automatický návrh ho nemění   |

## Co je nové

- **Obvody** ukazují obvody všech rozvaděčů a vedou na jejich kabely, do výkresu a do rozvaděče.
- **Podrobnosti kabelu** v tabulce i u vybraného kabelu ve výkresu: konce, obvod, jištění, chránič, fáze, typ, průřez, délka s rezervami, úbytek napětí a úseky s uložením.
- Vedení má slovní označení: po trase, přímo, ručně, zamčený, chybí trasa.
- Kabelová tabulka jde filtrovat podle obvodu a vedení. Ukázat ve výkresu kabel vybere a přiblíží. Zpět na Kabely a trasy vrátí stejný filtr i řádek.
- Návrh tras uvádí rozsah, délku kabelů před a po a dotčené kabely. U překážky řekne, zda cestu uzavírá zakázaná oblast nebo zakázaný prostup, a odkáže na prvek. Když může jít o obojí, řekne obojí.
- MCP: `list_cables` vrací `path`, `preview_route_network` změnu délek a důvod chybějící trasy.

## Ověření

| Případ                                                         | Test                                |
| -------------------------------------------------------------- | ----------------------------------- |
| Zásuvka → kabel → výkres → zamknutí → zpět na stejný filtr     | `wiring`                            |
| Náhled, zahození beze změny, přijetí a jeden krok Zpět         | `wiring`, `auto-routes`             |
| Zrušení rozpracovaného výpočtu u velké stavby                  | `large-project`                     |
| Důvod překážky a skok na prvek                                 | `wiring`, `auto-route.test.ts`      |
| Dotčené kabely bez ručně vedených, po přijetí se už nic nemění | `auto-route.test.ts`                |
| Ruční, posunuté a zamčené úseky zůstanou                       | `auto-route.test.ts`, `auto-routes` |

Výstupy jsme porovnali na jedné zkušební místnosti: kabel vedený přímo podlahou, okenní kontakt u překladu, žaluziový motor na fasádě a zásuvka po trase. Kabelová tabulka, tabulka obvodů, dimenzování i příkazy návrhu jsou před změnou a po ní shodné, a to před návrhem, v náhledu i po přijetí.

Na výkresech vlastního domu jsme to nezkoušeli.

![Podrobnosti kabelu a filtr](UX-06c/kabel.png)

![Návrh tras: změna délek](UX-06c/navrh.png)

![Překážka: důvod a odkaz na místo](UX-06c/prekazka.png)
