# Výpočet osvětlení

Model je orientační pomůcka pro návrh domácnosti. Projekt osvětlení podle normy nenahrazuje.

## Co počítá

| Složka         | Jak                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| Přímé světlo   | Křivka svítivosti ze souboru IES (LM-63, typ C) nebo EULUMDAT. Bez ní kosinové rozložení podle úhlu a toku |
| Rozptylný kryt | Tok krát propustnost, rozložení kosinové (120°). Křivka se s krytem nepoužije                              |
| Nepřímé světlo | Světlo označené **Svítí ke stropu**                                                                        |
| Odrazy         | Radiozita: plochy odrážejí rozptýleně, tok zdroje se přesně zachová                                        |
| Vybavení       | Kvádr s výškou zadanou u vybavení. Bez výšky nestíní a výpočet to uvede                                    |
| Denní světlo   | Činitel denní osvětlenosti pod zataženou oblohou CIE. Okna do sousední místnosti se nepočítají             |

## Předpoklady

Výchozí odrazivost je strop 70 %, stěny 50 %, podlaha 20 %, vybavení 50 %. Propustnost oken 70 %, odrazivost terénu 20 %. Jsou to pracovní předpoklady, ne hodnoty z normy. Upraví se u místnosti (**Osvětlení → Model místnosti**, MCP `lighting` u místnosti).

Model nezná lesklé povrchy, barvu odraženého světla, okolní zástavbu, římsy, závěsy ani stárnutí svítidel.

## Rovnoměrnost, oslnění a spotřeba

- **U₀** je podíl nejmenší a průměrné osvětlenosti v ploše místnosti. Okrajové pásmo u stěn se vynechá podle zadání, výchozí je 0.
- **UGR** podle vzorce CIE 117 se počítá v síti 6 × 6 míst a ve čtyřech směrech pohledu. Výsledek je nejhorší z nich. Potřebuje zapnuté odrazy a svítící plochu ze souboru IES nebo LDT u všech rozsvícených světel. Jinak zůstane prázdný.
- **Scéna** ukládá jas světel místnosti a dobu svícení za rok. Roční spotřeba je součet příkon × hodiny. Scéna bez zadané doby se nepočítá a výpis ji uvede.
- Mezní hodnoty U₀, UGR a osvětlenosti z normy aplikace nemá, výsledek proto neoznačuje za vyhovující.

## Křivky svítivosti

Soubor vybere uživatel u svítidla. Tok a příkon se převezmou ze souboru, u absolutní fotometrie IES se tok integruje z křivky. Rovina 0° je v IES podél svítidla, v EULUMDAT napříč. Aplikace ukládá tvar EULUMDAT, C90 leží ve směru natočení svítidla.

Podporovaná není fotometrie IES typu A a B a odkaz na samostatný soubor náklonu.

## Ověření

- Přímá složka se shoduje se vzorcem pro bodový Lambertův zdroj a s křivkou téhož rozložení.
- Při odrazivosti 20, 50 a 80 % pohltí plochy celý tok zdroje, i s nábytkem.
- V krychli s odrazivostí 90 % odpovídá odražené světlo vztahu Φ / (A(1 − ρ)) do 5 %.
- Denní světlo se shoduje s nezávislou integrací přes směry oblohy do 2 %.
- Soubory IES a LDT jsou ověřené na složených vzorcích všech druhů souměrnosti, ne na souborech konkrétních výrobců.

### Porovnání s RELUX

Prosinec 2026: pokoj 3,00 × 3,84 m se dvěma LED pásky po 2 m ve výšce 2,80 m, celkem 3520 lm a udržovací činitel 0,8. Srovnávací rovina 0,75 m, okraj 0,45 m. Hlídá to test `light-relux.test.ts`.

| Veličina                      | RELUX | Aplikace | Odchylka |
| ----------------------------- | ----- | -------- | -------- |
| Průměrná osvětlenost          | 134   | 133      | −1 %     |
| Nejmenší osvětlenost          | 115   | 106      | −8 %     |
| Rovnoměrnost U₀               | 0,86  | 0,80     | −0,06    |
| Průměrná válcová, výška 1,2 m | 63    | 59       | −6 %     |

- Podklad neuvádí odrazivost ploch ani křivku svítivosti. Použité jsou výchozí předpoklady aplikace: 70/50/20 % a úhel 120°.
- Výsledek na nich závisí. Se stěnami 30 % vyjde průměr 115 lx, se stropem 80 % a stěnami 70 % vyjde 163 lx.
- Rozměry a polohy pásků jsou odečtené z obrázku, výška okna je odhad. UGR se neporovnávalo.
- Udržovací činitel aplikace nemá. V testu je zahrnutý ve světelném toku, bez něj vyjdou hodnoty o čtvrtinu vyšší než v RELUX.
