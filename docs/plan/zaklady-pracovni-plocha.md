# Základy od výkresu po nákup

Úkoly [#275 až #298](https://github.com/hanzmi/elektrodesign/issues/275). Navazuje na první část
[Základů](zaklady-strecha-schody.md). Každá část je samostatné PR, které jde použít bez dalších.

## Pořadí

| Část | Co přinese                                                                            | Úkoly                       | Schéma     |
| ---- | ------------------------------------------------------------------------------------- | --------------------------- | ---------- |
| 1    | pracovní plocha místo okna, řez s kótami, přesné objemy při křížení a v částech výšky | #276, část #277, #278, #280 | beze změny |
| 2    | vlastní úseky pasů, odsazení, prodloužení, stupně a výjimky, bednicí plochy, etapy    | #279, zbytek #277, #280     | nové       |
| 3    | přepínání vrstev v řezu domem, průsvitný podklad, sledování místa a stoupačky         | #294, #295                  |            |
| 4    | obrys desky, otvory a kapsy, zesílení, štěrk po zhutnění, tuny a závozy, betonáže     | #281, #290, #291            | nové       |
| 5    | tabule KARI, přesahy v okách, pokládka a nářez                                        | #292, #293                  | nové       |
| 6    | zemnič podle pasů, spoje, svorky a ochrana, vývody, nářez pásoviny                    | #282, #283, #284, #285      | nové       |
| 7    | knihovna tvárnic, kladečský plán po řadách, výplň, pruty a nářez                      | #286, #287, #288, #289      | nové       |
| 8    | jediný výkaz a objednávka, montážní listy, přejímka na vzorovém domě                  | #296, #297, #298            |            |

## Část 1: pracovní plocha a přesné objemy

### Plocha

- Stavba → Základy je pohled v hlavním okně, stejně jako Věnec. Záložky: Pasy, Uzemnění, Ztracené
  bednění, Štěrk, KARI sítě, Deska. U každé je počet údajů k doplnění, pořadí není povinné.
- Uprostřed se přepíná Půdorys, Řez a Výkaz. Výběr i přiblížení půdorysu při přepnutí zůstanou.
- Vpravo je nastavení kroku, po výběru pasu jeho vlastnosti. Dole nejvýš čtyři výsledky.
- Prázdný projekt nabídne „Převzít z půdorysu“: zvýrazní obvodové a nosné stěny, klepnutím se
  stěna přidá nebo odebere. Rozměry zadá uživatel, nic se nepředvyplňuje.
- Řez vede kolmo vybraným pasem, nebo celou stavbou. Klepnutí na kótu otevře pole v panelu.
- Uzemnění má dosavadní obsah včetně MET, svodů a kontrol. Vstup z Elektra otevře tutéž záložku a
  tlačítko Zpět vrátí původní pohled.
- Na úzké obrazovce jsou výkres a panel pod sebou, bez vnořených posuvníků.

### Výpočet

- Plocha se počítá rozdělením na pásy mezi všemi vrcholy a průsečíky hran. V každém pásu je přesná,
  bez knihovny a bez zaokrouhlování. Každé místo patří právě jednomu tvaru.
- Stavba se rozdělí podle výškových hran. V každém pásmu výšky se místo společné více pasům počítá
  jednou, patří širšímu pasu a při shodě tomu dřívějšímu v seznamu. Co leží v desce, patří desce.
- Pasy z různého betonu, pas a tvarovky nebo pas a deska ve stejném místě jsou nález „překryv“.
  Množství zůstane určené pravidlem výše, rozhodnout musí uživatel.
- Vrstvy pod deskou odečítají jen skutečný průnik ve své výšce. Plocha vrstvy je pak ekvivalentní,
  tedy objem dělený tloušťkou.
- Výkop je sjednocení rýh a plošného odkopu v každé hloubce. Stěny výkopu jsou svislé.
- Délka pasu, výztuž v kg/m, tvarovky z délky a síť v m² zůstávají stejným odhadem jako dřív.

### Data a MCP

Schéma se nemění, starý soubor se otevře stejně. `foundation_check` navíc vrátí `gaps` (chybějící
údaje s krokem a polem), objem vrstev a nález `overlap`. Dosavadní pole zůstávají.

### Změna proti dřívějšímu výkazu

Beton křížících se nebo výškově překrytých pasů a štěrk, do kterého pas zasahuje jen částí výšky,
vyjdou jinak než dřív: beton se nepočítá dvakrát a štěrku se neodečte celá tloušťka.

## Otázky pro uživatele

- Čím má být určen vlastník objemu, když se potkají dva různé betony? Zatím rozhoduje šířka a
  aplikace na to upozorní.
- Mají se do výkazu dostat bednicí plochy pasů ve výchozím stavu, nebo až po označení líců?
