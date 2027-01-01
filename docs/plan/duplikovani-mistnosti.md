# Kopie místnosti i s obvody

Pravý panel místnosti → Kopírovat do jiné místnosti. Vybavení místnosti se zkopíruje do jiné existující místnosti na stejném nebo jiném podlaží. Výpočet je v `packages/electrical/src/room-copy.ts`, okno jen volá `planRoomCopy` a provede jeho příkazy v jednom kroku zpět.

## Umístění

1. **Otočení.** Zkouší se čtyři otočení, každé i zrcadlově. Vybere se to, při kterém nejlépe sedí rozměry, obrys, dveře a okna. Uživatel ho změní tlačítky Otočit a Zrcadlit.
2. **Jiné rozměry.** Prvky na stěnách drží odstup od bližšího rohu, prvky na stropě a podlaze poměrnou polohu.
3. **Stěny.** Prvek jde na stranu místnosti se stejnou orientací do 600 mm od očekávané polohy. Vyjde-li do okna nebo dveří, posune se vedle nich, jinak se vynechá. Zásuvka pod parapetem zůstane.
4. **Okna a dveře.** Žaluzie a kontakty jdou na odpovídající otvor, i když jsou z venkovní strany. Výška na horní hraně otvoru se přizpůsobí novému otvoru.
5. **Rámečky** zůstanou rámečky, zrcadlení obrátí pořadí členů.

Přenese se kód výrobku, výška, hloubky, přívod, svítidlo, pásek, zdroj, zatížení zásuvky, způsob zapojení a skupina světel. Označení zůstane prázdné. Kopie jsou ruční prvky. Prvek stejné kategorie do 30 mm se bere jako už vložený.

## Zapojení

- **Nový vývod** je výchozí, když obvod patří jen zdrojové místnosti. Jistič nebo RCBO se zduplikuje se stejným nastavením i chráničem, u aktoru a binárního vstupu se vezme volný kanál stejného druhu v tomtéž rozvaděči. Není-li volný, kopie zůstanou nezapojené.
- **Stejný vývod** je výchozí, když obvod napájí i jiné místnosti.
- **Nezapojovat** vloží jen prvky.
- Řetězy, propojení v rámečku a střídavá vedení se přenesou mezi kopiemi.
- Ovládání se přenese, když je tlačítko i cíl v místnosti. Centrální funkce pro podlaží nebo projekt zůstanou, funkce jen pro zdrojovou místnost se nepřenesou.
- Účastníci KNX jdou na stejnou linii s dalším volným číslem, zpožděné vypnutí se přenese.

## Meze

- Nekopírují se rozvaděče, racky, trasy, skupinové adresy, scény, časové programy, datové a zabezpečovací zapojení ani povrchy.
- Kopíruje se do jedné místnosti najednou.
- Nový vývod má stejné jištění jako předloha. Trasy a dimenzování je potřeba po vložení doplnit a zkontrolovat.
- Zkoušené na vlastních zkušebních místnostech, ne na skutečném projektu.
