# UX-08a: Přístupnost, menší obrazovky a práce bez myši

## Co se měří

Test `accessibility` otevře referenční stavbu s dlouhými českými názvy a projde všechny oblasti. Na každé obrazovce změří každý viditelný ovládací prvek.

| Velikost      | Rozměr      |
| ------------- | ----------- |
| Telefon       | 390 × 844   |
| Tablet        | 1024 × 768  |
| Notebook      | 1280 × 900  |
| Monitor       | 1920 × 1080 |
| Nízké okno    | 1280 × 520  |
| 200% zvětšení | 640 × 450   |

V režimu Všechny nástroje jde o 28 obrazovek, v jednoduchém režimu o 6. Na každé se kontroluje:

- přístupný název ovládacího prvku,
- dotyková plocha aspoň 24 × 24 px nebo odstup podle WCAG 2.2 (2.5.8),
- viditelná změna při fokusu,
- dosažitelnost: prvek jde posunout do záběru a nic ho nezakrývá,
- kontrast textu podle WCAG 2.2 AA,
- posun do stran jen uvnitř tabulky, výkresu nebo lišty nástrojů.

Samostatný test ověřuje, že měření nepojmenované, malé, zakryté a neviditelně zaměřené tlačítko opravdu pozná.

## Nalezené a opravené vady

| Kde               | Vada                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| Hledání           | Prvek nešel najít podle vlastního označení. Po výběru výsledku se fokus ztratil.                |
| Rozvaděče, tablet | Čelní pohled se zalomil až pod paletu a obrazovka vypadala prázdná.                             |
| Osvětlení         | Přilepená mapa zakrývala regulaci, která dostala fokus.                                         |
| Kontroly          | Panel nešel zavřít klávesou a nedostal fokus. Návrat skončil u sbalené skupiny.                 |
| Nápověda          | Na telefonu byla zleva uříznutá, v nízkém okně zbylo místo jen na nadpis. Hledání bez názvu.    |
| Rozpočet          | Při 200% zvětšení se tlačítka v záhlaví lámala po slovech.                                      |
| Zapojení, Síť     | Široká tabulka posouvala celou stránku i s formulářem.                                          |
| Zobrazení         | V nízkém okně konec nabídky ležel mimo obrazovku.                                               |
| Deník, telefon    | Pod lištou Uložit prosvítal posouvaný formulář.                                                 |
| 3D                | Popisek Kabely měl kontrast 4,12 : 1. Barvu vrstvy teď nese tečka, text je tmavý.               |
| Výkres            | Dlouhý název rozvaděče se lámal přes sousední prvky. Štítek ho zkrátí, celý je ve vlastnostech. |

## Práce bez myši

| Myší                            | Klávesnicí                                                   |
| ------------------------------- | ------------------------------------------------------------ |
| Klik na prvek ve výkresu        | Ctrl+K, název nebo označení, Enter                           |
| Dvojklik                        | Enter otevře detail                                          |
| Pravé tlačítko                  | Shift+F10 nebo klávesa nabídky, na dotyku podržení           |
| Přetažení prvku                 | Šipky, přesná vzdálenost číslicemi nebo pole ve Vlastnostech |
| Přetažení přístroje v rozvaděči | Šipky                                                        |
| Přetažení světla v mapě         | Pole X zleva a Y shora                                       |
| Přetažení okraje panelu         | Šipky na okraji panelu                                       |

Test `keyboard-workflow` projde celou cestu: najde zásuvku, změní výšku, otevře a zavře výběr výrobku, vrátí se ke stejnému výběru, otevře nález a vrátí se na něj v seznamu.

Kreslení nové stěny a trasy potřebuje určit body ve výkresu ukazatelem. Délku a směr pak jde zadat číslicemi.

## Značka (#203–#205)

Test `titlebar` ověřuje ikonu karty, přístupný název a výšku loga na telefonu a notebooku. Kontrast značkových barev měří `tokens.test.ts` a `theme`. Barvy technických vrstev a výstrah se nezměnily.

## Snímky

![Telefon](UX-08a/telefon.png)
![Tablet](UX-08a/tablet.png)
![Zvětšení 200 %](UX-08a/zvetseni.png)

## Neověřeno

- Skutečný telefon a tablet. Velikosti i dotyk napodobuje Chromium.
- Čtečka obrazovky. Test kontroluje názvy a role, ne poslech.
- Při velmi malém měřítku výkresu se štítky hustě osazených prvků dál překrývají. Vypnout je jde v Zobrazení.
