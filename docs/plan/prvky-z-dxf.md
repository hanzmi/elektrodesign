# Prvky z výkresu DXF

Domů → Importy → Prvky z DXF, nebo volba v importu půdorysu z DXF. Z bloků ve výkresu elektroinstalace vzniknou zásuvky, vypínače, svítidla, rozvaděče a další prvky katalogu.

## Postup

1. **Značky.** Bloky se seskupí podle jména. Dynamický blok se hlásí jménem předlohy, blok z připojeného výkresu bez jména souboru. Bloky větší než 5 m (půdorys, razítko) se nenabízejí. Blok uvnitř přiřazeného bloku samostatný prvek netvoří.
2. **Odhad prvku** podle názvu bloku, atributů a vrstvy (česky, anglicky, německy). Na vrstvách nábytku, dveří a popisů se neodhaduje nic. Uživatel odhad opraví nebo zvolí „nevkládat“. Volba se pamatuje v prohlížeči pro další výkresy, do projektu se neukládá.
3. **Zarovnání.** Hledá se posun a otočení po 90°, při kterém se rohy a styky stěn výkresu kryjí se stěnami podlaží (do 60 mm, aspoň 4 uzly a polovina uzlů podlaží). Když to nevyjde, uživatel klepne na dva rohy ve výkresu a na podlaží. Rozdíl vzdáleností nad 3 % se odmítne.
4. **Umístění.** Nástěnný prvek jde na líc nejbližší stěny do 600 mm. Stranu určí střed kresby značky, v rohu rozhoduje směr kresby. Kontakty a žaluzie se vážou na okno. Stropní a podlahové prvky patří do místnosti, mimo místnosti jen na vyžádání (terasa). Výška se bere z atributu (1,2 · 120 · 1200), jinak je výchozí.
5. **Svítidla.** Příkon a světelný tok z atributů, ze seznamu svítidel (CSV nebo XLSX, třeba z DIALuxu) nebo ručně. Seznam se páruje podle jména bloku. Nejednoznačné jméno se nepřiřadí a chybějící hodnota se jen ohlásí. Úhel je 120° stejně jako v modelu osvětlení.
6. **Převzetí.** Všechno v jednom kroku zpět, prvky čekají v panelu Ke kontrole. Rozvaděč dostane označení z výkresu, obsazené nahradí volným. Když má projekt rozvaděč s přístroji a podlaží ještě nemá popisky obvodů, prvky se podle čísel obvodů (RP/FA1.1) připojí k vývodům.

Nic existujícího se nemění. Prvek stejné kategorie do 30 mm se bere jako už vložený, takže opakovaný import nezdvojuje. Prvek, který se mezitím posunul, se vloží znovu.

## Meze

- Značky nakreslené jen čárami bez bloků rozpoznat nejdou.
- Podlaží musí mít stěny.
- Prvky vedle sebe se neskládají do rámečků.
- Zkoušené na vlastním výkresu `fixtures/dxf/elektro.dxf`, ne na výkresu od projektanta.

Nápad přiřazovat prvky podle bloků a seznamu svítidel je z projektu autocad-electrical-mcp (MIT), kód je vlastní.
