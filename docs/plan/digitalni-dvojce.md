# Digitální dvojče domu (#342)

## Jak je to postavené

- Scéna se odvozuje z projektu: `visualScene` v `packages/geometry` leží na stejných tělesech jako
  technické 3D a řez (`sceneModel`, `sceneRoof`, `openingViews`). Bez DOM, takže ji čte i MCP.
- Tři oddělené stavy: projekt (`p.visual`, jen přes příkazy `visual.*`), uložené pohledy a porovnání
  slunce (taky v projektu, výkaz nemění) a dočasné zobrazení (`visual-state.ts`, nikam se neukládá).
- Obrazovka: Stavba → 3D → Vizualizace. Kameru sdílí s technickým 3D.

## A4 · Povrchy a materiály (#346)

- **Výrobek** je název ve výkazu, **materiál** jen vzhled. Změna materiálu množství nemění.
- Přednost: líc stěny nebo jedna střecha, pak místnost, pak typ plochy. Převzít od nadřazené vrátí
  dědění.
- Výrobek na líci se odečte z malby místnosti, takže se plocha nepočítá dvakrát. Vnější líce jsou
  nový druh povrchu Fasáda. Výrobek celé fasády jde zadat najednou, konkrétní líc má přednost.
- Čistá plocha líce nemá ostění. Pás stropní desky mezi podlažími se do fasády nepočítá.
- Textura se ukládá do souboru stavby podle obsahu (SHA-256), se zdrojem a licencí. Natočení a rozměr
  vzorku jsou v milimetrech od počátku projektu, po rozdělení stěny proto navazuje.

| Přejímka                                 | Výsledek                                          | Kde se hlídá          |
| ---------------------------------------- | ------------------------------------------------- | --------------------- |
| stěna 5 × 3 m, otvor 1,8 m², 200 Kč/m²   | 13,2 m², 2 640 Kč                                 | `visual-cost.test.ts` |
| barva beze změny výrobku, záměna výrobku | bez řádku navíc, −2 640 a +3 300 Kč               | `visual-cost.test.ts` |
| otevření offline, chybějící obrázek      | vazby a rozměr zůstanou, základní barva a hlášení | `visual3d.spec.ts`    |

## B1 · Realistický pohled (#347)

- WebGL 2 je výchozí. WebGPU je volba: před použitím se vykreslí zkušební plátno a při chybě pohled
  pokračuje přes WebGL s důvodem. **Obraz přes WebGPU jsme neviděli**, zkušební prohlížeč ho na plátno
  nedostane. Ověřený je právě návrat k WebGL.
- Úsporný režim vypne stíny a vyhlazování. Při pohybu klesne rozlišení, po zastavení se dopočítá.
- Měřeno v prohlížeči **bez grafické karty** (softwarové vykreslování), okno 920 × 505:

| Dům                | Trojúhelníky | První obraz | Snímek při pohybu | V úsporném režimu | Sítě a textury |
| ------------------ | ------------ | ----------- | ----------------- | ----------------- | -------------- |
| `twin/house.edc`   | 1 620        | 1,5 s       | 83 ms             | 50 ms             | 12 a 7         |
| `m4/reference.edc` | 768          | 1,2 s       | 83 ms             | 50 ms             | 12 a 7         |

- Deset přepnutí technického a realistického pohledu nechá stejný počet sítí i textur a stejný obraz.
- Štít pod střechou, terén a barvy bez materiálu doplňuje program, výkaz je nebere.

## B2 · Slunce (#348)

- Rovnice NOAA. Reference je nezávislý výpočet NREL SPA v knihovně pvlib 0.16.2 (1013,25 hPa, 10 °C),
  tolerance 0,03°:

