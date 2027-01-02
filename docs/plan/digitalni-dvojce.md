# Digitální dvojče domu (#342)

## Jak je to postavené

- Scéna se odvozuje z projektu: `visualScene` v `packages/geometry` leží na stejných tělesech jako
  technické 3D a řez (`sceneModel`, `sceneRoof`, `openingViews`). Bez DOM, takže ji čte i MCP.
- Tři oddělené stavy: projekt (`p.visual`, jen přes příkazy `visual.*`), uložené pohledy a porovnání
  slunce (taky v projektu, výkaz nemění) a dočasné zobrazení (`visual-state.ts`, nikam se neukládá).
- Obrazovka: Stavba → 3D → Vizualizace. Kameru sdílí s technickým 3D.

## A4 · Povrchy a materiály (#346)

- **Výrobek** je název ve výkazu, **materiál** jen vzhled. Změna materiálu množství nemění.
- Přednost: líc stěny nebo jedna střecha, pak místnost, pak typ plochy. Převzít od nadřazené vrátí
  dědění.
- Výrobek na líci se odečte z malby místnosti, takže se plocha nepočítá dvakrát. Vnější líce jsou
  nový druh povrchu Fasáda. Výrobek celé fasády jde zadat najednou, konkrétní líc má přednost.
- Čistá plocha líce nemá ostění. Pás stropní desky mezi podlažími se do fasády nepočítá.
- Textura se ukládá do souboru stavby podle obsahu (SHA-256), se zdrojem a licencí. Natočení a rozměr
  vzorku jsou v milimetrech od počátku projektu, po rozdělení stěny proto navazuje.

| Přejímka                                 | Výsledek                                          | Kde se hlídá          |
| ---------------------------------------- | ------------------------------------------------- | --------------------- |
| stěna 5 × 3 m, otvor 1,8 m², 200 Kč/m²   | 13,2 m², 2 640 Kč                                 | `visual-cost.test.ts` |
| barva beze změny výrobku, záměna výrobku | bez řádku navíc, −2 640 a +3 300 Kč               | `visual-cost.test.ts` |
| otevření offline, chybějící obrázek      | vazby a rozměr zůstanou, základní barva a hlášení | `visual3d.spec.ts`    |

## B1 · Realistický pohled (#347)

- WebGL 2 je výchozí. WebGPU je volba: před použitím se vykreslí zkušební plátno a při chybě pohled
  pokračuje přes WebGL s důvodem. **Obraz přes WebGPU jsme neviděli**, zkušební prohlížeč ho na plátno
  nedostane. Ověřený je právě návrat k WebGL.
- Úsporný režim vypne stíny a vyhlazování. Při pohybu klesne rozlišení, po zastavení se dopočítá.
- Měřeno v prohlížeči **bez grafické karty** (softwarové vykreslování), okno 920 × 505:

| Dům                | Trojúhelníky | První obraz | Snímek při pohybu | V úsporném režimu | Sítě a textury |
| ------------------ | ------------ | ----------- | ----------------- | ----------------- | -------------- |
| `twin/house.edc`   | 1 620        | 1,5 s       | 83 ms             | 50 ms             | 12 a 7         |
| `m4/reference.edc` | 768          | 1,2 s       | 83 ms             | 50 ms             | 12 a 7         |

- Deset přepnutí technického a realistického pohledu nechá stejný počet sítí i textur a stejný obraz.
- Štít pod střechou, terén a barvy bez materiálu doplňuje program, výkaz je nebere.

## B2 · Slunce (#348)

- Rovnice NOAA. Reference je nezávislý výpočet NREL SPA v knihovně pvlib 0.16.2 (1013,25 hPa, 10 °C),
  tolerance 0,03°:

| Místní čas a poloha                        | Azimut   | Výška   |
| ------------------------------------------ | -------- | ------- |
| 21. 6. 2027 12:00, 50° s. š. 14,5° v. d.   | 149,053° | 60,674° |
| 21. 12. 2026 10:00, 50° s. š. 14,5° v. d.  | 152,042° | 11,966° |
| 28. 3. 2027 18:00, 49,2° s. š. 16,6° v. d. | 260,806° | 11,951° |

- Šířku a natočení výkresu sdílí s fotovoltaikou, délka a pásmo přibyly. Bez nich je výsledek označená
  ukázka. Poloha se nikam neposílá.
- Stíny jsou obrazové, nejsou posouzením oslunění.

## B3 · Vlastní 3D modely (#349)

- Vstup je GLB, glTF s přílohami nebo ZIP. Vzdálené odkazy se nestahují, jen se vypíšou jako chybějící.
  Soubor se přeuloží do jednoho GLB a uloží podle obsahu (SHA-256), stejný model je ve stavbě jednou.
- Jednotka, osa nahoru, natočení předku a bod vložení se opravují v náhledu. Náhradní tvar má vždy
  rozměr modelu, takže chybějící soubor výkres ani kontrolu nerozbije.
- Model bez práva na předání zůstává v osobní knihovně prohlížeče. Do `.edc` ani do sdílené stavby
  se nepřibalí a program to řekne.
- Čteme vlastní čtečkou (`packages/io/src/glb.ts`) bez nové knihovny. Komprese Draco a Meshopt,
  animace a kosti podporované nejsou, soubor se odmítne nebo se to vypíše.

## B4 · Vybavení (#350)

- Kus má místnost podle polohy, výšku paty, zrcadlení, sestavu a vazby na prvky. Přesun sestavy je
  jeden krok a ID zůstávají.
- Kontrola hlásí průnik kusů, stěnu, dráhu dveří, zónu a zakrytou zásuvku. U každého nálezu je, jestli
  vychází z obrysu modelu, nebo jen z obálky. Kus bez výšky se bere až ke stropu. Nic se neposouvá samo.
- Do rozpočtu jde jen kus, který má zadaný výrobek.

## B5 · Pozemek (#351)

- Obrazovka Stavba → Pozemek. Výšky jsou vůči ±0 domu, terén se počítá jen mezi zadanými body.
- Navržený terén nahrazuje stávající uvnitř svého obrysu, stávající body drží okolí.
- Plochy se počítají v průmětu po odečtení domu, výřezů a zpevněných ploch, šikmá plocha zvlášť a jen
  když terén plochu celou pokrývá. Objem vrstev je průmět krát svislá tloušťka.

| Přejímka                                 | Výsledek                        | Kde se hlídá                          |
| ---------------------------------------- | ------------------------------- | ------------------------------------- |
| 20 židlí, model 1 m                      | jedna síť, 20 poloh, 1 000 mm   | `glb.test.ts`, `furniture.spec.ts`    |
| tři skříňky po 600 mm, kolize s dveřmi   | 1 800 mm, jeden krok, ID stejná | `equipment-check.test.ts`, stejný e2e |
| 0,5 m na 10 m, opačný směr, nulová délka | 5 %, −5 %, svislý skok          | `plot.test.ts`, `plot.spec.ts`        |
| 10 × 8 m s výřezem 2 × 3 m               | 74 m² v průmětu                 | `plot.test.ts`                        |
