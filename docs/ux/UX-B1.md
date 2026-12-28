# UX-B1: logo Stavonaut

Stavonaut spojuje stavební přilbu a hledí astronauta. Výsledek #203. Všechny soubory jsou ve složce [`brand/`](../../brand).

| Předloha                        | Vektor                          |
| ------------------------------- | ------------------------------- |
| ![Předloha](UX-B1/predloha.png) | ![Vektor](../../brand/logo.svg) |

## Který soubor použít

| Soubor                                             | Kde                                                       |
| -------------------------------------------------- | --------------------------------------------------------- |
| `logo.svg`                                         | Světlé pozadí s dostatkem místa: lišta, úvod, dokumentace |
| `symbol.svg`                                       | Úzké místo od 32 px                                       |
| `symbol-maly.svg`                                  | 16 až 31 px. Bez tenké linky, širší drážky a větší odlesk |
| `favicon.svg`                                      | Karta prohlížeče, světlá i tmavá                          |
| `logo-tmave-pozadi.svg`, `symbol-tmave-pozadi.svg` | Tmavé pozadí. Hledí drží světlý obrys, nápis je bílý      |
| `logo-jednobarevne.svg`, `symbol-jednobarevne.svg` | Černobílý tisk a razítko. Linky a mezery jsou průhledné   |

Zdrojem je jediný soubor `stavonaut.svg`. Ostatní z něj vyrobí `pnpm brand`, ručně se neupravují. Shodu hlídá `tools/brand.test.ts`.

## Pravidla

- **Barvy:** přilba `#00B8A6`, hledí a nápis `#082D3B`, linka a odlesk `#FFFFFF`.
- **Ochranný prostor:** kolem loga aspoň výška lemu přilby, tedy sedmina výšky symbolu.
- **Nejmenší velikost:** symbol 16 px, logo s nápisem 24 px na výšku (78 px na šířku). Na papíře symbol 5 mm, logo 8 mm.
- **Úzká lišta:** když se logo s nápisem nevejde, zůstane jen symbol s názvem pro čtečku.
- Logo se neotáčí, nedeformuje, nepřebarvuje a nedostává stín. Nápis se nepíše znovu písmem, je součástí kresby.
- Bez očí a vnějších sluchátek.

## Písmo nápisu

Nunito Black 900, The Nunito Project Authors, SIL Open Font License 1.1 ([licence](../../brand/OFL-Nunito.txt)). Z porovnaných volných písem je předloze nejbližší. Nápis je převedený na křivky s užšími rozestupy, písmo se nenačítá ani nepřikládá.

## Ověření

Symbol 16, 24, 32 a 48 px ve čtyřnásobném zvětšení, nahoře světlé, dole tmavé pozadí:

![Velikosti](UX-B1/velikosti.png)

Zkouška v současné liště při 200 %. Do aplikace logo nasadí #205:

![Lišta](UX-B1/lista.png)

Všechny varianty na světlé, šedé, petrolejové a tmavé ploše:

![Porovnání](UX-B1/porovnani.png)