| Místní čas a poloha                        | Azimut   | Výška   |
| ------------------------------------------ | -------- | ------- |
| 21. 6. 2027 12:00, 50° s. š. 14,5° v. d.   | 149,053° | 60,674° |
| 21. 12. 2026 10:00, 50° s. š. 14,5° v. d.  | 152,042° | 11,966° |
| 28. 3. 2027 18:00, 49,2° s. š. 16,6° v. d. | 260,806° | 11,951° |

- Šířku a natočení výkresu sdílí s fotovoltaikou, délka a pásmo přibyly. Bez nich je výsledek označená
  ukázka. Poloha se nikam neposílá.
- Stíny jsou obrazové, nejsou posouzením oslunění.

## B3 · Vlastní 3D modely (#349)

- Vstup je GLB, glTF s přílohami nebo ZIP. Vzdálené odkazy se nestahují, jen se vypíšou jako chybějící.
  Soubor se přeuloží do jednoho GLB a uloží podle obsahu (SHA-256), stejný model je ve stavbě jednou.
- Jednotka, osa nahoru, natočení předku a bod vložení se opravují v náhledu. Náhradní tvar má vždy
  rozměr modelu, takže chybějící soubor výkres ani kontrolu nerozbije.
- Model bez práva na předání zůstává v osobní knihovně prohlížeče. Do `.edc` ani do sdílené stavby
  se nepřibalí a program to řekne.
- Čteme vlastní čtečkou (`packages/io/src/glb.ts`) bez nové knihovny. Komprese Draco a Meshopt,
  animace a kosti podporované nejsou, soubor se odmítne nebo se to vypíše.

## B4 · Vybavení (#350)

- Kus má místnost podle polohy, výšku paty, zrcadlení, sestavu a vazby na prvky. Přesun sestavy je
  jeden krok a ID zůstávají.
- Kontrola hlásí průnik kusů, stěnu, dráhu dveří, zónu a zakrytou zásuvku. U každého nálezu je, jestli
  vychází z obrysu modelu, nebo jen z obálky. Kus bez výšky se bere až ke stropu. Nic se neposouvá samo.
- Do rozpočtu jde jen kus, který má zadaný výrobek.

## B5 · Pozemek (#351)

- Obrazovka Stavba → Pozemek. Výšky jsou vůči ±0 domu, terén se počítá jen mezi zadanými body.
- Navržený terén nahrazuje stávající uvnitř svého obrysu, stávající body drží okolí.
- Plochy se počítají v průmětu po odečtení domu, výřezů a zpevněných ploch, šikmá plocha zvlášť a jen
  když terén plochu celou pokrývá. Objem vrstev je průmět krát svislá tloušťka.

| Přejímka                                 | Výsledek                        | Kde se hlídá                          |
| ---------------------------------------- | ------------------------------- | ------------------------------------- |
| 20 židlí, model 1 m                      | jedna síť, 20 poloh, 1 000 mm   | `glb.test.ts`, `furniture.spec.ts`    |
| tři skříňky po 600 mm, kolize s dveřmi   | 1 800 mm, jeden krok, ID stejná | `equipment-check.test.ts`, stejný e2e |
| 0,5 m na 10 m, opačný směr, nulová délka | 5 %, −5 %, svislý skok          | `plot.test.ts`, `plot.spec.ts`        |
| 10 × 8 m s výřezem 2 × 3 m               | 74 m² v průmětu                 | `plot.test.ts`                        |

## C1 · Umělé světlo (#352)

- Svítivost, tok, příkon a skupiny jsou stejná data jako v okně Osvětlení, 3D je jen zobrazí. Mapa luxů
  je přímé světlo ve výšce povrchu, stěny a strop ukazují osvětlenost své plochy.
- Poměr kanálů CCT se dopočítá tak, aby směs měla zadanou teplotu. Bez zadané teploty se bere 2 700 K
  a 6 500 K, u jednobarevného světla 4 000 K, a program to označí jako náhradu.
