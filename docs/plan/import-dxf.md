# Import půdorysu z DXF

Navazuje na [M1b.md](M1b.md) a [M1c.md](M1c.md). Cíl: načíst půdorys rovnou z CADu, v přesných rozměrech
a s názvy vrstev. Čtení je v `packages/import/src/dxf`, podklad zapisuje `packages/io/src/drawing-pdf.ts`.

## Postup

1. `read.ts` rozdělí soubor na záznamy: hlavička, vrstvy, typy čar, bloky, entity.
2. `page.ts` rozloží bloky a převede modelový prostor na `PdfPage`. Stěny, otvory, místnosti a kontrola
   kót jsou proto stejný kód jako u PDF.
3. `suggest.ts` přiřadí třídy podle názvů vrstev (stěny, příčky, dveře, okna, kóty, šrafy). Když ze
   zdiva nevyjde žádná stěna, použije se návrh podle kresby z PDF.
4. Podkladem podlaží je PDF vytvořené z výkresu. Ukládání, sdílení ani vykreslení podkladu se nemění a
   schéma projektu také ne.

## Rozhodnutí

- **Vlastní čtečka místo dxf-parser.** Ten nečte šrafy, multičáry, atributy bloků ani kódování souboru a
  od roku 2021 nevyšel. Naše čtečka nemá žádnou závislost, stejně jako čtení IFC.
- **Jednotky** jsou ze souboru. Když chybí nebo by stavba měla pod 2 m či přes 1 km, odhadnou se z velikosti
  a dialog to řekne. Meze jsou volba aplikace.
- List je pomocný (1 : 50 a menší), v dialogu místo měřítka jsou jednotky.
- Objekty daleko mimo výkres se vynechají a ohlásí; jinak by list zvětšily na kilometry.
- Okno bez kódu se pozná podle čáry skla ve zdivu, název a číslo místnosti podle textu uvnitř, pokud výkres
  nemá tabulku místností. Okno jen u DXF, místnosti i u PDF.
- Profil se uloží s programem `DXF`, profily z PDF a DXF se nemíchají.

## Ověření

Kresba se porovnala s vykreslením ezdxf na jeho ukázkových souborech (bloky, šrafy, texty, kóty).
Rozpoznání hlídá smyšlený dům ve `fixtures/dxf` (R2000 v mm, R2018 v m). Na výkresu od projektanta
zkoušené není.

## Omezení

- DWG a binární DXF se nečtou, dialog poradí uložit ASCII DXF.
- Nečtou se objekty AutoCAD Architecture, 3D tělesa, multiodkazy a připojené výkresy mimo soubor. Dialog je
  vypíše.
- Rozvržení (papírový prostor) se vynechá, čte se jen modelový prostor.
- Výška textu a zarovnání na střed jsou odhad ze šířky znaku, písmo výkresu se nepoužije.
