# Sdílení stavby pro více lidí

Krok 8 plánu vývoje, část 2. Rozhodnutí uživatele z 2026-12-31: stavbu bude používat více lidí
společně, s pozvánkami a právy. Sdílení se zapíná u jednotlivé stavby, bez něj z prohlížeče nic
neodchází.

## Lidé a pozvánky

- **Bez e-mailu a hesla.** Správce zadá jméno a práva a pošle odkaz nebo QR kód. Odkaz platí 7 dní
  a pro jedno zařízení. Otevřením dostane zařízení vlastní heslo.
- Další zařízení si přidá každý sám odkazem pro sebe. Práva patří člověku, ne zařízení.
- Správce vidí a upravuje vše, zve lidi, mění práva a ukončuje sdílení. Správců může být víc, poslední
  odejít nemůže.
- Odebraný člověk přijde o přístup na všech zařízeních. Co už má stažené, mu zůstane.

## Práva a části stavby

| Část              | Co v ní je                                                           | Práva                 |
| ----------------- | -------------------------------------------------------------------- | --------------------- |
| Výkres a návrh    | půdorys, instalace, výpočty, nastavení, název stavby                 | čte, upravuje         |
| Záznamy ze stavby | deník, etapy, kontroly, vady, údržba, měřiče, kontakty, karta stavby | nevidí, čte, upravuje |
| Peníze a smlouvy  | ceny, rozpočet, objednávky, poptávky, smlouvy, faktury, výdaje       | nevidí, čte, upravuje |

- Rozdělení je v `packages/core/src/share-parts.ts`. Nové pole projektu tam musí přibýt.
- Rozpočet etapy, vazba vady a deníku na smlouvu nebo fakturu a pořizovací cena fotovoltaiky leží
  uvnitř ostatních částí, patří ale k penězům. Kdo peníze nevidí, má místo nich prázdno a jeho úpravy
  je nesmažou.
- Peníze odkazují na etapy a kontakty, proto s nimi jde vždy aspoň čtení záznamů.
- Volný text (poznámky, popis práce) a fotky se neprohledávají. Cena napsaná do poznámky je vidět.
- Krok, který by změnil část bez práva zápisu, odmítne `History.guard`. Server zápis hlídá znovu.

## Šifrování a server

- Každá část má vlastní klíč (AES-GCM). Klíč je v odkazu za `#`, takže ho server nedostane. Z klíče
  k penězům jde odvodit klíč k záznamům a z něj klíč k výkresu, opačně ne. Odkaz proto nese jediný
  klíč podle práv a vejde se do QR kódu. S nově přidanou částí vzniká nový odkaz.
- Server (`worker/share.ts`) drží zašifrované části, přílohy a jména. Zná velikosti, časy a práva,
  z hesel jen otisky.
- Klíč se po odebrání člověka nemění. Stará data, která si stáhl, si přečte dál, k novým ho nepustí
  server.
- Meze: 40 MB na přílohu, 500 MB na stavbu, 50 lidí, 10 zařízení na člověka. Po 180 dnech bez použití
  se vše smaže. Smazané přílohy ze serveru mizí až s celou stavbou.

## Spojení změn

- Každá část se spojuje zvlášť, po prvcích proti poslednímu společnému stavu (`mergeParts`). U prvku
  změněného na obou stranách platí toto zařízení a aplikace to řekne. Předchozí stav jde do záloh.
- Vlastní změny se odešlou samy 15 s po poslední úpravě. Na cizí se aplikace ptá každou minutu,
  ohlásí, co a kdo změnil, a načte je uživatel. Výměna stavby pod rukama by vadila.
- Je-li v prohlížeči víc kopií stejné stavby (obnovená záloha, znovu otevřený soubor), samo se
  nepřenáší nic. Ruční přenos se zeptá.

Mimo rozsah: přihlášení e-mailem, společné kreslení živě, práva po místnostech nebo profesích,
komentáře, upozornění mimo aplikaci.