- Mez výkonu platí pro celé světlo (`limitW`) a pro kanály (`channelLimitW`). Ubírá svit i příkon ve
  stejném poměru, délky kabelů ani výkaz nemění.
- Soubory svítidel: IES LM-63 typ C bez náklonu nebo s náklonem v souboru, a EULUMDAT se všemi pěti
  souměrnostmi. Typ A a B, odkaz na cizí soubor náklonu a neúplná tabulka se odmítnou s důvodem,
  nikdy se nenahradí obecnou křivkou.
- Světlo neprochází do vedlejší místnosti a vložené modely GLB lampy neosvětlují.

## C2 · Ovládání KNX (#353)

- Panel ve 3D řídí stejnou simulaci jako Řízení → Simulace. Adresy, zpětnou vazbu a časování počítá
  `knxSimulator`, zobrazení si nic nedomýšlí. Neznámý stav se vypíše.
- Na sběrnici ani do projektu se nic neposílá. Po vypnutí je projekt, EDC i výpis pro ETS stejný.

## C3 · Procházka (#354)

- Postava má poloměr 220 mm, výšku 1 750 mm a překoná schod do 350 mm, oči jsou ve 1 650 mm. Jsou to
  volby programu, ne normy.
- Překážky jsou stejná tělesa jako v technickém 3D. Zavřené dveře a okna drží, otevření je stav
  pohledu. Uložená kamera, která po změně stavby skončí ve stěně, se označí a nabídne nejbližší místo.

## C4 · Skryté rozvody (#355)

- Vrstvy a řez mění jen obraz. Počty, délky a ceny se odtud neberou, u dílu je napsané, odkud množství je.
- Větev jde po společných uzlech a spojích. Stejné místo v jiné výšce nic nespojí.
- Kolize přebírá prostorovou kontrolu, střety dílů potrubí a kontrolu prutů. Podlahové smyčky, sítě a
  skupiny prutů bez polohy se jen sečtou v seznamu toho, co nejde nakreslit.
- Řez rovinou umí jen WebGL.
- Sdílená stavba bez části Plán rozvody vůbec neobsahuje. Právo po jednotlivých profesích sdílení nemá.

| Přejímka                                     | Výsledek                          | Kde se hlídá                           |
| -------------------------------------------- | --------------------------------- | -------------------------------------- |
| dva pásky 2,5 m, 8 W/m, 800 lm/m             | 40 W a 4 000 lm, při 50 % půl     | `twinLight.test.ts`, `twin.spec.ts`    |
| 100 cd ve 2 m                                | 25 lx                             | `light-color.test.ts`                  |
| dva stisky KNX, vedlejší místnost            | svítí a nesvítí, vedle beze změny | `twinLight.test.ts`, `twin.spec.ts`    |
| zavřené a otevřené dveře, schody oběma směry | stop na ID dveří, průchod         | `walk.test.ts`, `mcpComposite.test.ts` |
| KG a radon, stejné X a Y, kolize prutů       | dvě větve, správná ID             | `hidden-lines.test.ts`                 |

## D1 · Sada výkresů (#356)

- Všechny listy kreslí `buildingSet` z jednoho projektu, ukládá se jen to, co z návrhu odvodit nejde:
  formát, razítko, čáry řezů, poznámky a vydané revize (`project.drawings`).
- Čísla listů, značky otvorů (O, D, V, P) a pořadí měřítek 1:50, 1:100, 1:200 jsou volby programu, ne
  norma. Bez zadaného řezu vede řez schodištěm, jinak středem domu.
- Vydáním se značky otvorů zafixují a uloží se otisk každého listu. Pozdější změna označí jen dotčené listy.
- Posun okna podél stěny na řezu vedeném příčně tímto oknem není vidět, dokud čára okno neopustí.
- Chybějící sever, terén nebo sklon se vypíšou, aplikace je neodhaduje.
- Výkresy nejsou projektová dokumentace podle vyhlášky: chybí skladby, požární řešení a detaily.

