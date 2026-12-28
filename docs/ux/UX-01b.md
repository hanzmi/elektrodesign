# UX-01b: klikací prototyp nabídek

Prototyp k #132. Navazuje na výchozí stav v [UX-01a.md](UX-01a.md). Je to jeden soubor [`prototypes/ux-01b/index.html`](../../prototypes/ux-01b/index.html), otevře se dvojklikem v prohlížeči. Má anonymní ukázková data, nic neukládá a s aplikací není propojený.

## Navržená mapa

Mapu i názvy oblastí schválil vlastník projektu 28. 12. 2026 beze změny proti #130.

| Oblast    | Pohledy                                            |
| --------- | -------------------------------------------------- |
| Domů      | Moje stavby, Importy, Exporty, Nastavení           |
| Výkres    | Půdorys, Elektro, Osvětlení, Zdivo a instalace, 3D |
| Zapojení  | Topologie, Obvody, Kabely a trasy, KNX             |
| Rozvaděče | Čelní pohled, Přívody a jištění, Schéma            |
| Síť       | Rack a porty, Ethernet, Slaboproud                 |
| Rozpočet  | Soupis, Výrobky a ceny, Nabídky, Skutečné náklady  |
| Realizace | Deník, Průběh stavby, Dokumentace                  |

- **První řádek:** název stavby, stav uložení, Zpět, Znovu, Kontroly, Nápověda. Je stejný všude.
- **Druhý řádek:** oblast a její pohledy. Na úzké obrazovce je oblast v rozbalovací nabídce.
- **Třetí řádek:** nástroje pohledu. Po přechodu přes odkaz u výběru je vlevo návrat na předchozí místo.
- **Vlevo** co vložit, **uprostřed** práce, **vpravo** vybraný objekt a odkazy na související místa.

Odchylka od #130: odkazy u výběru mění oblast a zakládají návrat, samotná volba oblasti návrat maže.

## Propracované cesty

- zásuvka → obvod → zpět, zásuvka → jistič v rozvaděči → zpět
- LED pásek → osvětlení místnosti
- kontrola → dotčený prvek
- rozvaděč → schéma PDF
- návrh tras → použít nebo zahodit, při odchodu dotaz

Pohledy bez obsahu to samy píšou. Stavy k předvedení vybírá nabídka **Ukázat stav** dole.

## Zkouška bez navádění

1. Otevřete prototyp a zvolte **Spustit zkoušku**. Je v ní 10 úloh, správnou nabídku neprozrazují.
2. Po každé úloze jde napsat, co bylo nejasné.
3. Na konci **Kopírovat záznam** nebo **Stáhnout záznam**. Obsahuje první volbu, počet kroků, čas a místa s čekáním aspoň 5 s. Nikam se neodesílá.

## Měření

`node prototypes/ux-01b/overeni.mjs` projde úlohy nejkratší cestou při 1920 × 1080 a 1280 × 720, změří lišty i při 390 × 800 a uloží [mereni.json](prototyp/mereni.json) se snímky. **Nejde o pozorování uživatele.**

Lišty mají ve všech stavech i oknech 120 px, dnes 210 až 246 px. Stav uložení, Kontroly a Nápověda zůstaly vždy v okně.

| Úloha                      | Dnes | Prototyp |
| -------------------------- | ---- | -------- |
| Vložit dvojzásuvku         | 2    | 3        |
| Připojit zásuvku k obvodu  | 4    | 3        |
| Navrhnout a přijmout trasy | 4    | 4        |
| Z kontroly na prvek        | 2    | 2        |
| Vypnout PoE                | 3    | 2        |

Dnešní úlohy začínají ve Výkresu, prototyp v Domů, proto má vložení o krok víc. Ostatních pět úloh UX-01a neměřila. Počítá se klik i volba z nabídky.

## Výsledek zkoušky

Zkouška bez navádění neproběhla. Vlastník projektu ji 28. 12. 2026 vynechal a členění rovnou schválil: Domů, Výkres, Zapojení, Rozvaděče, Síť, Rozpočet, Realizace. Zda uživatel cesty najde sám, proto zatím nevíme; prověří to #156.

## Schválená mapa a názvy

Čeká na rozhodnutí. Do té doby se navigace v aplikaci nemění.
