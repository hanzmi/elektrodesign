# Základy od výkresu po nákup

Úkoly [#275 až #298](https://github.com/hanzmi/elektrodesign/issues/275). Navazuje na první část
[Základů](zaklady-strecha-schody.md). Každá část je samostatné PR, které jde použít bez dalších.

## Pořadí

| Část | Co přinese                                                                         | Úkoly                   | Schéma     |
| ---- | ---------------------------------------------------------------------------------- | ----------------------- | ---------- |
| 1    | přesné objemy při křížení a v částech výšky, překryvy, přehled chybějících údajů   | část #276, #277, #280   | beze změny |
| 2    | vlastní úseky pasů, odsazení, prodloužení, stupně a výjimky, bednicí plochy, etapy | #279, zbytek #277, #280 | nové       |
| 3    | co po PR 307 zbývá z přepínání vrstev a sledování stoupačky                        | #294, #295              |            |
| 4    | obrys desky, otvory a kapsy, zesílení, štěrk po zhutnění, tuny a závozy, betonáže  | #281, #290, #291        | nové       |
| 5    | tabule KARI, přesahy v okách, pokládka a nářez                                     | #292, #293              | nové       |
| 6    | zemnič podle pasů, spoje, svorky a ochrana, vývody, nářez pásoviny                 | #282, #283, #284, #285  | nové       |
| 7    | knihovna tvárnic, kladečský plán po řadách, výplň, pruty a nářez                   | #286, #287, #288, #289  | nové       |
| 8    | jediný výkaz a objednávka, montážní listy, přejímka na vzorovém domě               | #296, #297, #298        |            |
| 9    | trubky a tvarovky KG se spády, odvětrání radonu, svorky podle zadaného pravidla    | #299 až #305            |            |

## Část 1: pracovní plocha a přesné objemy

### Plocha

Pracovní plocha, řez domem s přepínáním úrovní, řez připnutým místem a převzetí stěn jsou z
[PR 307](https://github.com/hanzmi/elektrodesign/pull/307). Tahle část do ní doplňuje výpočet ve
stycích, hlášení překryvu a v Zadání seznam údajů, které výkazu chybí.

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
údaje s pohledem a polem) a nález `overlap`. Dosavadní pole zůstávají.

### Změna proti dřívějšímu výkazu

Beton křížících se nebo výškově překrytých pasů a štěrk, do kterého pas zasahuje jen částí výšky,
vyjdou jinak než dřív: beton se nepočítá dvakrát a štěrku se neodečte celá tloušťka.

## Část 2: úseky pasů, stupně, bednění a etapy

### Data (verze 67)

Typ pasu drží společné rozměry a seznam stěn, pod kterými je pas celý a bez odchylky. Všechno ostatní
jsou úseky (`segments`): část stěny od–do, nebo vlastní osa na podlaží. Úsek má odsazení, přesah
konců a hodnoty, kterými se liší od typu; prázdná hodnota platí podle typu. Změna typu tak odchylku
zachová. Starší soubor dostane prázdné úseky a dá stejný výkaz.

### Tvar

- Odsazení posouvá tělo, uzel zůstává na ose. Rohy a T se proto dál napojují samy.
- Konec s přesahem se od uzlu odpojí a sousední pas skončí u jeho líce.
- Úseky jednoho typu se v rohu napojí i při různé výšce. Dva různé typy s jinou horní hranou se
  počítají každý zvlášť jako dosud.
- Dvojí pas na části stěny se počítá jednou a ohlásí se.
- Rozdělení, spojení a posun stěny úseky přepočítá, stupeň zůstane na místě. Smazaná stěna se ohlásí.

### Bednění a etapy

- Bední se jen zaškrtnuté líce, ostatní jsou „do zeminy“. Líc se počítá po výškových pásmech a
  odečte se, co se dotýká jiného pasu nebo desky. Pas z tvarovek bednění nemá.
- Stupeň odkryje čelo obou úseků. Je-li zaškrtnutý začátek i konec, počítají se obě plochy.
- Etapa je pořadí betonáže. Styk dvou etap se bední u té dřívější, společný objem se ohlásí.

### Výkop, smazaná stěna a upřesnění skladby (verze 82)

- Výkop pasu jde rozšířit vlevo, vpravo a kolem desky. Překryté rýhy se počítají jednou, rozšíření se
  vykáže ve výkopu i v zásypu. Svahovaný výkop se jen ohlásí: bez sklonu objem svahů neurčíme.
- Místní terén a jámy jsou nakreslená místa s vlastní kótou. Kóty terénu se nesmějí překrývat.
- Tvar stěny se při smazání nebo sloučení zapamatuje. Pas ji pak převezme jako vlastní osu, nebo se
  naváže na jinou stěnu.
- „Upřesnit skladbu“ rozdělí pas z tvarovek na litou část a řady tvarovek. Množství ukáže předem,
  celková výška pasu se nemění.

Limity: sklon svahu, pažení ani nakypření aplikace nenavrhuje.

## Část 3: sledování trasy přes úrovně (#294, #295)

Řez domem, prosvícení jedné úrovně a připnuté místo jsou z PR 307. Doplněno:

- Sledovat jde z vybraného potrubí nebo zařízení v půdorysu, ze seznamu Instalací a od připnutého
  místa. `foundationTrace` jde po společných uzlech. Konec jiné trasy stejného druhu přesně ve stejném
  místě přidá také, ale označí, že navazuje jen polohou. Studená a teplá voda se tak nespojí.
- Každý úsek má výšku osy, délku, pokles ve směru sledování, odskok od začátku a úrovně, kterými vede.
  Trasa má dál jedno ID a jednu délku, výkaz se nemění.
- Chybějící otvor v desce a průchod potrubí tělesem pasu se ohlásí. Otvor zakládá až uživatel.
- Tečka v řezu domem ukáže úrovně, kde je pod značkou prvek nebo kudy vede sledovaná trasa.
- Sledování je jen stav pohledu, do projektu ani do kroků zpět nic nezapíše.

Limity: výška je vždy osa, dno trubky se neuvádí. Zarovnání podlaží se bere tak, jak je nastavené;
kde podlaží nikdo neumístil a mají vlastní podklady nebo se obrysy míjejí, ukáže se upozornění.
Úroveň i s referenční vrstvou vykreslí MCP `render_plan` (`level`, `reference`).
Otvory ve stropech nad přízemím model nemá, hlídá se jen základová deska.

## Část 4a: obrys desky, otvory a zesílení

### Data (verze 68)

`outline` určuje zdroj obrysu: stěny (výchozí, jako dosud), pasy, nebo vlastní mnohoúhelníky. Přesah
jedné strany se váže na stěnu, u které strana leží, takže přežije změnu tvaru. `features` jsou otvory,
kapsy, zesílení a zvýšené části s vlastním ID a tvarem (obdélník, kruh, mnohoúhelník).

### Výpočet

- V každém výškovém pásmu je beton tam, kde je deska nebo zesílení a není otvor ani kapsa. Překryv se
  odečte jednou, část mimo obrys se nepočítá a ohlásí se.
- Kruh je 96úhelník se shodnou plochou, obvod se liší nejvýš o 0,06 % poloměru.
- Zesílení vytlačí vrstvy pod deskou. Otvor je vynechá, jen když to uživatel určí. Stejně tak síť.
- Překřížený nebo přesahem zrušený obrys výpočet desky zastaví.

### Obrys v plánu (verze 83)

- Vybranou stranu jde táhnout myší po 10 mm. U převzatého obrysu se změní přesah u stěny, vlastní obrys
  se posune. Totéž dělá `foundation.moveSide`.
- Plán ukazuje délky stran a úhlopříčky, u jiného tvaru než čtyřúhelník jen nejdelší.
- U neuzavřeného půdorysu jsou vidět volné konce a chybějící spojnice. „Uzavřít obrys spojnicí“ založí
  vlastní obrys, stěny v půdorysu nemění.
- Otvor přes okraj desky i dva překryté otvory jsou vidět ve 3D a v řezu stejně jako ve výměře.

## Část 4b: dovoz vrstev a objednávky betonu

- Vrstva má nepovinný vlastní přesah a údaje dodavatele (`supply`). Přepočet je koeficient sypaný /
  zhutněný, sednutí ze sypaného objemu, přirážka ke zhutněnému, nebo přímo tuny na zhutněný m³.
- Jízda se naplní podle toho, co dojde dřív, nosnost nebo objem. Bez hustoty nebo některé kapacity
  aplikace jízdy neurčí a napíše proč.
- Části betonáže jsou pas v jedné etapě, výplň tvarovek a deska. Každá je nejvýš v jedné objednávce,
  samy se neslučují. Různé směsi, chybějící objem a zmizelá část se u objednávky ohlásí.
- Pořadí výpočtu: základ, rezerva, pevné navýšení, zaokrouhlení nahoru, mixy. Rezerva zůstává
  v objednávce, rozpočet počítá čistou výměru s vlastním prořezem.

Verze 69 přidává prázdný seznam objednávek. Verze 82 přidává místní oblast vrstvy (například jen
garáž), místa s jinou tloušťkou a zaokrouhlení štěrku na m³.

## Část 5: síť do desky

### Zadání (#292)

- Typ tabule (`sheets`) a vrstva (`meshes`) jsou zvlášť. Údaje dodá uživatel, nic se nepředvyplňuje.
  Staré označení a počet vrstev u desky platí, dokud nevznikne první vrstva.
- Přesah je po délce a po šířce tabule, v okách nebo v mm. Mezi hranami je to přímo požadavek, mezi
  krajními dráty se přičtou konce tabule. Otočením tabule se směry v půdorysu vymění.
- Plocha pokládky je deska po odečtení krytí, otvorů s vynechanou sítí a míst bez sítě.

### Pokládka (#293)

- Návrh skládá řady od různých rohů, ve dvou směrech, s posunem spojů a případným otočením. Díly pak
  rovnými řezy rozdělí na zbytky ze skladu a nové tabule. Pořadí: nové tabule, díly, řezy, odpad.
- Kontrola je na návrhu nezávislá: nepokrytá místa, každý styk po celé délce, nejmenší dořez, počet
  sítí nad sebou, posun styků proti jiné vrstvě a výřezy ze zdrojové tabule. Stejně se kontroluje
  ruční úprava. Do výkazu jdou kusy jen u vrstvy bez nálezu.
- Dolní mez počtu tabulí je z plochy. Když ji návrh dosáhne, je minimum doložené, jinak jde o nejlepší
  nalezenou variantu.
- Zamčené a ručně upravené díly návrh nemění. Výpočet běží mimo hlavní vlákno a jde zrušit.

Verze 70 přidává prázdné seznamy tabulí a vrstev. Verze 83 přidává:

- Oblasti s povolenými styky (`jointAreas`). Styk mimo ně se ohlásí i s délkou, návrh takovou variantu
  neukáže jako hotovou, ale cíleně ji kolem oblastí neskládá.
- Navazující vrstvy ve stejné poloze se najdou samy. U jiné tabule musí být zapsaný detail napojení,
  jinak vrstva není hotová a ve výkazu zůstane v m².
- Prostup, kterým síť prochází, ukáže počet zasažených drátů a ruční detail. Dráty se neodstraňují.
- Vybraný díl jde táhnout myší. Přichytí se k požadovanému přesahu, k sousedovi nebo k okraji a zamkne se.

## Část 6a: síť zemniče a spoje

- Zemnič podle pasů (#282) vede po ose nebo od vnějšího líce, v zadané výšce nad dolní hranou pasu.
  Na stupni přibude svislý úsek. Výsledek je běžná trasa, kterou jde dál upravit.
- Spoj vzniká jen tam, kde se vodiče opravdu potkají: podélný, T, kříž, přechod, tyč nebo více vodičů.
  Vložený uzel ani ohyb spoj není, dokud v něm uživatel vodič nerozdělí. Křížení v půdorysu se samo
  nespojí.
- Provedení spoje (#283) drží svorku, přesah, ochranu a vodiče a prostředí, pro které platí. Každý druh
  spoje má výchozí provedení, jednotlivý spoj může mít výjimku. Nic se nepředvyplňuje.
- Prostředí (beton, zemina, vzduch) se bere ze základů a úrovně terénu. Bez terénu zůstane neurčené.
- Páska na spoj je jeden nepřerušený kus, počet rolí je proto ze skutečného dělení, ne z délky.
- Zkušební svorka je samostatný prvek a jako další spoj se nepočítá.

Verze 71 nic nepřevádí, provedení spojů je nové nepovinné pole.

## Část 6b: dělení pásoviny (#284)

- Díl je souvislý vodič od spoje ke spoji. Rohem a odbočkou prochází vcelku, pokud ohyb nepřesahuje
  zadanou mez. Přesah nese vždy jeden z obou dílů a je i ve výkazu metrů.
- Délky jsou role nebo tyče, dělení na míru a zbytky na skladě s počtem. Pravidla: ztráta řezem,
  nejkratší a nejdelší díl, využitelný zbytek, volná délka u ohybu, úseky bez spoje. Zamčené úseky trasy
  spoj nedostanou.
- Návrh hledá místa spojů i přiřazení délkám najednou, omezeným úplným hledáním. Dolní mez počtu dílů je
  přesná (nejdelší dosah, u smyčky ze všech rozhodujících začátků), mez kupovaných kusů je z délky.
  „Prokázané minimum“ se píše jen tehdy, když návrh meze dosáhne.
- Použití uloží jen spoje, tvar vedení se nemění. Díly a nářez se z nich vždy počítají znovu. Spoje
  z návrhu nahradí další návrh, posunuté a zamčené zůstanou.
- Bilance: koupené a skladové délky = díly s přesahy + řezy + zbytky + odpad.

Verze 72 přidává k uzemnění prázdné délky a zakázané úseky. Zbývá: spotřeba skladového zbytku se neodečítá
ze skladu v Řízení, výkaz materiálu má dál metry a ne role, spoj nejde táhnout myší.

Verze 84 přidává k vodiči poloměr ohybu a jeho zdroj, ke svorce rozsah profilů a k ochraně další vrstvy a
ovinutí. Poloměr zkrátí vodič v ohybu o rozdíl tečen a oblouku všude stejně (výkaz, nářez, vývody, kontrola
svodů). Nevejde-li se oblouk mezi sousední body, platí délka lomené čáry a ohyb to hlásí. Spotřeba z ovinutí
jde po šroubovici z obvodu, šířky, překrytí a vrstev, které zadá uživatel.

## Část 6c: vývody (#285)

- Vývod je popis nad skutečnou trasou: drží jen koncový uzel, účel, cíl, přídavky a díly. Cesta
  k zemniči, materiál, délky a spoje se berou z nákresu, takže se nic nezapisuje dvakrát.
- Nový vývod vede svisle do výšky konce a pak k cíli. Každý jiný vodič je vlastní trasa, na přechodu je
  skutečný spoj. Návlek na souvislém vodiči spoj ani dělení nepřidá.
- Přídavky na koncích jdou do dělení i do výkazu, pokud už nejsou v nakreslené délce.
- Rezerva se nepočítá jako připojení přípojnice, i když u ní končí. Smazaný cíl nechá trasu a ohlásí se.
- Průchod deskou se sítí se jen ohlásí, výztuž se nevyřezává.

Verze 73 přidává prázdný seznam vývodů. Zbývá: střet s pruty ve ztraceném bednění (část 7), obcházení
konstrukcí při návrhu cesty, tisk štítků (část 8).

## Část 7a: typy tvárnic a řady nad pasem (#286)

- Typ patří projektu a má rodinu kusů, spáry, zakládací vrstvu, dutiny a jednu metodu výplně. Modul se
  počítá z rozměru a spáry, neukládá se podruhé. Při změně metody se dřívější spotřeba smaže, protože
  by platila v jiné jednotce.
- Úsek bednění odkazuje na úsek pasu, takže výšku a tvar bere z něj. Dělení a spojení pasu bednění
  zachová; úseky s různým bedněním spojit nejde.
- Cílová výška nic nemění, jen ukáže celé řady a zbytek. Třetí řadu ani výškový řez aplikace nepřidá.
- Dřívější tvárnice místo pasu zůstávají a nic se na ně nepřevádí; souběh se ohlásí.
- Místo bednění ve vrstvách pod deskou se odečte stejně jako místo pasu.

Verze 74 přidává prázdné typy tvárnic a úseky bednění. Typ jde převzít jako kopii z jiné
stavby uložené v prohlížeči. Zbývá: cena se zadává až v rozpočtu, export do IFC, kreslení samostatné stěny
na plánu (jde přes MCP).

## Část 7b: kladečský plán (#287)

- Plán se neukládá, počítá se vždy ze zadání. Uložené jsou jen ruční zásahy: zamčené kusy, první kus
  řady, napojení konců a otvory. Návrh tak zamčený kus nikdy nepřepíše.
- Úseky téhož typu v jedné přímce a se stejným rastrem řad jsou jeden běh, i když jeden stojí o celé
  řady níž. V rozích, u T a X se po řadách střídá, která stěna prochází; která začne, se vybere podle
  výsledku celého plánu. Na tupo jde nastavit u každého konce.
- Pořadí hledisek: žádná mezera, dodržený posun spár, méně tvárnic, vhodný koncový kus, méně řezů.
- Dořez vznikne jen z povoleného řezu. Bez zadaného prořezu se zbytky nesdílejí. Z jedné tvárnice jsou
  nejvýš dva díly, každý s jedním původním čelem, a jen v téže etapě.
- Prostup, který nezabírá celou řadu, stěnu nepřeruší a jen označí kus. Stejně tak roh mimo pravý úhel
  a řady v různé výšce se ohlásí a neřeší se odhadem.
- Pro porovnání proti zdivu: `masonryPlan` počítá stěny s překlady a děrovanými cihlami, převzaté je z něj
  jen sdílení dořezů (`shareCuts`).

Verze 75 přidává pravidla kladení, napojení, otvory a ruční kusy. Kus jde od verze 83
otočit o 180°, dutiny pro pruty i výplň se počítají otočené. Zbývá: převzetí prostupů z nakreslených tras, tažení kusu myší.

## Část 7c: výplňový beton, palety a etapy (#288)

- Výplň se sčítá v litrech po položených dílech, na m³ se převádí až součet. Kus bez doloženého údaje se
  neodhaduje: ukáže se doložený objem a počet chybějících dílů. Neúplná výplň nemá v objednávce betonu
  objem.
- Dořez má vlastní doloženou hodnotu podle délky, zbytek dutin, nebo poměr délky, když ho výrobce výslovně
  dovolí. U plochy se bere pohledová plocha dílu, bez spár.
- Sklad a paleta patří kusu v rodině. Do rozpočtu jde počet spotřebovaných tvárnic, sklad mění jen návrh
  dokoupení.
- Etapa patří úseku, vybrané řady mohou mít jinou. Dořezy se mezi etapami nesdílejí. Výška jedné betonáže
  se jen porovná s údajem výrobce.
- Oprava výplně má litry, znaménko a důvod a počítá se do etapy první řady úseku.

Verze 76 přesouvá počet na paletě z typu na běžný kus a přidává sklad, výplň dořezů, etapy řad a opravy.
Zbývá: objem výztuže se neodečítá, kus s prostupem má plnou spotřebu a opraví se ručně.

## Část 7d: výztuž po prutech (#289)

- Položka má značku, ocel, konstrukce, umístění a tvar jednoho kusu. Umístění je podélné (úrovně v pasu,
  řady bednění), v polohách (rozteč, zóny, dutiny, ručně), v rozích a napojeních, nebo jednotlivé kusy.
- Režim konstrukce se neukládá: s položkou je „podle prutů“, s kg/m „orientačně“, jinak „bez zadání“.
  Odhad kg/m se u konstrukce s položkou nepočítá, ani když položka pokrývá jen část pasu.
- Navazující úseky v přímce jsou jeden běh. Prut ve společném rohu dvou běhů je jen jednou.
- Prut delší než tyč se nastaví jen se zadaným přesahem. Styk mimo povolené místo, krátký díl nebo málo
  posunuté sousední styky se ohlásí, náhradní řešení se nedosazuje.
- Schválený rozvin se bere, jak je. Z ramen se počítá prostým součtem, nebo s odečtem oblouků podle toho,
  k čemu jsou kóty.
- Nářez je zvlášť pro každou ocel a etapu, vlastní zbytky se použijí jednou. Do výkazu jdou čisté kg i
  s přesahy, bez hmotnosti na metr zůstanou metry. Nakoupené tyče jsou u nářezu.

Verze 77 přidává oceli, položky výztuže a kg/m u bednění.

U rovné položky „Svisle nebo příčně“ bez háků a ohybů lze zadat spodní konec vůči ±0 v mm.
Prázdné pole ponechá směr neurčený. Výpočet porovná horní konec s vrchem vybraného bednění a
v každé poloze zjistí mezeru k desce, délku v betonu a přesah nad desku. Stejné výsledky seskupí.
Zohlední otvor, zesílení, zvýšení a kapsu. Při překryvu zvýšení a kapsy nebo neznámé desce
výsledek pro desku neurčí. Kontrola pracuje s osou, neověřuje krytí ani dostatečné kotvení.
Kóta nemění délku prutu ani nákup. Při kontrole vývodů zemniče omezí rozsah řad na délku prutu.

MCP používá volitelné pole `verticalStartMm` v `foundation.saveBars`, návrat k prázdnému poli
je `null`. Výsledky vrací `foundation_check` v `rebar.items[].vertical`. Původní projekty kótu
neobsahují. V náhledu 3D zapněte Svislé pruty. Zobrazí se jednotlivé přímé pruty se známou spodní kótou, délkou a polohou. Při průhledných stěnách se zvýrazní i zakryté kolize.

Pro každý pár na stejném podlaží se porovná společný výškový interval a vzdálenost os se součtem poloměrů. Dotyk se za překryv nepočítá. Upozornění umožní vybrat jednu z položek. MCP vrací geometrie a nálezy v `foundation_check.rebar.verticalModel`. Neurčené polohy, svazky bez rozestupů a ostatní tvary jsou vynechané. Zbývají kolize mezi podlažími, podélná a ohýbaná výztuž a hák ve směru kladení.

## Část 8a: jediný výkaz a nákup (#296)

- Výkaz základů má i řádky uzemnění. Je to tentýž výpočet, který používá rozpočet, kalkulace a MCP.
- Řádek má čisté množství a nákup. Nákup určí nářez, kladečský plán, pokládka tabulí nebo objednávka
  betonu. Skupinový prořez se pak nepřidá, platí jen na část, kterou plán nepokrývá.
- Vlastní rezerva položky se přidá k plánu. U objednávky ne, ta má rezervu svou.
- Tuny, palety, tyče, role a tabule jsou jiné pohledy na totéž množství a do ceny nevstupují.
- Zdroj řádku ví, ke které části základů a etapě patří. Klepnutí ve výkazu i v rozpočtu ukáže správnou
  úroveň a vybere ji.
- Součet je jen z oceněných řádků, vedle něj je počet položek bez ceny a neúplných položek.

Ruční cena, jejíž řádek po změně výrobku zmizel, se ve výkazu nabídne k převodu na řádek stejného druhu a
jednotky (`price.move`). Cena rolí a tyčí z nářezu pásoviny platí pro celý nákup přesně, ruční cena za metr
má přednost. Pruty bez hmotnosti na metr mají vlastní klíč, aby cena za kg neplatila za metr.

## Část 8b: nákupní sešit a montážní listy (#297)

- Sešit vychází z téhož výkazu jako obrazovka. Nic nepočítá znovu, jen skládá listy z plánů.
- Značky: P pas a P1.2 jeho úsek, B úsek bednění a B1-R2-3 kus v řadě, S vrstva sítě, S1-T3 tabule,
  Z vodič uzemnění a Z1-R2 role, U spoj, V vývod. Platí v rámci jedné revize podkladů.
- Revize podkladů je otisk zadání základů a uzemnění. Ceny ji nemění, změna rozměru ano.
- Beton pasů a výplně se ve zdrojích dělí po etapách úseků a řad, ne podle etapy celého pasu.
- Zemnič a holý vývod ze stejných rolí mají nákup rozdělený podle délky, součet dá koupené role.
- Díl sítě přes okraj plochy je nález, takže po zmenšení desky stará pokládka přestane být hotová.
- Montážní listy skládá `packages/electrical/src/assembly`: `parts.ts` převádí hotové plány na části
  (výkres, tabulky, poznámky), `sheets.ts` je dělí na papír a `canvas.ts` hlídá, aby se popisky
  nepřekrývaly. Co se do výkresu nevejde, je vypsané pod ním nebo na dalším listu.
- Listy nic nepočítají. Neplatná pokládka sítě se nekreslí, list má jen důvod a slovo Rozpracováno.
- Pořadí listů je pořadí prací: zemnič, pasy, výztuž, tvárnice, vrstvy, síť, deska.
- Vrstvy, síť, deska a zemnič etapu nemají, proto jsou jen ve výběru všech etap nebo částí bez etapy.
- Kontrola před zakrytím je papírový seznam. Do stavebního deníku se sama nezapisuje.
- Prohlížení na stavbě (`FoundationBrowse`) kreslí tytéž části jako PDF, jen vcelku a podle přiblížení.
  Osobní kontrola je v zařízení (`ed.onsite.checks.<projekt>`), ne v projektu, sdílení ani historii.
  Drží otisk části, takže změna jiné části ji nezruší.

## Část 8c: přejímka na domech A a B (#298)

Vzorové domy jsou v `fixtures/foundation`, stavějí se jen příkazy. Dům A se staví i po krocích přes
MCP a oba výkazy se musí shodovat. Čísla jsou jen pro kontrolu výpočtů, nejsou to doporučené hodnoty.

| Dům B, nepravidelný s garáží      | Ručně                                                                  | Aplikace  |
| --------------------------------- | ---------------------------------------------------------------------- | --------- |
| plocha pasů bez dvojího započtení | 40,243 × 0,6 + 8,4 × 0,4 + 5,7 × 0,6 + 5 × 0,6 + 5,7 × 0,6 = 37,346 m² | 37,346 m² |
| beton hlavního pasu               | (40,243 × 0,6 − 0,09) × 0,8 = 19,245 m³                                | 19,245 m³ |
| zadní stěna garáže se stupněm     | 5,7 × 0,6 × 0,8 = 2,736 m³                                             | 2,736 m³  |
| deska s otvorem 600 × 400 mm      | (141,422 − 0,24) × 0,15 = 21,177 m³                                    | 21,177 m³ |
| štěrk mezi stěnami, 150 mm        | 121,489 × 0,15 = 18,223 m³                                             | 18,223 m³ |
| pásovina: obvod, 3 přesahy, vývod | 40,243 + 0,6 + 1,4 = 42,243 m                                          | 42,243 m  |
| zbytky sítě ze skladu, dvě vrstvy | 3 kusy, každý jen jednou                                               | 3 kusy    |

- Prodloužení garáže o 500 mm zneplatní desku, vrstvy pod ní a spodní síť. Horní síť s vlastní plochou,
  pasy, tvárnice, výztuž a zemnič zůstanou. Zamčený díl sítě i zamčený spoj nový návrh nechá na místě
  a Zpět vrátí předchozí stav i výkaz.
- Celý dům B se postaví za 0,2 s, výkaz trvá 0,03 s a návrh sítě do 0,1 s (kontejner, jeden běh).
  Opakovaný výpočet dá totéž, zrušený výpočet ani pozdní odpověď přijatý plán nezmění.
- Přejímka našla dvě chyby. Dvě vrstvy sítě počítaly se stejným zbytkem ze skladu. ID vzniklá v téže
  milisekundě měla náhodné pořadí, takže stejně postavený projekt mohl číslovat spoje U jinak.
- Značku z listu najde Ctrl+K i MCP `find_objects`. Kus (B1-R2-3, S1-T2) vede na svou část.

Limity: roh společný dvěma pasům s různou hloubkou patří tomu, který rozhoduje podle šířky a pořadí,
hlubší dno sousedního pasu se v něm nepřičte (v domě B 0,018 m³). Šikmý roh ztraceného bednění nemá
kladení, dokud nedostane vlastní detail. Domy A a B jsou umělé, na skutečné stavbě, vytištěném papíru
ani telefonu to vyzkoušené není. Přejímka kanalizace, radonu a dvojitých svorek z #298 čeká na část 9.

## Část 9: kanalizace KG, radon a dvojité svorky (#299 až #305)

### 9a Kanalizace ze skutečných dílů (#299 až #301)

- Profil hrdla, díl katalogu i sestava jsou data projektu (`packages/core/src/pipework.ts`). Aplikace
  žádné rozměry výrobce nepředvyplňuje. Díl bez zadané hloubky zasunutí se kreslí jen přibližně a
  přesný nářez pro něj není.
- Délka trubky je celková, nebo stavební. Kus 1000 mm se zasunutím 60 mm posune trasu o 940 mm.
- Díl navazuje na volný konec předchozího. Dvě hrdla ani dva hladké konce se nespojí. Otočení a
  výměna dílu zachovají navazující větev, dokud konec existuje.
- Otočení 0° míří v půdorysu doprava po směru od začátku sestavy. Koleno 90° na potrubí ve spádu se
  nakloní o tento spád.
- Střety se počítají v prostoru proti pasům, prutům, síti a jiným trasám. Prostup pasem potřebuje
  zapsané řešení, samotné zapsání nic neposuzuje.
- Návrh k cíli zkouší jen díly z katalogu. Pořadí je nejméně spojů, pak řezů, pak odpadu. Nejlevnější
  varianta se ukáže jen s úplnými cenami. Zamčený díl se neposune.
- Sestava může nahradit úseky odhadnuté trasy. Ty pak ve výkazu nejsou a v půdorysu jsou označené.
- Nákup ve výkazu, na listech i v MCP vychází z téhož nářezu. Těsnění dodané s dílem se nekupuje
  podruhé.
- Z Voda a odpady → Kontrola rozvodů i ze Stavba → Základy → Instalace se otevře stejná sestava.
- MCP: `service_check` s pohledy `pipeRuns`, `pipeParts`, `pipeFindings`, `pipeCuts` a `pipeCatalog`.
  Zápis jde jen příkazy `pipework.*` ke schválení, odemčení zůstává v aplikaci.

Limity: značky K1.3 se po vložení dílu doprostřed přečíslují. Tvar odbočky je z os a průměrů, ne ze
3D modelu výrobce. Hydraulika ani normový spád se neposuzují, porovnává se jen spád zadaný
v pravidlech projektu. Fixture `fixtures/pipework` je umělá, na skutečné stavbě to vyzkoušené není.

### 9b Odvětrání podloží (#302, #303)

- Potrubí používá stejné díly a skládání jako KG, jen s účelem radon a značkami R1.1. Podklady,
  pole a doklady jsou v `packages/core/src/radon.ts`, kontrola v `packages/geometry/src/radon.ts`.
- Pole jsou souvislé části vybrané propustné vrstvy mezi pasy, stěnami z tvárnic a ručními předěly.
  Rozděluje i konstrukce, která vrstvou prochází jen zčásti. Pole potvrdí uživatel, propojení dvou
  polí a výjimka chtějí důvod. Zbytky menší než 0,1 m² se nehlásí.
- Pole obsluhuje jen děrovaná trubka nebo odsávací místo, jehož střed v něm leží i výškou. Plná
  trubka ve stejném půdorysu nestačí.
- Cesta ven vede jen přes platné spoje dílů a výslovně navázané sestavy odvětrání. Kanalizace ani
  větrání se do ní nedostanou, ani když mají stejný průměr a místo.
- Tři informace jsou oddělené: napojená pole, prostupy bez úplného detailu a doložená účinnost.
  Zapsané měření aplikace ukáže, ale neposuzuje.
- Prostup odvětrání chce řešení, utěsnění a u desky i návaznost na izolaci. Navazující díly v téže
  desce jsou jeden prostup. U kanalizace se detail desky hlídá, jen když projekt odvětrání má.
- Pasivní způsob a příprava ventilátor neobjednají. Aktivnímu stačí koupit ho jednou, v potrubí,
  nebo jako prvek v Elektru. Výtlak je druhý konec výrobku.
- Doklad si pamatuje otisk provedení. Posun dílu, jiný výrobek nebo jiné řešení prostupu ho označí
  k prověření, dokud ho uživatel nepotvrdí pro nový stav.
- MCP: `service_check` s pohledem `radon`, zápis příkazy `radon.*` ke schválení.

Limity: výška nad střechou se měří svisle proti rovině střechy v projektu. Odstup od oken bere okna a
dveře v obvodových stěnách, střešní okna v projektu polohu nemají. Nízké místo se hledá z výšek dna,
úplně vodorovný úsek se nehlásí. Dosah větve, výkon ventilátoru ani těsnost se nepočítají. Ověřeno na
umělém domě `fixtures/radon`, ne na skutečné stavbě.

### 9c Dvojité svorky (#304, #305)

- Spoj má svůj přesah, polohu a osazení každé svorky. Bez výjimky je bere z provedení
  (`lapMm`, `axesMm`, délka těla svorky). Výpočet je v `packages/services/src/earth-clamps.ts`.
- Osa se měří od začátku přesahu. Rozteč, mezera a volné délky se jen dopočítají, neukládají se.
  Každou kótu jde přepsat a dopočítá se z ní osa (`clampDimEdit`).
- Kratší přesah svorky neposune. Co se nevejde, se ohlásí přesnou délkou, stejně překryv těl a vodič
  širší než svorka.
- Změna přesahu upraví délku jednoho vodiče právě jednou. Zamčený vodič se odmítne a nabídne se, že
  rozdíl převezme druhý konec.
- Svorka se dvěma šrouby je jeden kus. Neosazená svorka zůstane čárkovaně jako prázdná pozice a do
  objednávky nejde. Předvolba Dvě svorky dá těla do čtvrtin přesahu.
- Značky zůstaly U1 a U1-A, protože S1 už patří síti.
- Detail na obrazovce, montážní list i MCP kreslí stejné tvary a kóty (`earth-clamp-drawing.ts`).
- Požadavky projektu, výrobce a normy se vedou zvlášť (`earth-rules.ts`). Aplikace žádný nedodává.
  Normový se použije jen s úplným podkladem, jinak je výsledek neověřený. Rozdílné hodnoty se ohlásí
  jako rozpor a žádná se nevybere. Výjimka pro provedení chce jeho doložený zdroj.
- Přehled zdrojů ukazuje pro každý druh spoje, prostředí a původ, co je doložené a co chybí.
- Zapsaná kontrola si pamatuje stav spoje. Pozdější změna ji označí i na montážním listu.
- MCP: `earthing_check` s pohledy `clamps` a `rules`, zápis `earthing.setClamps`, `saveRule`,
  `removeRule` a `checkJoint` ke schválení.

Schéma projektu 80. Limity: výška těla svorky a svislá část vývodu jsou schematické, rozměry profilu se
čtou jen z jednoznačného označení (30 × 4, ⌀10). Detail se otevírá z plánu, ze seznamu i ze svislého
řezu, kde jsou vidět spoje do 250 mm od roviny řezu. Ověřeno na umělém příkladu `fixtures/clamps`, ne na skutečné stavbě.

## Otázky pro uživatele

- Čím má být určen vlastník objemu, když se potkají dva různé betony? Zatím rozhoduje šířka a
  aplikace na to upozorní.
- Bednicí plochy se počítají až po označení líců. Vyhovuje to, nebo mají být dlouhé strany zapnuté?
- Smí se tabule po délce i po šířce řezat bez omezení, nebo má mít nejmenší dořez výchozí hodnotu?
- Od kterého výrobce KG budete kupovat? S jeho technickým listem jde vyplnit profily hrdel a díly.
- Jaký nejmenší a největší spád ležaté kanalizace má projekt hlídat? Bez zadání se nekontroluje.
- Podle kterého projektu a vydání ČSN 73 0601 se bude odvětrání podloží dělat? Požadavky na odstupy
  vyústění a řešení prostupů jsou zatím nezadané a aplikace je proto neposuzuje.
- Kolik svorek na podélný spoj a na vývod požaduje váš projekt a podle které normy a vydání? Bez
  podkladu aplikace normu hlásí jako neověřenou.
- Jakou svorku a ochranu spoje použijete? Délka těla, největší šířka vodiče a spotřeba pásky jsou v
  technickém listu výrobce.
