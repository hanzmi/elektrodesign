# UX-06b: Osvětlení – vlastnosti, zapojení a náhled

Okno Osvětlení odděluje tři druhy změn. Každý má vlastní místo a řekne, co se uloží.

| Co měním                                     | Kde                                      | Ukládá se                                      |
| -------------------------------------------- | ---------------------------------------- | ---------------------------------------------- |
| Vlastnosti světla: W, lm, úhel, délka, místo | Pravý panel nahoře                       | Ano, počítá s nimi dimenzování i výkaz         |
| Společné světlo a kabeláž úseků              | Pravý panel → Společné světlo a zapojení | Ano, až po potvrzení dopadu                    |
| Jas a poměr teplé a studené bílé             | Pod mapou → Regulace pro náhled          | Ne, po zavření platí 100 %. Uloží je jen scéna |

## Co je nové

- Výsledky, mapa a stupnice zůstávají nahoře i při posunu k regulaci. Vlastnosti mají vlastní posuv.
- U vybraného světla je výrobek a souhrn: délka × W/m = W, celkový tok, výška a úhel. Průměr říká, v jaké výšce se měří.
- U pásku je každý úsek se skutečným napájecím kanálem, například stmívač a kanály A + B, nebo „chybí“.
- Spojení i rozdělení nejdřív ukáže úseky, součet výkonu a co se stane s kabely. Zrušit nic nezmění.
- Úseky na různých kanálech dostanou upozornění: v náhledu svítí společně, ve skutečnosti ne. Okno vypíše i pásky z jiných míst na stejném kanálu a pásky, které zabírají jen část kanálů.
- Jmenovité W/m a lm/m kanálů CCT jsou ve vlastnostech, regulace obou složek v náhledu. Dřív byly smíchané v jednom rámečku.
- Výpočet zůstal stejný. Poznámka pod mapou říká, že jde o odhad a že nenahrazuje doklad o splnění normy.
- MCP: `simulate_lighting` vrací `stripGroups` se stejným stavem kanálů.

## Ověření

| Případ                                                                 | Test                 |
| ---------------------------------------------------------------------- | -------------------- |
| Dva pásky 2,5 m po 8 W/m: 40 W, dopad, spojení, vazba v souboru        | `lighting` (zádveří) |
| Jas 50 % ukáže 20 W, uložená stavba má stejné prvky, zapojení i kabely | `lighting` (zádveří) |
| Smazání úseku a Zpět vrátí i vazbu                                     | `lighting` (zádveří) |
| Teplá a studená složka zvlášť, u spojených CCT pro celou skupinu       | `lighting`           |
| Délka, směr, kóty z klávesnice, magnet 90°, tažení a změna konce       | `lighting`           |
| Společný, chybějící a různý kanál, překryv kanálů                      | `led.test.ts`        |

Zádveří je v testu zkušební místnost 4 × 3 m. Na výkresech vlastního domu jsme to nezkoušeli.

![Dopad spojení dvou úseků](UX-06b/spojeni.png)

![Regulace pro náhled na 50 %](UX-06b/nahled.png)
