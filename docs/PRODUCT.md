# ElektroDesign · od půdorysu k nabídce

První stavbou je vlastní rodinný dům. Stavebník připraví rozmístění, elektrikář zkontroluje proveditelnost a rozpočtářka ocení množství bez přepisování výkresu. Změnu jednoho pokoje musí všichni dohledat v témže projektu. Technické detaily popisuje [specifikace](SPEC.md).

## Pořadí dodávek a podmínky dokončení

1. **Moje stavby.** Uživatel založí pojmenovanou stavbu, najde ji podle názvu nebo půdorysu a vrátí se k ní i po restartu. Dva projekty stejného jména ani opakovaný import souboru se nepřepíšou. Při chybě zápisu zůstane práce otevřená pro export.
2. **První místnost.** Nabídnout ukázkový dům, vlastní podklad s kalibrací a ruční kreslení. Jednoduché prostředí ukazuje vždy další krok a jeho výsledek. Profesionální režim zpřístupní odborné panely nad stejnými daty. Každou základní akci musí jít provést myší, vrátit a zopakovat.
3. **Dům v prostoru.** Zarovnat podlaží vlastního domu. Nejdříve ověřit čelní pohled kuchyňské stěny včetně výšek otvorů, nábytku a zásuvek podle skutečných rozměrů. Pak doplnit konstrukce, prostupy, řezy a 3D. Změna v půdorysu se musí promítnout do všech pohledů.
4. **Elektro po místnostech.** Z vybraných spotřebičů nabídnout seznam připojení. Ukázat změny před potvrzením. Odlišit chybějící údaje, doporučení a [ověřené kontroly](OVERENI-NOREM.md). Zahrnout stávající slaboproud a rack. Před realizací ověří výkres a výkaz nezávislý odborník.
5. **Rozpočet.** Začít jednou kuchyní. Z řádku rozpočtu zvýraznit jeho zdroje ve výkresu a obráceně. Rozlišit materiál, práci, rezervu, DPH, nákupní a prodejní ceny. Neoceněnou položku jasně označit. Po změně počtu zásuvek zachovat ruční ceny a ukázat rozdíl proti předchozí nabídce. Ověřit shodu výkazu s ručním soupisem a exportem XLSX a PDF.
6. **Placený pilot.** Až po ověření použitelnosti zavést účty, zálohy s otestovanou obnovou, izolaci dat zákazníků, oprávnění ke sdílení, export po skončení licence a platby. Nepublikovat soukromé podklady domu. Vyzkoušet s 20 lidmi a ověřit ochotu 10 z nich skutečně zaplatit.
7. **Realizace.** Fotografie před zakrytím svázat se stěnou, datem a verzí výkresu. Přidat záznamy prací, doklady a skutečné náklady. Před označením za zákonný stavební deník ověřit příslušné požadavky.
8. **Další profese.** Rekuperace jako první zkouška společného prostorového modelu, poté voda, kanalizace, vytápění a výměry konstrukcí. Správu více zakázek, lidí a faktur rozvíjet podle pilotních firem.

## Hranice modulů

- Jádro vlastní stabilní identifikátory, příkazy a historii. Geometrie spravuje společný model podlaží, stěn a otvorů. Pohledy odvozují polohy ze stejného modelu. Posun příčky označí dotčené vazby všech profesí k přepočtu.
- Každá profese odpovídá za vlastní sítě, pravidla a výkaz. Pro rozpočet poskytne zdrojová ID, kód položky, množství, jednotku a stav úplnosti. Ceník a ruční úpravy držet zvlášť. Vydaná nabídka uchovává verzi množství i cen.
- Identita lokálního dokumentu je oddělená od ID v přenosném souboru .edc. Knihovna patří do ukládací vrstvy aplikace. Budoucí cloud přidá vlastníka, oprávnění a revize. Při konfliktu se žádná verze tiše nepřepíše.

## Jak rozhodnout o další investici

Pozorovat samostatnou práci pěti začátečníků včetně rozpočtářek. Bez nápovědy moderátora mají založit stavbu do minuty, nakreslit nebo importovat místnost, umístit tři prvky, opravit chybu, přepnout projekt a znovu jej najít. Zaznamenat čas a místa, kde potřebovali pomoc. Při méně než čtyřech úspěších zopakovat návrh rozhraní před rozšiřováním funkcí.

Ceny jsou hypotéza. Ověřit limit 40 vložených elektroprvků zdarma, přibližně 100 USD za jednu stavbu a 10 USD měsíčně pro opakované zakázky. Do limitu nezahrnovat geometrii ani automatické trasy. Otevřené otázky pro pilot jsou rozsah cloudového uložení po jednorázové platbě a podoba ceníků skutečných dodavatelů.
