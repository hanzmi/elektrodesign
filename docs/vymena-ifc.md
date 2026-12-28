# Výměna stavby přes IFC

Tlačítko **IFC** je na záložce Domů. Export zapisuje IFC4 v milimetrech, import čte IFC4 a IFC2x3 v metrických i převodních jednotkách. Čtení a zápis STEP je vlastní kód bez knihovny.

## Podporované entity

| Projekt     | IFC                                      | Poznámka                                                     |
| ----------- | ---------------------------------------- | ------------------------------------------------------------ |
| Podlaží     | IfcBuildingStorey                        | výška, posun a natočení podlaží                              |
| Stěna       | IfcWall (čte i IfcWallStandardCase)      | svislé tažení obrysu, osa, vrstvy materiálů, Pset_WallCommon |
| Otvor       | IfcOpeningElement + IfcDoor, IfcWindow   | rozměry a parapet z tvaru otvoru                             |
| Místnost    | IfcSpace                                 | obrys a světlá výška                                         |
| Prostup     | IfcBuildingElementProxy PROVISIONFORVOID | kruh i obdélník, stěna i strop                               |
| Nosná deska | IfcSlab                                  | jen export, projekt ji dopočítá z podlaží                    |

Projekt má osu y dolů, IFC nahoru. Převod ji obrací, takže stavba není zrcadlená.

## Stabilní ID

ULID projektu i IFC GUID mají 128 bitů, převod je vzájemně jednoznačný. Prvek si proto drží ID tam i zpět a import pozná změnu od nového prvku. Konce stěn a vazby bez vlastní entity mají ID odvozené z ID prvku.

Údaje bez místa v IFC (druh dveří, směr otevírání, zdivo, skladby místností) nese sada vlastností `ElektroDesign`. Geometrie se vždy čte z tvaru, ne z této sady.

## Převzetí

Import ukáže nové, změněné a zamčené prvky a seznam toho, co se nepřenese. Převezme jen vybrané jako jeden krok. Nic nemaže a zamčené prvky nemění. Změněný prostup ztratí schválení.

## Co se ztratí

- **Při exportu:** prvky, rozvaděče, zapojení, KNX, trasy a kabely, síť, zařízení TZB, katalog, deník. Dialog vypíše jejich počty. Schválení prostupů, zámky a skladby podlah a stropů jako tělesa.
- **Při importu:** jiné typy prvků (střechy, sloupy, schodiště, obklady), obloukové a šikmo seříznuté stěny, tvary jiné než tažený obrys (BRep, sítě, mapované tvary), cizí sady vlastností. Každá položka je v seznamu s typem a důvodem.
- Směr otevírání dveří z jiného programu se nečte a je potřeba ho nastavit.

## Ověření

Přenos tam a zpět hlídá test na ukázkovém domě a test s ručně psaným souborem IFC2x3 v metrech. Výstup jsme nezkoušeli v jiném BIM programu ani validátoru.
