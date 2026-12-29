# Uzemnění, hromosvod a ochranné pospojování

Aplikace hlídá, co je ve výkresu spojené, a porovná to s mezemi od projektanta. Potřebu hromosvodu ani jeho parametry nenavrhuje. **Hotový návrh ověřuje projektant a revizní technik.**

## Jak soustavu zakreslit

1. **Výkres → Elektro → Uzemnění** otevře okno s podklady a tlačítky pro kreslení.
2. Vodiče se kreslí jako trasa s účelem zemnič, jímací vedení, svod nebo ochranné pospojování. Zadejte materiál a výšku, zemnič má výšku zápornou. Svod mezi podlažími veďte stoupačkou.
3. Jímač, zemnicí tyč a zkušební svorku vložte na vodič nebo do 300 mm od jeho uzlu.
4. Hlavní přípojnice MET a vývody pospojování jsou prvky katalogu. K uzlu pospojování nebo zemniče se připojí také do 300 mm, stejně jako rozvaděč.

## Co se kontroluje

| Oblast            | Kontrola                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| Spojitost         | přípojnice se zemničem, vývody a hlavní rozvaděče s přípojnicí, svod s jímací soustavou a zemničem, tyče s vodičem |
| Svody             | délka, zkušební svorka, počet a rozestup proti zadané mezi                                                         |
| Rozestup          | po uzavřeném obvodovém zemniči, bez něj po uzavřeném jímacím vedení; jinak nejde určit                             |
| Odpor             | naměřená hodnota proti zadané mezi                                                                                 |
| Přepěťová ochrana | se zakresleným nebo požadovaným hromosvodem upozorní na hlavní rozvaděč bez SPD, bez typu nebo bez T1              |
| Prostupy          | stejně jako u potrubí, viz [Společný model stavby](prostor.md)                                                     |
| Soupis            | metry podle účelu a materiálu, kusy tyčí a svorek; jde i do rozpočtu a exportu pod elektro                         |

Chybějící rozhodnutí, meze, zdroje a měření okno vypíše zvlášť. Bez zadané meze se nic neporovnává.

## Co se nepočítá

- Analýza rizika, třída ochrany, ochranný prostor jímačů, dostatečná vzdálenost, průřezy vodičů a odpor zemniče z rezistivity půdy.
- Svorky, podpěry, ochranné trubky a antikorozní ochrana v soupisu.
- Koordinace SPD, tu posuzuje část Ochrany a podmínky odpojení podle údajů výrobce.
- Vodiče uzemnění se nekreslí do výkresu podlaží pro tisk ani do 3D.

## Ověření

Referenční dům 12 × 8 m s obvodovým zemničem, čtyřmi svody a přípojnicí je v `packages/electrical/src/earthing.test.ts`. Délky a rozestupy jsou ověřené ručním výpočtem. **Odborné posouzení návrhu zatím chybí.**
