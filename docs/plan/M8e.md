# M8e – import projektu ETS (.knxproj) zpět do návrhu

Zdroj:

- SPEC US-09: KNX integrátor exportuje skupinové adresy do ETS, aby je nezakládal ručně.
- SPEC Mimo rozsah v1: „konfigurace KNX zařízení (jen export skupinových adres pro ETS)“. Import zpět konfiguraci nepřidává, jen převezme adresy a názvy, které integrátor v ETS upravil.
- Rozhodnutí uživatele (18. 12. 2026):
  - import slouží k synchronizaci zpět, ne k založení projektu z ETS;
  - projekty chráněné heslem zatím ne.

## Co dnes je

- Model: `GroupAddress` (cíl + funkce → adresa `H/S/P` a název), `BusLine` (oblast.linie), `BusMember` (fyzická adresa = oblast.linie.index).
- Export: `groupAddressCsv` (`packages/electrical/src/knx-export.ts`), datový typ odvozený z funkce (spínání 1.001, stmívání 3.007, žaluzie 1.008, scéna 17.001).
- Zařízení do ETS neexportujeme (ETS je z CSV neumí načíst). Integrátor je v ETS zakládá sám, s vlastními názvy. Spárovat je proto jde spolehlivě jen podle fyzické adresy.
- ZIP čte `fflate` (MIT, už v `docs/LICENSES.md`). Šifrovaný archiv (AES) nečte.

## Formát .knxproj (ETS5 a ETS6)

- ZIP. V kořeni `knx_master.xml` (jmenný prostor `http://knx.org/xml/project/NN` určuje verzi schématu) a složka projektu `P-XXXX/` s `0.xml` a `project.xml`.
- Chráněný projekt má místo složky vnitřní `P-XXXX.zip` šifrovaný AES. Ten ohlásíme srozumitelnou chybou: „Projekt je chráněný heslem, exportuj ho v ETS bez hesla.“
- `0.xml` → `Project/Installations/Installation`:
  - `Topology/Area[@Address]/Line[@Address]/(Segment/)DeviceInstance[@Address, @Name, @Description, @ProductRefId]`. Fyzická adresa = oblast.linie.zařízení. Zařízení bez adresy (nenaprogramované) se přeskočí s upozorněním.
  - `GroupAddresses/GroupRanges/GroupRange…/GroupAddress[@Address, @Name, @DatapointType, @Description]`. `Address` je číslo 0–65535 → `H/S/P` = (a >> 11) / ((a >> 8) & 7) / (a & 255).
  - `Locations` (budova, podlaží, místnost, rozvaděč) jen pro zobrazení v přehledu, nic z nich nezakládáme.
- ETS4 (schéma ≤ 11, `Project.xml`) nepodporujeme, ohlásíme verzi.

## Cíl a akceptace

- **C1 – čtení (`packages/io/src/knxproj.ts`, test-first):** `readKnxproj(bytes) → { schema, projectName, lines[], devices[], groupAddresses[], warnings[] }`. Čisté funkce, bez DOM (XML parsuje malý vlastní čtečkou elementů a atributů, protože `DOMParser` v Node testech není; obsah ETS XML je jednoduchý).
- **C2 – porovnání (`packages/electrical/src/knx-sync.ts`, test-first):** `diffKnxproj(project, ets) → KnxSyncPlan` s položkami:
  - **Skupinové adresy:** párování nejdřív podle adresy, pak podle shodného názvu.
    - Změněný název v ETS → návrh přejmenovat u nás.
    - Změněná adresa (spárováno názvem) → návrh změnit adresu u nás.
    - Jiný datový typ, než odpovídá funkci → jen upozornění.
    - Adresa jen v ETS → jen v přehledu (nemá u nás cíl, nezakládáme).
    - Adresa jen u nás → jen v přehledu („v ETS chybí“).
  - **Zařízení a linie:** párování podle fyzické adresy.
    - Spárované: ukáže se název z ETS vedle našeho označení. Nic se nemění.
    - Fyzická adresa jen v ETS nebo jen u nás → jen v přehledu.
    - Linie jen v ETS → jen v přehledu.
  - Zamčené entity (`locked`) se do návrhu změn nedostanou, v přehledu jsou označené jako zamčené.
- **C3 – použití změn (příkaz `knx.sync.apply`):** jeden příkaz s vybranými položkami, jedno zpět/vpřed. Kontrola kolize adres se dělá až po všech změnách, takže projde i prohození dvou adres. Původ změněných entit = `manual` (změnu potvrdil uživatel), zamčené se odmítnou.
- **C4 – UI (pohled KNX):**
  - tlačítko „Načíst z ETS (.knxproj)“ vedle exportu CSV;
  - dialog s přehledem ve třech skupinách (Změny k převzetí se zaškrtávátky, Upozornění, Jen v ETS / jen u nás);
  - „Převzít vybrané“. Texty česky přes i18n.
- **C5 – testy:**
  - fixtures `fixtures/knxproj/` se syntetickými projekty (ETS6 schéma 21, ETS5 schéma 20, chráněný, ETS4) sestavené skriptem z XML, bez reálných dat;
  - unit testy čtení, převodu adres, párování a příkazu včetně prohození adres a zamčené entity;
  - e2e: export CSV, úprava fixture, import, převzetí, zpět.

## Mimo rozsah

- Zakládání prvků, aktorů a linií z ETS.
- Parametry zařízení, komunikační objekty a jejich vazby na adresy (jen počet vazeb do přehledu, pokud bude snadné).
- Projekty chráněné heslem a ETS4.
- Export zpět do `.knxproj`.

## Otázky

Uživatel 18. 12. 2026 odsouhlasil plán s navrženými odpověďmi: Q1 jen syntetické soubory, Q2 přednost má název z ETS (výchozí zaškrtnuto), Q3 fyzické adresy jen v přehledu.

- **Q1 – reálný soubor:** máš vlastní `.knxproj` z ETS5 nebo ETS6, na kterém import ověřím? Zůstane jen lokálně (jako `fixtures/dum-01`, do repozitáře nepůjde). Bez něj otestuju jen syntetické soubory podle dokumentace formátu.
- **Q2 – název po importu:** když integrátor v ETS přejmenuje adresu a my mezitím taky, má mít v návrhu změn přednost ETS (výchozí zaškrtnuto), nebo náš název (výchozí nezaškrtnuto)? Navrhuji ETS, protože je to poslední stav na stavbě.
- **Q3 – fyzické adresy:** má import umět i opačný směr pro zařízení, tedy převzít fyzickou adresu z ETS k našemu prvku, který ručně spáruješ (např. tlačítko „Koupelna“ v ETS = náš T12)? Navrhuji zatím ne, jen přehled.
