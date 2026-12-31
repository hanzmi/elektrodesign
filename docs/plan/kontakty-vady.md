# Kontakty, vady a záruky (krok 6)

Každá část má vlastní pull request a je použitelná sama.

1. **Kontakty.** Jeden adresář firem a lidí.
2. **Vady a nedodělky** mimo kontroly před zakrytím: fotka, místo, kdo a do kdy opraví.
3. **Předání a záruky.** Předávací protokol, konec záruky a reklamace.
4. **Úkoly.** Návaznosti mezi jednotlivými úkoly a nástěnka se sloupci.

## 1. Kontakty

- Kontakt je firma nebo osoba: jméno, kontaktní osoba, obor, telefon, e-mail, adresa, IČO, DIČ, oprávnění a poznámka.
- **Vazba je jméno.** Nabídky, smlouvy, faktury, úkoly, kontroly, deník i účastníci stavby dál drží jméno tak, jak bylo zapsáno. Adresář je podle něj najde. Dosavadní data se proto nepřevádí a doklady se přejmenováním kontaktu nezmění.
- Kontakt má i další podoby jména. Při přejmenování si starou podobu nechá, aby o dřívější doklady nepřišel.
- Jména z projektu, která v adresáři chybí, aplikace nabídne k přidání nebo připojení k existujícímu kontaktu.
- Pole se jménem dodavatele, řemeslníka nebo odpovědné osoby jména z adresáře napovídají.
- Adresář je soukromý údaj, MCP ho čte a mění jen se zvláštním souhlasem.

Mimo rozsah: načtení firmy z ARES, výměna s adresářem telefonu, adresář společný pro víc projektů.

## 2. Vady a nedodělky

- Vada má popis, místo (podlaží, místnost, stěna, bod), druh práce, kdo ji opraví, termín, smlouvu a vlastní fotky.
- Stavy: k opravě, opraveno, převzato. Převzetí je samostatný krok, opravu jde vrátit.
- Vady z kontrol před zakrytím zůstávají u kontroly, protože na nich závisí souhlas. Seznam je jen ukazuje.
- Soupis PDF z právě zobrazených vad.

## 3. Předání a záruky

- Smlouva má délku záruky v měsících a seznam předaných věcí. Konec záruky je den předání plus zadaný počet měsíců; délku aplikace nepřednastavuje.
- Předávací protokol PDF vzniká ze smlouvy: strany, cena se schválenými změnami, předané věci, nepřevzaté vady smlouvy a podpisy. Chybějící údaje jsou k ručnímu doplnění.
- Reklamace je vada se dnem uplatnění. Včasnost se posuzuje podle něj, ne podle dneška.
- Prošlá záruka se už nepřipomíná.

Mimo rozsah: odeslání reklamace e-mailem, různé záruky pro části jedné smlouvy.

## 4. Úkoly: návaznosti a nástěnka

- Úkol má seznam předchozích úkolů s odstupem ve dnech, i z jiných etap. Návaznost nadřazeného úkolu platí pro celou větev.
- Uložení odmítne kruh. Do pořadí patří i etapy a nadřazené úkoly, takže úkol nemůže navázat na vlastní nadřazený úkol ani jít proti návaznosti etap.
- Posun hýbe jen nezahájenými úkoly, na později a se stejnou délkou. Konec etapy se protáhne, jen když se do ní posunutý úkol nevejde. Protažení pak posune i navazující etapy.
- Nástěnka má jen koncové úkoly. Sloupce jsou podle postupu, etapy, osoby nebo priority a přesun karty změní jen tento údaj.
- Přesun do Probíhají zapíše postup 50 % jako MS Planner.

Výpočet je v `packages/core/src/site-schedule.ts` a `site-board.ts`, verze schématu 61.

Mimo rozsah: jiné druhy návazností než konec–začátek, vlastní sloupce, úkoly mimo etapy.
