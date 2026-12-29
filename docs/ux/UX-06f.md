# UX-06f: Síť – rack, porty, PoE a koncová zařízení

Pohled Rack a porty začíná přehledem sítě a pokračuje racky, zásuvkami, propojením, VLAN a pokrytím Wi-Fi. EZS zůstává vedle jako druhý pohled oblasti Síť.

## Co je nové

- **Přehled.** Počty slaboproudých prvků podle druhu, obsazení racků v U, zapojené porty prvků, volné porty switchů a odkazy na části pohledu.
- **Rack.** Nadpis ukáže velikost a volno, pod ním jsou volné pozice. Pozice přístroje je výběr, ve kterém je u obsazených míst napsané, kdo je zabírá. Zmenšení racku řekne, který přístroj se nevejde, a nic nezmění. Do plného racku přidat nejde a stojí u toho důvod.
- **Porty switche.** Číslo, co port umí podle výrobce (konektor včetně SFP, rychlost, PoE), jak je nastavený, kam vede a přes který patch panel. Nastavení nad možnosti portu se uloží, ale řádek to vypíše. Bez vybraného modelu tabulka schopnosti neodhaduje.
- **Volný a nevhodný port.** Volný port řekne, k čemu se hodí. Při přepojení jsou vidět i nedostupné porty s důvodem: obsazeno kým, SFP, bez PoE.
- **Zásuvky a prvky.** Nový seznam má u každého portu místnost, kabel, patch panel, switch a stav zapojení. Hledá se podle prvku, místnosti i portu, filtr umí nezapojené a s nálezem.
- **Cesta tam a zpět.** Ze zásuvky ve výkresu vede odkaz na její port, z portu zpět na zásuvku. Vybraný port je označený v tabulce, v seznamu i v čelním pohledu. Výběr a filtr vydrží i odchod do výkresu nebo do kabelů.
- MCP: `list_ports` vrací i schopnost portu podle modelu a v čem ji nastavení překračuje, `list_racks` volné pozice a nejdelší volné místo. Příkazy odmítají se stejnou větou jako aplikace.

## Ověření

| Případ                                                                           | Test                              |
| -------------------------------------------------------------------------------- | --------------------------------- |
| UniFi switch, dva porty s jinou rychlostí a PoE, optický port, uložení a načtení | `network-path`                    |
| Od zásuvky ke switchi, do výkresu a zpět, filtr a výběr zůstanou                 | `network-path`                    |
| Obsazený a optický port nejde vybrat a řekne proč                                | `network-path`                    |
| Menší a příliš malý rack, obsazená pozice, přístroje zůstanou                    | `network-path`                    |
| Volné úseky, schopnosti a rozdíly portů, důvody                                  | `rack-ports.test.ts`              |
| Dva racky, propojení switchů, PoE, VLAN, Wi-Fi, export dokumentace               | `rack`                            |
| MCP: porty, velikost racku, nálezy sítě                                          | `mcpEdit.test.ts`, `mcpComposite` |

Zkoušeno na smyšlených projektech, ne na telefonu ani na skutečné síti.

![Cesta od zásuvky k portu](UX-06f/cesta.png)

![Schopnost portu a nastavení nad ní](UX-06f/porty.png)

![Seznam zásuvek a prvků](UX-06f/seznam.png)

![Zmenšení racku a důvod odmítnutí](UX-06f/misto.png)
