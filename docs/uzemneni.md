# Uzemnění, hromosvod a ochranné pospojování

Aplikace hlídá, co je ve výkresu spojené, a porovná to s mezemi od projektanta. Potřebu hromosvodu ani jeho parametry nenavrhuje. **Hotový návrh ověřuje projektant a revizní technik.**

## Jak soustavu zakreslit

1. **Výkres → Elektro → Uzemnění** otevře pracovní plochu Základy na části Uzemnění s podklady a tlačítky pro kreslení.
2. Vodiče se kreslí jako trasa s účelem zemnič, jímací vedení, svod nebo ochranné pospojování. Zadejte materiál a výšku, zemnič má výšku zápornou. Svod mezi podlažími veďte stoupačkou.
3. Jímač, zemnicí tyč a zkušební svorku vložte na vodič nebo do 300 mm od jeho uzlu.
4. Hlavní přípojnice MET a vývody pospojování jsou prvky katalogu. K uzlu pospojování nebo zemniče se připojí také do 300 mm, stejně jako rozvaděč.

## Co se kontroluje

| Oblast            | Kontrola                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| Spojitost         | přípojnice se zemničem, vývody a hlavní rozvaděče s přípojnicí, svod s jímací soustavou a zemničem, tyče s vodičem |
| Svody             | délka, zkušební svorka, počet a rozestup proti zadané mezi                                                         |
| Rozestup          | po vnějším obvodu zemniče každé budovy, bez uzavřeného zemniče po jímacím vedení; jinak nejde určit                |
| Odpor             | naměřená hodnota proti zadané mezi                                                                                 |
| Přepěťová ochrana | se zakresleným nebo požadovaným hromosvodem upozorní na hlavní rozvaděč bez SPD, bez typu nebo bez T1              |
| Prostupy          | stejně jako u potrubí, viz [Společný model stavby](prostor.md)                                                     |
| Soupis            | metry podle účelu a materiálu, kusy tyčí a svorek; jde i do rozpočtu a exportu pod elektro                         |

Chybějící rozhodnutí, meze, zdroje a měření aplikace vypíše zvlášť. Bez zadané meze se nic neporovnává.

Příčné spoje zemniče ani propojení dvou budov ve výkopu rozestup nezkreslí, budovy se poznají podle místností. Hlavní rozvaděč je první, který má obvody nebo SPD. Elektroměrový rozvaděč, který jen napájí další, se přeskočí.

## Co se nepočítá

- Analýza rizika, třída ochrany, ochranný prostor jímačů, dostatečná vzdálenost, průřezy vodičů a odpor zemniče z rezistivity půdy.
- Svorky, podpěry, ochranné trubky a antikorozní ochrana v soupisu.
- Koordinace SPD, tu posuzuje část Ochrany a podmínky odpojení podle údajů výrobce.
- Vlastní přípojnice podružného rozvaděče, třeba v garáži. Kontroluje se jen hlavní rozvaděč.
- Druhá mez odporu, pokud projekt rozlišuje zemnič s připojeným PEN a bez něj. Zadává se jedna.
- Vodiče uzemnění se nekreslí do výkresu podlaží pro tisk ani do 3D.

## Ověření

Referenční dům 12 × 8 m s obvodovým zemničem, čtyřmi svody a přípojnicí je v `packages/electrical/src/earthing.test.ts`. Délky a rozestupy jsou ověřené ručním výpočtem.

### Porovnání s projektem

Prosinec 2026: prováděcí projekt domu s oddělenou garáží (zpráva, výkres zemniče a hromosvodu, analýza rizika). Návrh byl překreslen podle výkresu v měřítku 1 : 50 do kopie modelu.

| Údaj               | Projekt                           | Aplikace                                        |
| ------------------ | --------------------------------- | ----------------------------------------------- |
| Potřeba hromosvodu | analýza rizika, LPS III           | rozhodnutí a zdroj se zadají, třída jen v textu |
| Svody              | 4 na domě, 2 na garáži            | 6, všechny spojené a se zkušební svorkou        |
| Rozestup svodů     | mez neuvádí                       | dům 9,3 až 15,5 m, garáž 13,4 a 13,5 m          |
| Odpor zemniče      | 10 Ω, s připojeným PEN 2 Ω        | zadána mez 10 Ω, měření zatím není              |
| Přepěťová ochrana  | RP I. + II. stupeň, RG II. stupeň | u RP bez nálezu po zadání typu T1+T2            |
| Přípojnice         | MET1 u RP, MET2 u RG              | RP připojený, RG se nekontroluje                |

Porovnání odhalilo dvě chyby, obě jsou opravené: u zemniče s příčnými spoji se rozestup neurčil a prázdný elektroměrový rozvaděč se hlásil jako hlavní bez ochrany.

Délky vodičů projekt neuvádí, proto ověřené nejsou. Výšky střechy a svodů byly jen přibližné. Návrh v projektu zpracoval projektant, **samotnou kontrolu v aplikaci ale odborník neposuzoval**.
