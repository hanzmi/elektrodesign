# Řízení stavby a stavební deník

Stránka **Řízení** má části Přehled, Nabídky, Harmonogram, Rozpočet, Výdaje, Deník, Fotografie, Kontroly a Štítky. Další části popisuje [plán modulu](plan/rizeni-stavby.md).

## Poptávky a nabídky

- **Poptávka** je to, co sháníte. K ní patří oslovení dodavatelé a nabídky, které přišly, i na práce, které ve výkresu nejsou.
- **Stav nabídky:** poptáno, došla, jedná se, přijatá, nevybraná, dodavatel odmítl. Změny stavu a ceny zůstávají v historii nabídky.
- **Přijmout** jde jedna nabídka s cenou. Ostatní otevřené se označí jako nevybrané a přijatá nejde měnit, dokud přijetí nezrušíte.
- **Porovnání** je s DPH, v režimu firmy bez DPH. Nabídka v jiném základu bez zadané sazby se neporovná.
- Přehled připomene termín pro nabídky a platnost nabídky, která končí do 14 dnů.
- Příloha PDF je součástí projektu, záloh i souboru `.edc`.

Model je v `packages/core/src/tenders.ts`.

## Smlouvy a platby

Část **Smlouvy** v Řízení. Smlouvu založíte z přijaté nabídky, nebo novou.

- **Návrh a podpis:** bez data podpisu je smlouva jen návrh, do součtů a výhledu se nepočítá a nejde z ní platit.
- **Platební kalendář:** záloha, dílčí platba, doplatek a pozastávka. Splatnost je datum, nebo konec etapy z Harmonogramu. Dokud etapa neskončí, platba po ní není po splatnosti.
- **Zaplacení** se bere z přiřazené faktury. Bez faktury se zapíše den zaplacení; do celkových výdajů se taková platba nepočítá, dokud faktura nepřijde. Jedna faktura patří nejvýš k jedné platbě.
- **Vícepráce a méněpráce** mají dopad na cenu i termín. Do ceny a termínu smlouvy se počítají jen schválené.
- **Výdaje** ukazují plán, zasmluvněno, fakturováno a zaplaceno po etapách a výhled plateb po měsících.
- Částky smlouvy jsou v jednom základu DPH. Chybí-li sazba, druhý základ se nedopočítá a aplikace řekne, co v součtu chybí.
- Smlouvu s fakturovanou nebo zaplacenou platbou nejde smazat a přijetí nabídky, ke které smlouva je, nejde zrušit.
- **Předání** u podepsané smlouvy zapíše den předání, délku záruky v měsících a předané doklady či klíče. **Protokol PDF** obsahuje strany, cenu se schválenými změnami, předané věci, nepřevzaté vady smlouvy a místo pro podpisy. Co v projektu chybí, zůstane k ručnímu doplnění.
- **Konec záruky** se počítá od předání. Délku aplikace nenabízí, opište ji ze smlouvy. Přehled ho připomene 60 dní předem.

Model je v `packages/core/src/contracts.ts`, součty po etapách v `packages/electrical/src/site-cost.ts`.

## Kontakty

Část **Kontakty** v Řízení je jeden adresář firem a lidí.

- Kontakt má telefon, e-mail, adresu, IČO, obor a poznámku. Telefon a e-mail jdou otevřít klepnutím.
- Záznamy v projektu si kontakt najde **podle jména**: nabídky, smlouvy, faktury, úkoly, kontroly, vady a deník. Na velikosti písmen a mezerách nezáleží. Ukáže i kolik jich není dokončených.
- **Jména mimo adresář** jsou firmy a lidé, které už v projektu jsou. Přidáte je jako kontakt, nebo připojíte k existujícímu, když je stejná firma zapsaná dvakrát jinak.
- Přejmenování kontaktu doklady nemění. Dřívější jméno mu zůstane mezi dalšími podobami, takže se vazba neztratí.
- Pole s dodavatelem, řemeslníkem nebo odpovědnou osobou jména z adresáře napovídají. U nabídky a smlouvy se doplní i spojení, pokud je prázdné.

## Deník

Pracovní evidence stavby v projektu. **Není to zákonný elektronický stavební deník.** Podmínky pro takový režim jsou v #57 a nikdo je zatím neověřil.

