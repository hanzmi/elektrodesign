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

Tabulka po řadách ukazuje celé kusy, dořezy, objem zdiva a odpad bez sdílení. Součet zdiva a odpadu se rovná objemu tvárnic. Porovnání s montážním plánem výrobce čeká na jeho PDF.
