# Rozpočet, nabídky a skutečné náklady (#93)

Navazuje na společný výkaz (`projectBom`). Výpočty jsou v `packages/electrical/src/cost.ts`, příkazy
v `packages/core/src/cost-commands.ts`. GUI, Excel i MCP používají stejné funkce.

## Rozhodnutí

- V okně rozpočtu se volí, kdo staví (`costSettings.mode`). **Svépomoc** je výchozí: ceny a faktury
  s DPH, jen náklad, prořez, balení a rezerva. **Firma** má ceny bez DPH a navíc přirážky, marži, DPH
  a nabídky. Přepnutí nic nesmaže a uložené ceny nepřepočítá, aplikace na to upozorní.
- Body níže o prodeji, marži, DPH a nabídkách platí jen pro firmu. Sazby DPH, přirážka, rezerva ani prořez nemají výchozí
  hodnotu; nezadaná sazba dá neznámou DPH, ne nulu.
- Nákupní cena: ruční cena → vybraná nabídka → pracnost × hodinová sazba (jen práce) → katalog. Výběr nabídky ruční cenu nepřepíše.
- Množství k nákupu = výkres + prořez, kusy nahoru na celé, pak nahoru na balení. Zaokrouhluje se
  jednou za stavbu, místnost dostane poměrný podíl.
- Prodejní cena: ruční → nákup + přirážka. Platí pro množství k nákupu. Marže je zisk z prodejní
  ceny a počítá se jen z řádků se známým nákupem i prodejem. Rezerva do marže nepatří.
- Nabídka je entita se zámkem. Stejný dodavatel a číslo = další verze, starší zůstává.
- Porovnání nabídek přiznává neoceněné položky; přímo srovnatelný je součet společných položek.
- Objednáno, dodáno a namontováno se zapisuje na řádek výkazu a místnost. Vyšší dodávka než
  objednávka je upozornění, ne chyba.
- Stavové štítky (výchozí Schváleno, Objednáno, Dodáno, Instalováno) jsou na řádku a místnosti a jdou
  přejmenovat, přebarvit, přidat i smazat. Štítek s krokem doplní množství do plánu; ručně zadané
  částečné množství nikdy nesmaže. U celé stavby se nastaví ve všech místnostech.
- Faktura může mít základ bez DPH a část přiřazenou místnosti. Část bez místnosti se v přehledu
  místnosti dělí podle plánovaného množství a je vypsaná zvlášť. DPH dokladu s více sazbami se mezi
  položky rozpouští poměrně.
- Faktury zůstávají v MCP soukromé: `procurement_report` je neobsahuje, porovnání je v
  `read_private_section`, sekce `invoicePlan`.
- Marže není v tisku ani v Excelu výkazu, jen v Excelu ze záložky Náklady a prodej.

## Omezení

- Ceny nabídky v režimu firmy se opisují ručně nebo přes MCP. Vlastní ceny položek jde načíst ze
  souboru, viz [cenik.md](cenik.md).
- Verze schématu 27: starší verze aplikace soubor neotevře.
