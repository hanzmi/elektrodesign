# Zdivo: objednávka a dořezy

Kladečský plán určuje polohu každého dílu. Objednávka sčítá uložené plány celé stavby po druzích tvárnic (název a rozměr).

## Sdílení dořezů

Zapíná se u tvárnice (**Zdivo a elektroinstalace → Objednávka**). Díly ve stěně se nemění, takže převazba, rohy, ostění i minimální posun zůstávají podle plánu. Mění se jen to, z které tvárnice se díl uřízne:

- Z jedné tvárnice vzniknou nejvýš dva díly, každý má jedno původní čelo.
- Mezi díly se odečte prořez pilou.
- U čel na pero a drážku potřebují oba díly opačná čela.
- Děrovaná tvárnice PORFIX AKU smí dát jen díly z míst, která zachovají svislé dutiny. Nesmějí se krýt.
- Zbytek na výšku se znovu nepoužije.

Rozdělení hledá dobré využití, u čel na pero a drážku nemusí být nejlepší možné. Přípustné řezy ověřte u výrobce.

## Pomocný materiál

Aplikace počítá množství z geometrie plánu a údajů, které zadá uživatel. Prázdné pole se do výkazu nedostane.

| Položka             | Z čeho                                                                             |
| ------------------- | ---------------------------------------------------------------------------------- |
| Lepidlo             | objem zdiva × spotřeba                                                             |
| Zakládací malta     | objem lože pod první řadou × spotřeba                                              |
| Beton věnce         | délka × průřez bez věncovek a izolace, u U profilu × zadané jádro                  |
| U profily, věncovky | délka věnce, kusy se zaokrouhlí za celou stavbu                                    |
| Výztuž, třmínky     | počet prutů × délka s přesahy, rozteč třmínků, hmotnost z hustoty oceli 7850 kg/m³ |
| Kotvy a vruty       | konce stěn na tupo a řady                                                          |
| Kotvy izolace       | plocha izolace × počet na m²                                                       |

Dimenze výztuže, kotvení ani překlady aplikace nenavrhuje.

## Bilance

Tabulka po řadách ukazuje celé kusy, dořezy, objem zdiva a odpad bez sdílení. Součet zdiva a odpadu se rovná objemu tvárnic.

## Porovnání s nabídkou výrobce

Prosinec 2026, skutečný rodinný dům s garáží. Nabídku zpracoval výrobce PORFIX z téže projektové dokumentace. V kopii projektu byly nastavené stejné tvárnice, výšky a počty řad jako v nabídce. Uvádí se odchylka aplikace od nabídky.

| Zdivo                          | Čistá plocha | Kusy bez sdílení dořezů | Kusy se sdílením |
| ------------------------------ | ------------ | ----------------------- | ---------------- |
| Dům, obvod 300 mm, 12 řad      | +0,2 %       | +11,1 %                 | +5,3 %           |
| Dům, ztužující 200 mm, 12 řad  | −1,4 %       | +38,6 %                 | +14,0 %          |
| Dům, příčky 125 mm, 13 řad     | −0,2 %       | +14,4 %                 | +4,1 %           |
| Dům, nosné AKU 248 mm, 12 řad  | −0,2 %       | +6,7 %                  | +2,6 %           |
| Dům, příčky AKU 125 mm, 13 řad | −0,4 %       | +8,3 %                  | +1,5 %           |
| Garáž, obvod 300 mm, 8 řad     | −19,1 %      | −13,3 %                 | −17,9 %          |

- **Kusy v nabídce odpovídají čisté ploše** bez prořezu (u tvárnice 500 × 250 mm přesně 8 ks/m²). Rozdíl v kusech je proto dořez, který aplikace počítá navíc.
- **Garáž nesedí** a příčina není ověřená. Rozdíl se blíží ploše vrat, nabídka je možná neodečítá.
- **Neověřeno:** rozložení po řadách a množství odpadu, nabídka je neuvádí. Štíty, nadezdívky a sokl v projektu nejsou, proto se neporovnávaly.
