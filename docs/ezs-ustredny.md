# Rozdíly ústředen EZS: JABLOTRON, Ajax, SATEL

Údaje jsou z listů a stránek výrobců přečtených 28. 12. 2026. Kde výrobce hodnotu na dané stránce
neuvádí, je „neuvedeno“. Před návrhem ověřte aktuální list a instalační manuál.

| Vlastnost                       | JABLOTRON JA-103K                       | JABLOTRON JA-107KR                        | Ajax Superior Hub Hybrid 2                | SATEL INTEGRA 32                              | SATEL INTEGRA 128                             |
| ------------------------------- | --------------------------------------- | ----------------------------------------- | ----------------------------------------- | --------------------------------------------- | --------------------------------------------- |
| Prvků / zón nejvýš              | 50 prvků                                | 230 prvků, z toho 120 bezdrátových        | 250 prvků                                 | 8 až 32 zón                                   | 16 až 128 zón                                 |
| Podsystémy                      | 8 sekcí                                 | 15 sekcí                                  | 25 skupin                                 | 16 podsystémů, 4 objekty                      | 32 podsystémů, 8 objektů                      |
| Připojení prvků                 | sběrnice (1 svorkovnice), rádio modulem | sběrnice (2 svorkovnice), rádio vestavěné | 8 linek Fibra, rádio Jeweller             | zóny na desce, sběrnice klávesnic a expandérů | zóny na desce, sběrnice klávesnic a expandérů |
| Topologie sběrnice              | neuvedeno                               | neuvedeno                                 | paprsek, kruh, strom                      | neuvedeno                                     | neuvedeno                                     |
| Vlastní odběr                   | 90 mA s LAN, 60 mA bez LAN              | 105 mA s LAN, 70 mA bez LAN               | v klidu do 102 mA, bez Ethernetu do 61 mA | neuvedeno                                     | neuvedeno                                     |
| Trvalý proud pro prvky          | 1000 mA                                 | 2000 mA                                   | výstup nejvýš 0,53 A, linky 14,4 W        | zdroj 1,2 A                                   | zdroj 3 A                                     |
| Doporučená baterie              | 12 V / 2,6 Ah                           | 12 V / 18 Ah                              | 7 Ah                                      | neuvedeno                                     | neuvedeno                                     |
| Proud pro prvky při záloze 12 h | 86 mA (LAN, bez GSM)                    | 1100 mA (LAN, bez GSM)                    | neuvedeno                                 | neuvedeno                                     | neuvedeno                                     |

## Co z toho plyne pro projekt

- **Vstupy nebo sběrnice.** INTEGRA počítá zóny jako vstupy desky a expandérů, čidla se zapojují do hvězdy. U JABLOTRONU
  a Ajaxu má prvek na sběrnici vlastní adresu a vstup ústředny nezabírá. V programu proto u nich volte zapojení
  „sběrnice“, u INTEGRY „hvězda na vstup“.
- **Podsystém** se u JABLOTRONU jmenuje sekce, u Ajaxu skupina. Program používá jeden pojem.
- **Kruh a strom** linky Fibra program neumí. Sběrnici kreslí jako řetěz.
- **Baterie.** JA-103K má s LAN na 12 h k dispozici 86 mA. S vlastními 90 mA je to 2,11 Ah z 2,6 Ah, tedy 81 %. U JA-107KR
  vychází 14,46 Ah z 18 Ah, tedy 80 %. Výrobce tedy s celou jmenovitou kapacitou nepočítá. Program proto bez zadaného
  využitelného podílu stav baterie nepotvrdí. Hodnotu nepředvyplňuje, 80 % je jen odvozené z těchto dvou listů.
- **Doba zálohy** podle stupně zabezpečení je v normě. Program ji nemá předvyplněnou, zadává ji projektant.

## Zdroje

- JABLOTRON JA-103K: <https://portal.jablotron.com/product-pdf/337>
- JABLOTRON JA-107KR: <https://portal.jablotron.com/product-pdf/336>
- Ajax: <https://ajax.systems/products/specs/superior-hub-hybrid-2/>
- SATEL INTEGRA 32: <https://www.satel.pl/en/produktid/15>
- SATEL INTEGRA 128: <https://www.satel.pl/en/produktid/17>
