# Stavební deník

Pracovní evidence stavby v projektu. **Není to zákonný elektronický stavební deník.** Podmínky pro takový režim jsou v #57 a nikdo je zatím neověřil.

- **Karta stavby** se vyplní jednou. Každá změna uloží, kdo a kdy ji zapsal a co bylo předtím.
- **Denní zápis** předvyplní datum a autora. Tlačítko převezme z posledního hotového zápisu osoby, mechanizaci a opatření. Uložit pak jde až po potvrzení, že údaje platí i dnes. Práce, počasí, dodávky a události se nepřebírají.
- **Hodiny** se spočítají z času od–do a jdou přepsat (přestávka). Vlastní práce a placení řemeslníci se sčítají zvlášť, koncepty se nepočítají.
- **Chybějící údaje** se jen vypíšou, uložení nebrání.
- **Počasí** se zapisuje ručně nebo rychlou volbou. Automatické načtení čeká na výběr služby: bezplatné Open-Meteo dovoluje jen nekomerční použití, MET Norway má jen předpověď a jeho podmínky musí přijmout provozovatel.

Model a pravidla jsou v `packages/core/src/site.ts`. MCP kartu, deník i faktury čte a mění jen se zvláštním souhlasem (`read_private_section`, příkazy `site.save` a `project.saveDiaryEntry`).
