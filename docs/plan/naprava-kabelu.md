# Náprava přetížených kabelů a jedno PDF pro elektrikáře

Krok 3 plánu dalšího vývoje. Navazuje na dimenzování (`cableSizing`), návrh tras a dokumentaci
rozvaděčů.

## Náprava přetížených kabelů

- Elektro → Obvody → Dimenzování → **Navrhnout nápravu**. Tabulka má řádek za každý obvod, protože
  jistič je společný celému obvodu; jednotlivé kabely jsou v rozbaleném seznamu.
- Tři možnosti vedle sebe:
  - **větší průřez**: nejmenší průřez z tabulky, se kterým kabel vyhoví. Při velkém úbytku se
    zvětší kabely na celé cestě od jističe, nejdřív ty nejtenčí,
  - **menší jistič**: nejvyšší hodnota z řady, kterou snesou všechny kabely obvodu a která stačí na
    známý příkon. Není-li příkon známý, návrh to řekne,
  - **rozdělit svazek**: nové trasy s vypnutými společnými koridory. Tabulka řekne, kolik obvodů smí
    být nejvýš spolu, a po výpočtu tras, jestli to stačilo.
- Použije se naráz jedním krokem Zpět. Před použitím je vidět počet překročených kabelů před a po,
  výsledek se počítá znovu celým dimenzováním, ne sčítáním jednotlivých voleb.
- Ruční a zamčené kabely, ruční a zamčené přístroje, přístroje z importu a přístroje s vybraným
  výrobkem zůstanou. Trasy smí měnit jen ty, které založil návrh.
- Rozdělení vypne v nastavení návrhu tras společné koridory, jinak by je další návrh zase spojil.
- Návrh jištění nechá nižší jistič, který kabelu i příkonu vyhovuje, i když je výchozí hodnota vyšší.
- LED na malé napětí sem nepatří, má vlastní výpočet u pásku.

Hodnoty jsou jen z tabulek projektu (`DEFAULT_CABLE_SIZING` a řada jističů s uvedeným zdrojem).
Zkrat, vypínací podmínky a selektivita se nekontrolují a výstup to říká.

## Jedno PDF pro elektrikáře

- Domů → Exporty → **Dokumentace pro elektrikáře**: titulní strana s obsahem, výkresy podlaží,
  dokumentace rozvaděčů, dokumentace racků, kabelová tabulka a soupis materiálu.
- Stejné listy vrací MCP `export_document` s `document: complete`.
- Soupis je bez cen. Titulní strana uvede, co v projektu chybí (kabely bez délky, překročené kabely).
- Bez změny formátu projektu.
