# Základy, střecha a schody

Krok 7 plánu vývoje. Bez těchto prvků není výkaz hrubé stavby úplný a 3D model končí u stěn. Tři
části, každá ve vlastním PR: základy, střecha, schody.

Společná pravidla:

- Rozměry, třídu betonu, výztuž ani vrstvy aplikace nenavrhuje. Zadává je uživatel z projektu
  statika, prázdné pole znamená „nezadáno“ a nepočítá se.
- Nejde o statický posudek. Aplikace počítá výměry a kreslí tvar.
- Prvek je součást projektu, mění se příkazem, jde vrátit krokem Zpět a propíše se do 3D, řezu,
  IFC, společného výkazu a rozpočtu.

## Část 1: základy

### Zadání (`Project.foundation`)

- **Pasy**: název, stěny, pod kterými pas vede, šířka, výška, horní hrana nad ±0 (prázdná = spodní
  hrana desky), beton a výztuž v kg na metr. Pod jednou stěnou může být víc pasů nad sebou, třeba
  betonový pas a na něm ztracené bednění.
- **Ztracené bednění** u pasu: název tvarovky, délka, výška a beton na kus.
- **Deska**: tloušťka, přesah přes líc stěn (záporný = odsazení dovnitř), beton, síť a počet vrstev
  sítě. Horní hrana je vždy spodek skladby podlahy nejnižšího podlaží.
- **Vrstvy pod deskou**: název a tloušťka, shora dolů.
- **Úroveň výkopu** nad ±0: odkud se kope, tedy po skrývce. Bez ní se výkop nepočítá.

### Výpočet (`packages/geometry/src/foundation.ts`)

| Výměra            | Jak se počítá                                                                     |
| ----------------- | --------------------------------------------------------------------------------- |
| půdorys pasu      | osa stěny a šířka pasu, rohy a T-styky napojené pokosem, takže se nic nepočítá 2× |
| beton pasu        | půdorys × výška; u ztraceného bednění kusy × beton na kus                         |
| ztracené bednění  | délka pasů / délka tvarovky × počet řad, zaokrouhleno nahoru na celý pas          |
| výztuž pasu       | délka × zadané kg na metr                                                         |
| beton desky       | vnější obrys stěn nejnižšího podlaží s přesahem × tloušťka                        |
| síť               | plocha desky × počet vrstev; přesahy sítí se zadají jako prořez                   |
| vrstvy pod deskou | plocha desky bez pasů, které do vrstvy zasahují                                   |
| výkop             | půdorys nejnižších pasů × hloubka + plocha mezi pasy do spodku vrstev             |

Délka pasu je půdorys dělený šířkou. Napojují se pasy se stejnou horní hranou.

### Mimo rozsah

- Patky, piloty, schodové (odskakované) pasy a svahovaný terén.
- Nakypření zeminy, zásypy a odvoz.
- Bednění desky a hydroizolace jako samostatná plocha se svislými přesahy (jde zadat jako vrstva).

## Část 2: střecha

Šikmé plochy nejde složit ze svislých hranolů, proto má střecha vlastní plochy v 3D modelu. Podrobný
návrh vznikne před částí 2.

## Část 3: schody

Podrobný návrh vznikne před částí 3.
