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
