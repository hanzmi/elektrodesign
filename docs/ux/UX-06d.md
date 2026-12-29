# UX-06d: KNX – sběrnice, adresy, tlačítka a export

Zapojení → KNX ukazuje linie a pod nimi účastníky: nejdřív přístroje v rozvaděči, pak prvky v pořadí na kabelu. Přístroje bez linie jsou zvlášť. Kliknutí účastníka rozbalí.

## Co je nové

- **Poloha a adresa.** Linie a číslo účastníka jdou změnit u přístroje, pořadí na kabelu šipkami. Pořadí fyzickou adresu nemění. Obsazenou adresu aplikace odmítne a řekne kterou.
- **Povely tlačítka.** Každý řádek má pozici a stisk, povel, ovládaný prvek a kanál aktoru, adresu povelu, adresu stavu a větu, co se stane. U přepnutí popíše obě možnosti podle toho, jestli světlo svítí. Bez adresy stavu upozorní, že první stisk nemusí nic udělat.
- **Výstupy aktoru, vstupy a PIR** ukazují připojené prvky, kdo je ovládá a jejich adresy. Odkazy vedou na druhý přístroj, do výkresu a zpět.
- **Chyba u přístroje.** Chybějící klávesa, cíl, adresa nebo stav, nepodporovaný povel a nálezy z Kontrol jsou v řádku účastníka i s opravou.
- Nabídka povelů obsahuje jen to, co cíl umí. Platí to i v okně Připojit k, úprava povelu je v obou místech stejná.
- Sběrnici dál propojuje ručně okno Připojit k (Zapojit ve výkresu) i automaticky Navrhnout zapojení a Navrhnout adresy a vazby.
- MCP: nový nástroj `knx_participants`. `export_ets` a `ets_csv` dávají stejný soubor jako aplikace; dřív se lišily názvy skupin a u `export_ets` chyběl popis stisků vícekanálových pásků a poznámka k ověření.

## Co se do ETS přenese

| Přenese soubor                                           | Zadá se v ETS ručně                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------- |
| Skupinové adresy, jejich názvy, hlavní a střední skupiny | Přístroje (výrobky), linie a fyzické adresy                      |
| Datové typy                                              | Vazby na komunikační objekty                                     |
| Popis: která klávesa adresu posílá                       | Funkce tlačítek, parametry, hodnoty scén, zpoždění, časové plány |

Ruční část vypíše Co nastavit v ETS. Aplikace to samé popisuje u tlačítek exportu a počítá adresy ve špatném tvaru, bez datového typu a povely bez adresy.

## Ověření

| Případ                                                                          | Test                          |
| ------------------------------------------------------------------------------- | ----------------------------- |
| Šestinásobné tlačítko: 1 přepíná světlo, 4 žaluzie; kanály po uložení a načtení | `knx`, `participants.test.ts` |
| Ruční pořadí PIR a tlačítka, obsazená fyzická i skupinová adresa                | `knx`, `participants.test.ts` |
| CSV i XML z Domů a z KNX jsou shodné                                            | `knx`                         |
| Přepnutí se stavem a bez něj, žaluzie přepnutí nenabízí                         | `knx`, `participants.test.ts` |
| Přístroj mimo linii: výběr linie nebo zapojení ve výkresu                       | `knx`                         |
| MCP bez DOM dává stejné věty a stejný soubor                                    | `knxParticipants.test.ts`     |

Zkoušeno na jedné místnosti a na smyšleném domě z `fixtures/knx`. Import souboru do skutečného ETS jsme nezkoušeli.

![Povely šestinásobného tlačítka](UX-06d/tlacitko.png)

![Tlačítko bez vazby](UX-06d/bez-povelu.png)

![Výstup aktoru a kdo ho ovládá](UX-06d/aktor.png)

![Ruční pořadí a obsazená adresa](UX-06d/kolize.png)

![Stejný export v Domů](UX-06d/export.png)