## D2 · PDF a DXF (#357)

- DXF je verze 2000 (AC1015) v ASCII. Návrh je v modelu 1:1 v mm, každý pohled jednou, pohledy vedle sebe.
  Listy jsou rozvržení se zamčenými výřezy v měřítku. Kóty jsou čáry a texty, ne objekty kót.
- České texty se píší jako `\U+XXXX`, což CAD převede. Názvy rozvržení jsou proto bez diakritiky.
- Zkoušeno: `ezdxf` 1.4 (audit bez chyb a oprav, vykreslení rozvržení, naměřeno 10 000 mm) a vlastní
  import DXF. AutoCAD ani jiný grafický CAD se nezkoušel.
- Soubor vzniká ve vlákně na pozadí. Zrušení nebo změna návrhu vlákno ukončí, neúplný soubor se nestáhne.
- Půdorysy profesí se přidávají jako listy E, S, Z, T, V, U a K se stejnou kresbou jako dosud.

| Přejímka                             | Výsledek                             | Kde se hlídá               |
| ------------------------------------ | ------------------------------------ | -------------------------- |
| referenční dům a malý přízemní dům   | 6 listů, bez prázdného patra         | `building-set.test.ts`     |
| dvě stejná okna, změna jednoho       | 2 ks, potom dvě skupiny              | `building-set.test.ts`     |
| posun okna, zmizelý prvek poznámky   | dotčené listy, poznámka v kontrole   | `building-set.test.ts`     |
| jeden DXF, úsečka 10 m, zpětné čtení | 6 rozvržení, 10 000 mm               | `building-set-dxf.test.ts` |
| PDF 1:100                            | úsečka 100,000 mm, text vyhledatelný | měřeno v PyMuPDF           |
| zrušený export, revize, zdroj prvku  | nic se nestáhne                      | `drawings.spec.ts`         |

## D3 · Předání modelu (#358)

- Domů → Exporty → Předat model domu: IFC4, GLB, nebo balíček pro Blender. Přes MCP `export_document`
  s dokumentem `building` a formáty `ifc`, `glb`, `zip`.
- GLB je v metrech v osách glTF: x doprava, y nahoru, z podle osy y výkresu. Počátek je posunutý na celé
  metry ke středu domu, posun je v souboru. Objekt nese ID prvku, druh a podlaží.
- Modely nábytku jsou v souboru jednou, kusy na ně odkazují. Model, který licence nedovoluje předat, a
  chybějící textury jsou v protokolu.
- Svítidla mají tok a barvu z návrhu. LED pásek se rozdělí na body po nejvýš 300 mm se stejným součtem.
- Osvětlenost Sluncem je obrazová: jasný den podle vztahu IES 127,5 klx · e^(−0,21 / sin h). Do výpočtů
  nevstupuje. Oblohu si v Blenderu uživatel nastaví sám, balíček žádný skript neobsahuje.
- Skrytí údajů nahradí název stavby, místností, prostupů, vybavení, střech a schodišť a z JPEG odstraní
  EXIF. Názvy podlaží, kódy výrobků a materiály zůstávají. Metadata v PNG a WebP se neodstraňují.
- Sdílená stavba předá jen části, které v ní jsou. Samostatné právo po profesích sdílení nemá.

| Přejímka                                   | Výsledek                                  | Kde se hlídá                              |
| ------------------------------------------ | ----------------------------------------- | ----------------------------------------- |
| stěna 5 000 mm, orientace                  | 5,000 m, strany jako na výkresu           | `house-model.test.ts`                     |
| GLB v Blenderu 5.3.1                       | dům 9,800 × 8,300 × 8,6 m, kamera, Slunce | zkouška 2. 1. 2027                        |
| IFC v IfcOpenShell, pravidla schématu      | 0 chyb, všechny tvary, dvě podlaží        | zkouška 2. 1. 2027                        |
| posun okna o 300 mm                        | všechna GlobalId stejná                   | `house-model.test.ts`                     |
| bez sítě, licence, chybějící textura, EXIF | soubor vznikne, protokol je uvádí         | `house-model.test.ts`, `handover.spec.ts` |

