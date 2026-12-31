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

Šikmé plochy nejde složit ze svislých hranolů, proto má střecha v 3D modelu vlastní plochy.

### Zadání (`Project.roofs`)

- Střecha se skládá z částí. Každá leží nad podlažím a má **půdorys** vybraný z obrysu stěn: buď celý
  obrys, nebo obdélník z pravoúhlého obrysu. Dům do L má dvě části.
- **Tvar**: plochá, pultová, sedlová, valbová. Směr udává strana půdorysu s okapem.
- **Sklon** ve stupních, **přesah** u okapu a u štítu, **výška** u vnějšího líce stěny nad ±0 (prázdná =
  horní hrana nejvyšší stěny podlaží).
- **Skladba** (název a tloušťka), **krokve** (průřez a rozteč), další **řezivo** po kusech, střešní
  **okna** (rozměr a počet, bez polohy).
- **Hrany**: pojmenovaný okap, štítová hrana, hřeben, nároží, úžlabí a zdivo štítu se dostanou do
  výkazu. Bez názvu se výměra jen ukáže.

Přidělený půdorys se uloží. Když se stěny posunou, aplikace nesoulad ohlásí a nabídne nový výběr.

### Výpočet (`packages/geometry/src/roof.ts`)

- Každý okap určuje rovinu, která stoupá od líce stěny. Plocha části je nejnižší z těchto rovin.
- Kde se části potkávají, platí ta vyšší, tak vznikne úžlabí. Část, která se štítem dotýká okapu
  sousední části, se sama protáhne k jejímu hřebeni.
- Plocha je půdorysná plocha dělená kosinem sklonu, odečtou se okna. Hřeben, nároží a úžlabí se
  poznají podle sousedních rovin, počítají se ve skutečné délce. Hrana mezi dvěma částmi patří té
  připojené.
- Krokve jsou rovnoměrně po délce okapu s rozestupem nejvýš podle zadání, délka je od okapu po hřeben,
  nároží nebo úžlabí.
- Štít je plocha mezi výškou stěny a střechou nad lícem stěny.

### Mimo rozsah

- Polovalby, mansardy, vikýře, různé sklony v jedné části, zaoblené tvary.
- Vazníky, spoje, prořez a dřevo pro nárožní a úžlabní krokve (jdou zadat jako další řezivo).
- Svody, háky a příslušenství krytiny.
- Tepelná ztráta šikmým stropem.

## Část 3: schody

### Zadání (`Project.stairs`)

- Schodiště vede z podlaží do nejbližšího vyššího. Výška se bere z výšek podlaží, nebo se zadá.
- **Tvar**: přímé, lomené o 90° (vlevo nebo vpravo) a dvouramenné o 180° se zrcadlem. Ramena jsou
  zadaná počtem výšek, mezi nimi je podesta.
- **Rozměry**: šířka ramene, šířka stupně, hloubka podesty (prázdná = šířka ramene).
- **Poloha**: střed první hrany a směr výstupu. Nové schodiště se vloží do místnosti, v půdorysu se
  přetáhne a přichytí ke stěnám.
- **Betonová deska**: tloušťka a beton. Bez ní se beton nepočítá (dřevěné, ocelové schodiště).
- Názvy povrchu stupnic, podstupnic a zábradlí dostanou výměru do výkazu.

### Výpočet (`packages/geometry/src/stairs.ts`)

| Výměra            | Jak se počítá                                                          |
| ----------------- | ---------------------------------------------------------------------- |
| výška stupně      | výška podlaží / počet výšek                                            |
| 2 × výška + šířka | jen číslo k porovnání s projektem, aplikace schodiště neposuzuje       |
| beton             | stupně jako trojúhelníky + šikmá deska kolmé tloušťky + podesty        |
| stupnice          | stupně a podesty v m², poslední výška končí na podlaze vyššího podlaží |
| podstupnice       | počet výšek × šířka × výška stupně                                     |
| zábradlí          | šikmá délka ramen × počet stran, podesty se nepočítají                 |

- V modelu je každý stupeň hranol. Ve stropě, který schodiště prochází, je otvor v celém půdorysu
  schodiště.

### Mimo rozsah

- Kosé stupně, točité a obloukové schodiště, víc než tři ramena.
- Posouzení podle norem a podchodná výška.
- Výztuž, bednění a odpočet podlahy pod schodištěm.
