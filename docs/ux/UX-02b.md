# UX-02b · Jednotná pole pro přesné hodnoty

Úkol #134. Kód: `apps/web/src/ui/number.ts` (čtení a zápis čísel), `apps/web/src/ui/number-field.tsx`
(pole), `apps/web/src/editor/fields.tsx` (pole vlastností).

## Pravidla

- Popisek je nad polem, jednotka vpravo uvnitř pole. Čtečka dostane popisek i s jednotkou.
- Pole přijme čárku i tečku, mezery mezi tisíci, minus a vloženou jednotku („1 362,5 mm“). Zobrazuje
  desetinnou čárku a nejvýš 6 desetinných míst; v modelu zůstává přesná hodnota.
- `1.234,5` pole odmítne: nejde poznat, zda tečka odděluje tisíce.
- Enter nebo opuštění pole = jedna změna a jeden krok Zpět. Nezměněné pole nezapíše nic.
- Neplatný text zůstane v poli s vysvětlením a do modelu se nedostane. První Escape vrátí hodnotu,
  teprve další zavře okno.
- Odmítne-li hodnotu příkaz (překryv otvorů, délka mimo místnost), důvod je u pole.
- Prázdné pole je chybějící hodnota, nebo chyba „Vyplňte hodnotu.“ tam, kde údaj musí být. Nula je hodnota.
- „dopočítá se“ označuje pole odvozené z jiných (změna přepočítá zdroj), „odhad“ nedoložený údaj.
- Zamčené pole jde číst a kopírovat a uvádí důvod zámku.

## Které pole použít

| Situace                                        | Komponenta                                      |
| ---------------------------------------------- | ----------------------------------------------- |
| Vlastnost modelu                               | `NumberField`, `OptionalNumberField`            |
| Vlastnost v tabulce nebo okně s nativními poli | `NumberInput`                                   |
| Rozepsaný formulář                             | `DraftNumber`, `FormNumber`, `NumberInput live` |

Nativní `<input type="number">` v aplikaci už není. Vlastní zápis mají záměrně: částky faktur (haléře),
rozměry skříně „š × v × h“, šířka dílce dveří (přijímá i zlomek) a kóty přímo ve výkresu.

## Ověření

`ui/number.test.ts` a `e2e/number-fields.spec.ts`: 2,50 m × 8 W/m = 20 W, 800 lm/m = 2 000 lm, Zpět vrátí
8,3337 W/m, výška 1 362,5 mm, nulová spára, rozměr 362,5 mm, prázdný a příliš velký rozměr, cena
1 249,90 Kč, Delete v poli nesmaže prvek.

![Pole v osvětlení](UX-02b/osvetleni.png)

![Chyba u pole](UX-02b/chyba-u-pole.png)
