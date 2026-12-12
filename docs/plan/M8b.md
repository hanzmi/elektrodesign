# M8b – Výkres podlaží v měřítku (PDF/SVG)

Zdroj: SPEC Výstupy a exporty. Řádek „Výkres podlaží“ vyžaduje PDF (A4/A3, měřítko) a SVG s obsahem:
stěny, prvky se značkami, výšky, označení obvodů, trasy, legenda a razítko. DXF patří do fáze 2.
Každý tiskový výstup nese datum, verzi projektu, verzi profilu pravidel a právní poznámku.
Akceptace M8 v SPEC: „PDF výkresy podlaží v měřítku“.

Mimo M8b:

- čelní pohled a štítky rozvaděče, tabulka obvodů → M8c;
- DXF → fáze 2;
- GLB → později.

## Co dnes je

- Hotové exporty:
  - soupis materiálu a kabelová tabulka (XLSX);
  - skupinové adresy pro ETS (CSV);
  - jednopólové schéma (SVG/PDF, M8a).
- `@ed/io/vector` zapisuje vektorové listy (`line`, `circle`, `rect`, `text`) do SVG a PDF (pdf-lib, Noto Sans).
  Neumí vyplněný mnohoúhelník ani oblouk.
- Půdorys se kreslí jen v UI (react-konva). České značky prvků jsou v `apps/web/src/editor/symbols.tsx`
  jako komponenta React. Export je proto nemůže použít.

## Cíl a akceptace

- **C1:** Pro zvolené podlaží vznikne list v měřítku (rozměr na papíře = skutečnost / měřítko) s:
  - rámečkem;
  - grafickým měřítkem;
  - šipkou severu (jen pokud ji model má, jinak bez ní).
- **C2:** Stěny jsou plné (řez) podle tloušťky. Otvory jsou vynechané v řezu. Dveře mají křídlo a oblouk otevírání, okna rám.
- **C3:** Místnosti mají název a plochu, a to jen tehdy, když je model má (nic se nedomýšlí).
- **C4:** Prvky se kreslí stejnou značkou jako na obrazovce, natočené od stěny. U prvku je:
  - označení obvodu (štítek z `circuit-labels`, např. `FA12.3`);
  - montážní výška, pokud se liší od výchozí pro kategorii (viz Q49).
- **C5:** Trasy a stoupačky jsou čárou podle typu (silová / slaboproudá / KNX), bez délek.
- **C6:** Legenda obsahuje jen značky použité na listu, s popisem z i18n.
- **C7:** Razítko obsahuje projekt, podlaží, měřítko, datum, verzi projektu, profil pravidel a právní poznámku. Podoba je stejná jako v M8a.
- **C8:** Export „Výkres podlaží (PDF / SVG)“ je dostupný pro aktuální podlaží a v Domů → Export pro všechna podlaží (jeden PDF, list na podlaží).
- **C9:** Geometrie výkresu je čistá funkce v doménovém balíčku s testy. Obrazovka a export kreslí stejné značky, takže si neodporují.

## Návrh řešení

1. **Značky do domény** (`packages/electrical/src/plan/symbols.ts`):
   - Geometrie 18 značek se přenese z `symbols.tsx` jako čistá data v jednotkách U: čáry, oblouky, kruhy, výplně, texty.
   - `CzechSymbol` (konva) bude jen vykreslovat tato data. Vzhled na obrazovce se nezmění; ověří to stávající e2e a screenshot před a po.
   - Unit testy: každá značka má geometrii a obalový rámec odpovídá `DEPTH`.
2. **Geometrie listu** (`packages/electrical/src/plan/floor-drawing.ts`):
   - Funkce `floorDrawing(project, floorId, opts)` → `VectorSheet[]` v mm papíru.
   - Postup:
     - transformace modelu (mm) → papír (měřítko, posun, y dolů);
     - obrysy stěn z `@ed/geometry` (už počítá zkosené rohy);
     - otvory, místnosti, prvky a štítky, trasy;
     - legenda a razítko.
   - Test-first nad fixture z `/fixtures` (malý byt): počty položek, měřítko (stěna 4 m při 1:50 = 80 mm), štítky obvodů, legenda jen použitých značek, prázdné podlaží.
