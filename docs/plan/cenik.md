# Ceník a cena práce

Navazuje na [rozpocet.md](rozpocet.md). Cíl: ocenit rozpočet z nabídky dodavatele nebo ceníku a vidět,
odkud a jak stará cena je. Čtení a přiřazení je v `packages/electrical/src/price-list.ts`, čtení
sešitu v `packages/io/src/xlsx-read.ts`, CSV v `packages/catalog/src/csv.ts`.

## Rozhodnutí

- Ceny ze souboru se ukládají jako vlastní ceny položek (`materialPricesCzk`), celý ceník jedním
  krokem zpět (`price.set`). Soubor se do projektu neukládá.
- `priceInfo` drží datum a zdroj ceny. Starší ceny ho nemají a za zastaralé se neoznačí. Zastaralá je
  cena starší než 180 dní; je to volba aplikace, ne údaj z předpisu.
- Položka se hledá podle klíče (podklad k ocenění), objednacího kódu a shodného názvu. Podobný název je
  jen návrh, nezaškrtne se. Jiný průřez nebo proud se nenavrhne nikdy.
- Předem zaškrtnutá je jen jistá shoda se stejnou jednotkou. Ručně zadanou cenu přepíše bez zaškrtnutí
  jen soubor s klíčem. Cena za „100 m“ se přepočte na metr, balení se nepřepočítá.
- DPH se přepočte jen sazbou, kterou zadá uživatel. Sazba se nepředvyplňuje, pokud není v rozpočtu.
- Částka v jiné měně se nenačte a počítá se mezi řádky bez čitelné ceny.
- Cena práce: vlastní cena → pracnost v minutách × hodinová sazba → bez ceny. Pracnost aplikace
  nenabízí, ověřený zdroj hodnot nemáme.

## Omezení

- Starý formát XLS a PDF nabídky se nečtou.
- Historie cen se nevede, zůstává jen poslední cena.
- Verze schématu 53: starší verze aplikace soubor neotevře.