## D4 · Kvalitní obrázek (#359)

- 3D → Uložené pohledy → Kvalitní obrázek. Přes MCP `export_document` s dokumentem `image` a uloženým
  pohledem `viewId`.
- Obraz se počítá sledováním cest v `packages/geometry/src/path-tracer.ts`, bez knihovny a bez grafické
  karty, ve vláknech na pozadí. Stejné zadání dá stejný obraz při jakémkoli počtu vláken.
- Scéna je stejný model, jaký se předává do Blenderu (`houseScene`): plochy, textury, normálové mapy,
  nábytek, svítidla s tokem z návrhu a Slunce. Modely, které se nesmí předat dál, v obraze jsou.
- Sklo je tenká tabule s odrazem podle úhlu, stín přes něj projde zeslabený.
- Šum ubírá à-trous filtr řízený rozptylem (`film.ts`), po pásech, aby 4K nepotřebovalo další kopie filmu.
- Nastavení (čas, velikost, paprsky, odrazy, expozice, šum, svítidla) se uloží k pohledu při spuštění.
- Změna domu výpočet zahodí. Ukončit dřív jde po prvním celém průchodu.
- PNG má uvnitř údaje: revizi, kameru, čas, expozici, počet paprsků a odlišnosti od zadání.
- Obloha je jasná (IES: 800 + 15 500 · √sin h lx), pod obzorem klesá k 3,4 lx na konci občanského
  soumraku. Jsou to obrazové hodnoty a výpočet osvětlení je nepoužívá.

### Srovnání s Blenderem

Stejný dům, stejná kamera, 4 jádra bez grafické karty. Blender 5.3.1 Cycles s odšuměním OIDN.

| Scéna                         | Vlastní výpočet | Cycles         |
| ----------------------------- | --------------- | -------------- |
| den, 1920 × 1080, 32 paprsků  | 111 s, 793 MB   | 18 s, 2 026 MB |
| den, 3840 × 2160, 8 paprsků   | 217 s, 1 147 MB | 43 s, 4 521 MB |
| večer, 1920 × 1080, 8 paprsků | 82 s, 728 MB    | 32 s, 2 021 MB |

Vlastní výpočet měřený v Chromiu, kde stejný procesor kreslil i stránku, a s rovinou okolo domu, kterou
Cycles ve scéně nemá. Tvar, perspektiva a stíny odpovídají. Cycles je rychlejší a při málo paprscích čistší,
proto okno nabízí i balíček pro Blender. Vlastní výpočet nepotřebuje instalaci ani odeslání dat.

| Přejímka                                             | Výsledek                             | Kde se hlídá            |
| ---------------------------------------------------- | ------------------------------------ | ----------------------- |
| jas matné desky 0,5 pod oblohou, Sluncem a svítidlem | E · ρ / π s odchylkou do 7 %         | `path-tracer.test.ts`   |
| zavřená krabice na Slunci                            | uvnitř 0, otočené trojúhelníky totéž | `path-tracer.test.ts`   |
| únik z uzavřené místnosti                            | 0 ze 4 000 paprsků                   | `quality-image.test.ts` |
| odšumění                                             | jas do 5 %, zrno na třetinu          | `path-tracer.test.ts`   |
| zrušení, změna domu, předčasné ukončení              | bez smíchaného obrazu                | `quality-image.spec.ts` |

## E1 · Stavba v čase (#360)

- 3D → Vizualizace → Stavba v čase. Přes MCP `build_timeline`, změna postupu příkazem `build.savePlan`.
- Postup jsou kroky s částmi domu, návaznostmi a odkazem na etapu harmonogramu. Termín a stav krok nemá
  vlastní, bere je z etapy. Bez uloženého postupu platí 15 výchozích kroků; jsou to návrhy Claudea.
