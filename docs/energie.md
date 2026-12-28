# Fotovoltaika, baterie a řízení spotřeby

Okno **Energie a FVE** je na záložce Elektro. Projekt ukládá panely, střídač, baterii, spotřebu a zkoušené dny.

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

Rozdělení na fáze, zastínění, teplotu panelů, stárnutí baterie, tarify a roční výnos. Dimenzování ochran a přívodů řeší kontroly rozvaděče.