- **Karta stavby** se vyplní jednou. Každá změna uloží, kdo a kdy ji zapsal a co bylo předtím.
- **Místo stavby** se vybere v kartě stavby na mapě ČÚZK: hledáním adresy, polohou zařízení nebo klepnutím. Mapa se načte až po otevření; ČÚZK tím vidí prohlížený výřez a hledanou adresu. Uložené místo určí nejbližší stanici pro počasí a jde z něj převzít zeměpisná šířka pro fotovoltaiku.
- **Denní zápis** předvyplní datum a autora. Tlačítko převezme z posledního hotového zápisu osoby, mechanizaci a opatření. Uložit pak jde až po potvrzení, že údaje platí i dnes. Práce, počasí, dodávky a události se nepřebírají.
- **Hodiny** se spočítají z času od–do a jdou přepsat (přestávka). Vlastní práce a placení řemeslníci se sčítají zvlášť, koncepty se nepočítají.
- **Chybějící údaje** se jen vypíšou, uložení nebrání.
- **Počasí** doplní naměřené hodnoty z vybrané stanice ČHMÚ: teplotu, srážky, sluneční svit a nárazy větru mezi 6. a 18. hodinou. Dnešek se obnovuje po 10 minutách, u starších měsíců je jen souhrn celého dne (srážky ČHMÚ měří od 7 do 7 h). Oblohu a vlastní poznámku zapíše uživatel, jeho text zůstane. Bez signálu nebo dat jde pokračovat ručně.
- **Stanice** je nejbližší k místu stavby, nebo ta, kterou uživatel vybere sám (vybraná má přednost). Při hledání stanice poloha zařízení neopustí, ČHMÚ dostane od Workeru jen číslo stanice a den. Hodnoty platí pro stanici, na stavbě mohou být jiné.

Model a pravidla jsou v `packages/core/src/site.ts`. MCP kartu, deník i faktury čte a mění jen se zvláštním souhlasem (`read_private_section`, příkazy `site.save` a `project.saveDiaryEntry`).

## Fotky a kontroly před zakrytím

- U fotky jde vyplnit druh instalace, stav před zakrytím nebo po něm, rozměry a verzi výkresu. **Klepnutí do půdorysu** doplní bod, místnost i nejbližší stěnu.
- Vybraná stěna nebo místnost ve výkresu má tlačítko **Fotky a kontroly**. Ukáže její fotky, dvojice před a po, kontroly a zápisy.
- **Souhlas se zakrytím** je samostatný krok. Nejde dát, dokud kontrola neproběhla, má neodstraněnou vadu nebo chybí, kdo ji provedl. Přidání fotky souhlas neznamená a změna kontroly ho zruší.
- Zápis ani fotku, na kterou odkazuje kontrola, nejde smazat.
- **Stáhnout deník PDF** vytvoří zápisy od nejstaršího s fotkami, kontrolami a číslovanými stranami. Koncepty vynechá. MCP tento soubor nevydá.

Model je v `packages/core/src/inspections.ts`, určení místa v `packages/geometry/src/site-place.ts`.

## Vady a nedodělky

Část **Vady** v Řízení, nebo **Fotky, kontroly a vady** u vybrané stěny či místnosti.

- U vady zapíšete, co je potřeba opravit, místo ve výkresu, kdo to opraví a do kdy. Fotky přidáte rovnou k ní, denní zápis není potřeba.
- **Opraveno** a **Převzít opravu** jsou dva kroky. Oprava, která nevyhovuje, se vrátí k opravě.
- Seznam ukazuje i vady z kontrol před zakrytím. Ty se mění v Kontrolách.
- Vadu jde přiřadit ke smlouvě. Smlouvu, ke které vady patří, nejde smazat.
- **Reklamace:** u vady předané smlouvy zapíšete den, kdy jste ji reklamovali. Seznam ukáže, do kdy záruka běží, a upozorní, když reklamace přišla po ní. Filtr Reklamace je ukáže všechny.
- **Soupis PDF** obsahuje právě zobrazené vady s fotkami, třeba jen vady jednoho řemeslníka podle hledání.
- Termín opravy připomene Přehled a neopravené vady jsou vidět i u kontaktu.

## Materiál a skutečné náklady

- Činnost a materiál v zápisu jde vybrat z rozpočtu. U připojené faktury tlačítko **převezme její položky do dodávek**. Množství faktura v projektu nemá, doplní ho uživatel a uloží až s celým zápisem.
- **Zůstatek** = dodáno − zabudováno, podle položky a jednotky, bez konceptů. Stejná dodávka z téže faktury ve více zápisech se označí ke kontrole, sama se neodečte.
- **Každá faktura se do výdajů počítá jednou**, ať je u kolika chce zápisů. Řemeslníci, půjčovné a doprava se zapisují jako výdaj bez faktury (peníze navíc), nebo jako část faktury (jen rozdělení).
- **Vlastní hodiny** a jejich ocenění stojí zvlášť a do výdajů nevstupují.
- **Odhad celkem** = výdaje + dosud nevyfakturovaný plán. Vypíše položky bez ceny, překročené položky a faktury bez položky rozpočtu, protože všechny tři odhad zkreslují.