- Čas jde posouvat podle pořadí kroků, podle termínů, nebo ukázat jen kroky označené za hotové. Krok bez
  termínu se podle dne nikdy nebere za hotový.
- Stav „hotovo, má zápis v deníku" vyžaduje hotovou etapu a aspoň jeden uložený zápis k ní.
- Dokud nestojí deska, kreslí se terén průhledně. Sítě jsou v obraze obdélník s úhlopříčkou jako na
  kladečském plánu.
- Posun v čase a odkrytí částí je stav pohledu. Jeden prvek jde přeřadit kliknutím na něj ve 3D.
- Klient MCP dostane termíny, názvy etap a zápisy jen se souhlasem k deníku.

| Přejímka                        | Výsledek                                        | Kde se hlídá                                       |
| ------------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| před betonáží a po ní           | zemnič a sítě vidět, deska jde skrýt a vrátit   | `build-timeline.test.ts`, `build-timeline.spec.ts` |
| přetáčení tam a zpět            | projekt beze změny, součet kroků = celý dům     | `build-timeline.test.ts`                           |
| změna termínu, krok bez termínu | posune jen svou etapu, bez termínu nikdy hotový | `build-timeline.test.ts`                           |
| kruh v návaznostech             | nejde uložit ani přes MCP                       | `build-plan.test.ts`, `mcpComposite.test.ts`       |

## E2 · Prezentace domu (#361)

- 3D → Uložené pohledy → Prezentace. Přes MCP `presentation`, nastavení příkazem `visual.savePresentation`.
- Snímek je čistá funkce projektu, nastavení a pořadí (`packages/electrical/src/presentation.ts`). Náhled,
  export i MCP volají totéž, proto se neliší.
- Půdorys i dům kreslí jedna kamera. Kresba jsou čáry skutečného listu A101 v souřadnicích projektu, kóty
  a ostatní listy jsou ze sady výkresů. Roh domu při přechodu do prostoru v obraze stojí.
- Prezentace běží ve vlastním vlákně. Zrušení vlákno ukončí a tím uvolní plátna, kodér i snímky.
- Video: kodér prohlížeče (WebCodecs), nejdřív H.264, jinak VP9. Kontejner MP4 zapisuje
  `packages/io/src/mp4.ts` bez knihovny. Bez kodéru zbývají snímky JPEG v ZIP po 240 kusech.
- Světlo svítidel se přičítá k dennímu ze stejného výpočtu jako mapa luxů. Večer se expozice zvedne
  2,4krát; je to obrazová volba.
- Procházka jde po uložených pohledech z procházky, jinak po třech největších místnostech. Kamera v místnosti
  stojí a rozhlíží se, mezi místnostmi je střih, takže neprochází stěnou.
- Skryté osobní údaje: název stavby, adresa, investor, autor, jména místností a poznámky ve výkresech.

| Přejímka        | Výsledek                                         | Kde se hlídá                                   |
| --------------- | ------------------------------------------------ | ---------------------------------------------- |
| 36 s při 30 fps | 1 080 snímků, první i poslední hotový obraz      | `presentation.test.ts`, `presentation.spec.ts` |
| titulky         | 5 % od stran, 8 % odspodu, i na výšku            | `presentation.test.ts`                         |
| referenční roh  | stojí na 9 desetinných míst                      | `presentation.test.ts`                         |
| posun okna      | jiná kresba, fasáda i revize, v klipu jediná     | `presentation.test.ts`                         |
| zrušení exportu | nový export jde hned spustit, projekt beze změny | `presentation.spec.ts`                         |

## E3 · Celková přejímka (#362)

Postup, výsledky, měření, nálezy a omezení: [prejimka-dvojcete.md](prejimka-dvojcete.md).
