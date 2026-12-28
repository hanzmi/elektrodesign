# Hraniční případy ochran k ověření odborníkem

**Stav: odborně neposouzeno.** Vlastník projektu 28. 12. 2026 rozhodl, že k uzavření #96 stačí výpočet v testech. Návrh proto musí vždy ověřit projektant a revizní technik. Případy spočítala aplikace a souhlasí s ručním výpočtem v testu `packages/electrical/src/protection.test.ts`. Odborník je zatím neposoudil. Společné zadání: síť TN-C-S, 230 V, kabely Cu s izolací PVC, ochranný vodič stejného průřezu.

| Č.  | Zadání                                                               | Výpočet                                | Výsledek aplikace                              | Co ověřit                                   | Posudek |
| --- | -------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------- | ------------------------------------------- | ------- |
| 1   | B16, 2,5 mm², smyčka v rozvaděči 0,4 Ω, délka přesně na mezi 131,2 m | mez 0,95 · 230 / 80 = 2,731 Ω          | vyhovuje, o metr delší nevyhovuje              | součinitel 0,95 v podmínce odpojení         |         |
| 2   | C16 bez chrániče, 80 m, 2,5 mm²                                      | 0,4 + 1,421 = 1,821 Ω, mez 1,366 Ω     | nevyhovuje                                     | násobek 10 × In                             |         |
| 3   | Jako 2, pod chráničem 30 mA                                          | Ia = 0,15 A                            | vyhovuje chráničem, s upozorněním na zkrat L–N | zda stačí upozornění, nebo má být nesplnění |         |
| 4   | Přívod C63, 50 m, 10 mm²                                             | 0,4 + 0,222 = 0,622 Ω, mez 0,347 Ω     | nelze posoudit, chybí křivka                   | odpojení přívodu do 5 s tepelnou spouští    |         |
| 5   | Měření na konci obvodu B16                                           | mez 230 / (1,5 · 80) = 1,917 Ω         | 1,91 Ω vyhovuje, 1,92 Ω nevyhovuje             | poměr 2/3                                   |         |
| 6   | Smyčka v rozvaděči 0,4 Ω změřená                                     | do výpočtu 0,6 Ω                       | přísnější výpočet                              | zda rezervu 1,5 použít i zde                |         |
| 7   | Zkrat 10 kA v RH, přívod 20 m, 10 mm² do RP                          | 0,253 / √(0,0253² + 0,0370²) = 5,64 kA | jistič 6 kA vyhovuje                           | součinitel 1,1 a kolmý součet impedancí     |         |
| 8   | Jistič 6 kA, zkrat blízko 10 kA, výrobce dokládá kombinaci 10 kA     |                                        | vyhovuje se záložní ochranou                   | přijatelnost dokladu                        |         |
| 9   | Jistič 16 A za předřazeným 16 A                                      |                                        | selektivita nevyhovuje                         | zda má jít o varování                       |         |
| 10  | SPD T2 v RP za SPD T1+T2 v RH                                        |                                        | bez dokladu výrobce nelze posoudit             | rozsah potřebných údajů                     |         |

Posudek má uvést jméno, datum, použitou edici normy a případnou opravu hodnoty v profilu pravidel.
