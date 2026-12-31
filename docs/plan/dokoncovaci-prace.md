# Výkaz dokončovacích prací

Krok 4 plánu vývoje. Omítky, malby, obklady, podlahy, sokly a sádrokarton po místnostech, s odečtem
oken a dveří, prořezem a balením. Výsledek je součást společného výkazu (`projectBom`), takže se
sám propíše do rozpočtu, ceníku, Excelu i MCP. Výměry jde vložit do poptávky.

## Zadání

- Každá místnost má `Room.finish`: podlaha, sokl, stěny (podklad), obklad, malba stěn, strop
  (podklad), malba stropu. Hodnota je název materiálu, chybějící = nezadáno a nepočítá se.
- K tomu volitelně výška obkladu (prázdná = celá stěna), délka obkladu (prázdná = kolem celé
  místnosti) a hloubka ostění.
- Ukládá příkaz `finish.set` pro víc místností najednou. Mění jen poslaná pole, `null` pole smaže.
  Zamčenou místnost změní jen uživatel.
- Nic se nepředvyplňuje. Materiály, spotřeby, prořez ani ceny aplikace neodhaduje.

## Výpočet (`packages/geometry/src/finishes.ts`)

| Výměra          | Jak se počítá                                                                       |
| --------------- | ----------------------------------------------------------------------------------- |
| podlaha, strop  | plocha světlého obrysu místnosti                                                    |
| stěny           | délka stěn kolem místnosti × světlá výška − všechny otvory + ostění                 |
| podklad stěn    | stěny bez sádrokartonových příček; i pod obkladem                                   |
| obklad          | pás od podlahy do zadané výšky − otvory v pásu + ostění v pásu                      |
| obklad s délkou | délka × výška, bez odečtu otvorů                                                    |
| malba stěn      | stěny − obklad                                                                      |
| ostění          | boky a nadpraží otvorů v obvodových stěnách × zadaná hloubka; parapet se nepočítá   |
| sokl            | délka stěn − otvory, které sahají k podlaze                                         |
| SDK příčky      | plocha příčky bez otvorů; se zadanými vrstvami se místo příčky počítají její vrstvy |

- Část obrysu, za kterou není stěna (otevřený prostor), se do stěn ani soklu nepočítá.
- Stěna stojící celá uvnitř místnosti se počítá z obou stran do své výšky.
- Otvory se odečítají všechny bez ohledu na velikost. Ceníky prací můžou mít pravidlo jiné.

## Rozpočet

- Materiál: `finish:[druh, název]`. Podklad a malba se stejným názvem na stěně i stropě je jedna
  položka, protože se kupuje najednou.
- Práce: `work:finish:<povrch>` a `work:drywall`, jeden řádek na druh práce v m² nebo metrech.
- Prořez a balení používají dnešní `cost.setGroupWaste` (skupina `finish`) a `cost.updateItem`.

## Mimo rozsah

- Penetrace, lepidlo, spárovačka, tmely, rohové lišty, profily a šrouby SDK.
- Šikmé stropy, podkroví, plochy zakryté linkou, vanou nebo schody.
- Tepelné a akustické vrstvy podlahy (řeší skladba podlahy).
- Fasáda.
