# Fotovoltaika, baterie a řízení spotřeby

Okno **Energie a FVE** je na záložce Elektro. Má tři záložky: Panely a dny, Stringy, Rok a návratnost.

## Panely na střeše

- Pole panelů se zadá výkonem, sklonem a azimutem, nebo se **rozloží na plochu střechy** ze Stavby. Pak se počet, výkon, sklon i azimut počítají z modelu a změní se s ním.
- Azimut potřebuje údaj, kam míří horní okraj výkresu (0 = sever, 90 = východ).
- Rozložení je pravidelný rastr na výšku nebo na šířku se zadaným odstupem od okrajů a mezerou. Sloupce lícují a posun rastru se volí tak, aby se vešlo nejvíc panelů a volné místo zbylo na obou krajích. Panel musí ležet na ploše celý.
- Polohu střešních oken a komínů model nezná. Kliknutím do náhledu se panel vynechá.
- Panely jsou ve 3D a v rozpočtu. Statiku, kotvení a přitížení na ploché střeše aplikace neřeší.

## Stringy

Údaje panelu při STC, meze střídače a krajní teploty článků zadává uživatel, nic se nepředvyplňuje.

- Voc při teplotě T: `Voc × (1 + součinitel Voc × (T − 25))`, porovná se s mezí střídače a systémovým napětím panelu při nejnižší teplotě.
- Vmp při teplotě T: `Vmp × (1 + součinitel Pmax × (T − 25)) / (1 + součinitel Isc × (T − 25))`. Imp se tedy mění jako Isc. V mrazu nesmí přesáhnout a v horku klesnout mimo rozsah MPPT.
- Proud vstupu je součet stringů vedle sebe při nejvyšší teplotě.
- Z toho vyjde povolený počet panelů v sérii. Pojistky, přepěťová ochrana, odpojení a DC kabely v kontrole nejsou.

## Rok a návratnost

- Množství výroby je ze zadaných měsíců (PVGIS), průběh dne z polohy Slunce. Měsíc zastupuje jeden průměrný den, baterie v něm končí na stejném stavu, na jakém začala.
- Bez střídání jasných a zamračených dní vychází vlastní spotřeba vyšší než ve skutečnosti.
- Úspora = platba bez panelů a baterie − platba s nimi − roční náklady. Návratnost = pořízení ÷ úspora při stálých cenách.

## Výroba

- Bez vlastních hodnot vychází z polohy Slunce (Cooperova deklinace) a jasné oblohy: vodorovné ozáření podle Haurwitze, difuzní podíl podle Erbse, izotropní obloha a odrazivost země 0,2. **Podíl jasné oblohy** výsledek zmenší.
- Hodinovou výrobu z PVGIS nebo ze střídače zadejte u dne jako 24 hodnot v kW, model oblohy se pak nepoužije.
- Výkon ořízne střídač. Čas je sluneční, v letním čase je poledne přibližně ve 13 hodin.

## Bilance

1. Výroba kryje spotřebu.
2. Řízený spotřebič a wallbox berou přebytek nad svým nejmenším výkonem. Když by se energie nestihla do konce okna, zapnou se na plný výkon. Nad dovolený odběr ze sítě se neřízená spotřeba nemění, řízená ubere.
3. Zbytek výroby nabije baterii, pak odteče do sítě do povoleného přetoku. Co zbude, se nevyužije.
4. Nedostatek kryje baterie do rezervy pro výpadek, pak síť.

Při výpadku běží jen zálohované spotřebiče. Smí vybít i rezervu a omezuje je záložní výkon střídače.

V každém dni platí: výroba + odběr + úbytek baterie = spotřeba + přetok + nevyužitá výroba + ztráty baterie.

## Co výpočet neobsahuje

Rozdělení na fáze, zastínění, vliv teploty na výrobu, stárnutí panelů a baterie a stálé platby. Dimenzování ochran a přívodů řeší kontroly rozvaděče.