3. **io:**
   - `VectorItem` se rozšíří o `polygon` (výplň + obrys) a `arc`, a to v SVG i PDF (pdf-lib `drawSvgPath`).
   - Přibudou dva nové styly čar: řez stěny a trasa slaboproudu.
   - Testy v `vector.test.ts`.
4. **web:**
   - Ribbon Půdorys → „Export výkresu“ (PDF/SVG) s volbou měřítka a formátu.
   - V Domů → Export „Výkresy podlaží“.
   - Načítá se líně jako v M8a.
   - Texty přes i18n.
5. **e2e:** místnost, zásuvka a vypínač se dvěma obvody → export SVG obsahuje štítek obvodu, právní poznámku a měřítko `1:50`.
   PDF se stáhne a není prázdné.

## Nové závislosti

Žádné. Stačí pdf-lib, fontkit a Noto Sans z M8a.

## Otázky

- **Q47 – Měřítko a formát:** Návrh: měřítko volí uživatel (1:50 / 1:100), výchozí 1:50. Formát A3 na šířku, a když se podlaží nevejde, nabídne se A2 nebo 1:100 (žádné dělení na více listů). Alternativa: měřítko a formát automaticky podle velikosti podlaží.
- **Q48 – Co je na listu:** Návrh: stavební podklad z modelu (stěny, otvory, místnosti), elektro prvky, trasy, štítky obvodů. Nábytek a importovaný podklad (PDF/rastr) se nekreslí. Alternativa: volitelné vrstvy (zaškrtávátka v dialogu exportu).
- **Q49 – Výšky:** Návrh: výšku psát u prvku jen tehdy, když se liší od výchozí výšky kategorie, a výchozí výšky uvést v legendě. To odpovídá výkresu ELMER: výška jen u výjimek a poznámka. Alternativa: výška u každého prvku.
- **Q50 – Přesun značek do domény:** Souhlasíš s přesunem geometrie značek z UI do `packages/electrical` (krok 1)? Je to podmínka pro C9. Jinak by export měl vlastní kopii značek.

## Rozhodnutí (odpovědi 2026-12-12)

- **Q47:** Měřítko volí uživatel (1:50 / 1:100, výchozí 1:50), formát A3 na šířku. Když se podlaží nevejde, nabídne se A2 nebo 1:100.
- **Q48:** Pevná sada: stěny, otvory, místnosti, elektro prvky, trasy a štítky obvodů. Bez nábytku a importovaného podkladu.
- **Q49:** Výška se u prvku píše jen tehdy, když se liší od výchozí výšky kategorie. Výchozí výšky jsou v legendě.
- **Q50:** Geometrie značek se přesune do `packages/electrical`; UI ji jen vykreslí.

## Upřesnění při realizaci

- **Trasy:** model nerozlišuje silové a slaboproudé trasy (jen způsob uložení). Všechny trasy se proto kreslí jednou čárkovanou čarou. Stoupačka má značku kroužku s úhlopříčkou.
- **Oblouky:** oblouky (otevírání dveří, kalichy značek) se do listu ukládají jako lomené čáry. `@ed/io` proto potřebuje jen vyplněný mnohoúhelník, ne samostatný oblouk.
- **Výchozí výška:** bere se stejně jako v editoru (`defaultHeightMm`): z položky katalogu, jinak z nastavení projektu podle kategorie.
- **Severka:** model sever nemá, proto se nekreslí.
- **Prvky bez české značky** (KNX, okenní kontakt) mají na výkrese kroužek. V legendě jsou uvedené pod názvem kategorie.
