# UX-03a · Oblasti, pohledy a nástroje

Úkol #136, mapa z [UX-01b.md](UX-01b.md). Kód: `apps/web/src/Ribbon.tsx`, `App.tsx`, `ui/bars.css`.

| Řádek    | Výška | Obsah                                                                         |
| -------- | ----- | ----------------------------------------------------------------------------- |
| Stavba   | 44 px | název, stav uložení, Zpět, Vpřed, Kontroly, Nápověda, hlášení chyby           |
| Oblast   | 38 px | Domů, Výkres, Zapojení, Rozvaděče, Síť, Rozpočet, Realizace a pohledy oblasti |
| Nástroje | 38 px | jen nástroje otevřeného pohledu; v Síti řádek není, protože žádné nemá        |

- Oblast má plné pozadí, pohled podtržení, zapnutý nástroj rámeček.
- Nabídku Více nahradilo Domů → Nastavení, viz [UX-03b.md](UX-03b.md). **Zobrazení** ve Výkresu: vedení, barvy, vrstvy, profese, mřížka.
- Oblast si pamatuje poslední pohled. Domů nechá pracovní plochu pod sebou a ukončí zapnutý nástroj.
- Odchod z Výkresu od nepoužitého návrhu zapojení nebo tras se zeptá, zda návrh zahodit.
- Vedle druhů stěn, otvorů a tras mají ostatní nástroje na šířce do 1700 px jen ikonu s nápovědou.
- Přístroje rozvaděče jsou vlevo, vlastnosti přístroje a skříně vpravo.

## Co ještě mapě chybí

Rozpočet a Realizace otevírají dosavadní okno; po zavření jste tam, kde předtím. Vlastní pohledy dostanou
v dalších úkolech redesignu, stejně jako Obvody, Ethernet a Nastavení.

## Měření

`e2e/navigation.spec.ts` měří všechny oblasti s dlouhým názvem stavby a 1 284 nálezy: lišty mají nejvýš
120 px a žádná řada nepřetéká. Plocha prázdného výkresu s oběma panely:

| Okno        | Dříve      | Teď                    |
| ----------- | ---------- | ---------------------- |
| 1280 × 900  | 710 × 626  | 710 × 716 (44 % okna)  |
| 1920 × 1080 | 1350 × 806 | 1350 × 896 (58 % okna) |

Na šířce do 760 px se řádky smějí zalomit, aby žádná volba nezmizela.

![Výkres](UX-03a/vykres-1280.png)

![Rozvaděč](UX-03a/rozvadec-1280.png)
