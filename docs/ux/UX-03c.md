# UX-03c: panely a prostor výkresu

Vlevo je vkládání a katalog, vpravo vlastnosti, postup projektu a právě probíhající akce. Dole jsou podlaží, krok šipek, měřítko a mřížka přes celou šířku okna. Vrstvy, barvy a přichytávání zůstaly v nabídce Zobrazení, 3D a Osvětlení mezi pohledy Výkresu.

| Co              | Jak                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| Sbalit, obnovit | tlačítko v hlavičce panelu, zpět proužkem s názvem u okraje                                                |
| Šířka           | tažením okraje. Klávesnicí ← a → po 16 px, Home 200 px, End 520 px, Enter nebo dvojklik 288 px             |
| Výchozí stav    | Zobrazení nebo Domů → Nastavení → Výchozí rozložení panelů                                                 |
| Úzké okno       | pod 900 px jsou panely pod výkresem, otevřený nejvýš jeden. Nic se nepřekrývá, zavírá se stejným tlačítkem |
| Paměť           | `ed.layout` v prohlížeči. V projektu není. Poškozený zápis nahradí výchozí hodnoty                         |

## Pravidla

- Uložená šířka se v menším okně jen dočasně zúží, výkresu zůstane aspoň 560 px (při šířce okna 960 px a víc). V širším okně se použije zase celá.
- Návrh zapojení, návrh tras, nastavení podlaží a hlášení otevřou pravý panel i po sbalení. Obyčejný výběr prvku ho neotevírá.
- Změna panelů nemění měřítko. Výkres zůstane na obrazovce na místě a vybraný prvek nebo stěna, které byly vidět, vidět zůstanou.
- Měřítko dole platí pro obrazovku s 96 body na palec. Pro tisk ho určuje Výkres podlaží.
- Na telefonu krok šipek není, nemá tam klávesy.

## Změřeno

Plátno se dvěma místnostmi v Chromiu, okno 1280 × 900: 704 × 712 px s oběma panely. Po sbalení obou zůstanou z panelů dva proužky po 30 px a plátno má 1220 px na šířku.

## Ověření

`layout.test.ts` a `view.test.ts` ověřují omezení šířek a viditelnost výběru. `e2e/panels-layout.spec.ts` sbalí a roztáhne panely myší i klávesnicí, obnoví stránku, přepne podlaží, vloží prvek a porovná souřadnice ukazatele (do 5 mm), a na 390, 1024 a 1280 px hlídá dostupnost ovládání a vodorovný posun stránky. Na skutečném telefonu to vyzkoušené není.

![Výkres se sbaleným pravým panelem](UX-03c/vykres-1280.png)