Výpočet je v `packages/electrical/src/site-cost.ts`, příkazy v `packages/core/src/site-costs.ts`.

## Přehled a harmonogram

- Přehled ukáže aktuální etapu, výdaje, stav nabídek a **co se blíží**: úkoly s termínem, kontroly, které ještě neproběhly, a dokumenty nebo záruky končící do 60 dnů. Zápis, fotka, faktura a úkol jdou přidat odtud.
- **Etapy** od přípravy po kolaudaci jsou jen návrh, jde je přejmenovat, přeřadit i odebrat. Etapu, ke které patří zápis, odebrat nejde.
- U etapy jsou úkoly, rozpočet, dokumenty s platností, počet zápisů a fotek, vlastní hodiny a faktury. Faktura u zápisů více etap se nepočítá do žádné a vypíše se zvlášť.

- **Úkoly** jdou skládat do podúkolů v libovolné hloubce. Enter zapíše úkol a nabídne další. Úroveň a pořadí mění tlačítka v podrobnostech úkolu nebo Alt+Shift+šipka na jeho řádku.
- **Nadřazený úkol** přebírá termíny a postup z podúkolů. Jeho splnění označí i všechny podúkoly.
- **Časová osa** ukáže etapy s termínem, dnešek, milníky a návaznosti. Klepnutí na pruh otevře úpravu etapy.
- **Navazuje na** určí, po které etapě a s jakým odstupem má etapa začít. Začíná-li dřív, osa to napíše. Termíny změní až tlačítko **Posunout navazující etapy a úkoly**: posune jen plánované etapy, na později a i s jejich nesplněnými úkoly.
- **Úkol může navazovat na jiný úkol**, i z jiné etapy. Nastaví se v podrobnostech úkolu. Dokud předchozí úkol není splněný, je u něj napsáno, na co čeká. Tlačítko posunu posune i nezahájené úkoly a protáhne konec etapy, pokud se do ní nevejdou. Předem vypíše, co se změní.
- **Nástěnka** ukazuje úkoly všech etap jako karty ve sloupcích podle postupu, etapy, osoby nebo priority. Kartu přetáhnete, nebo jí vyberete sloupec. Přesun do Probíhají zapíše postup 50 %, pokud úkol žádný nemá.
- Dny jsou kalendářní, víkendy a svátky se nepřeskakují.

Model je v `packages/core/src/site-stages.ts`, výpočet termínů v `packages/core/src/site-schedule.ts`.

## Bez signálu

- Po prvním načtení a dokončeném stažení (asi 6 MB) jde aplikace otevřít i bez připojení. Funguje deník, fotky, náklady i PDF deníku. Ostatní části fungují offline, jen když se už dřív otevřely. Soubory vybírá `apps/web/offline.ts`, pravidla jsou v `apps/web/sw.js`. Data projektu tudy nejdou.
- **Rozepsaný zápis** se průběžně ukládá v prohlížeči i s fotkami. Po zavření stránky ho deník nabídne k dokončení.
- **Fotky** jsou součástí projektu, automatických záloh i souboru `.edc`. Všechno je ale jen v tomto prohlížeči, na jiné zařízení je dostane jen uložený `.edc`. Po uložení zápisu s fotkou aplikace požádá prohlížeč o trvalé úložiště; vyhovět nemusí.

## Štítky s QR kódem

- Záložka **Štítky** vytvoří PDF se štítky rozvaděčů, přístrojů a zařízení TZB. Po načtení telefonem se otevře aplikace, vybere prvek a tlačítko **Fotky a kontroly** ukáže záznamy jeho stěny nebo místnosti.
- Štítek obsahuje jen adresu aplikace a číslo prvku. Stavba musí být uložená v prohlížeči toho telefonu, jinak aplikace napíše, že prvek nenašla.
- Štítky tiskněte z adresy, kterou budete používat. Z náhledu nebo vývojového serveru by vedly tam.
- **Skutečné provedení** se zapisuje u fotky: rozměry, poznámka a verze výkresu. Výkres sám se podle ní nemění.

Kód vytváří `packages/io/src/qr.ts` bez další knihovny.
