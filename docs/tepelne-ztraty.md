# Tepelné ztráty a podlahové vytápění

Okno **Tepelné ztráty** je na záložce Půdorys. Hodnoty zadává uživatel a u konstrukcí k nim píše zdroj. Chybějící vstup aplikace ohlásí a ztrátu nechá prázdnou, nic nedoplňuje.

## Ztráta místnosti

- **Prostup:** U × plocha × rozdíl teplot. Plochy vycházejí z vnitřního obrysu a světlé výšky, otvory se odečtou. Stěna k jiné místnosti počítá s její teplotou, ostatní s venkovní.
- **Přirážka na tepelné mosty** se přičte k U obálky. Výpočet bere vnitřní rozměry, vnější kouty proto pokrývá jen tato přirážka.
- **Podlaha nejnižšího a strop nejvyššího podlaží** se počítají vždy, ostatní jen po zadání. Teplotu za konstrukcí (zemina, nevytápěný prostor) zadejte zvlášť.
- **Větrání:** 0,335 Wh/m³K × průtok × rozdíl teplot (vzduch 20 °C, 1,2 kg/m³, 1005 J/kgK). Přívodní vyústky v místnosti se přičtou se zadanou účinností rekuperace.

## Podlahové vytápění

- Rozdělovač vložte nástrojem Zařízení TZB. **Návrh** vybere nejřidší rozteč z tabulky výrobce, která ztrátu pokryje, a nejbližší rozdělovač. Místnosti se zadáním a zamčené nemění.
- Délka trubky je plocha dělená roztečí plus přívod. Okruhů je tolik, aby žádný nepřekročil zadanou největší délku; mají stejnou délku.
- Přívod se odhadne pravoúhle od rozdělovače ke středu místnosti tam i zpět, jde přepsat přes MCP (`leadM`).
- Průtok vychází ze ztráty místnosti a rozdílu teplot vody. Tlaková ztráta je tření v hladké trubce (64/Re, Blasius) s vlastnostmi vody při střední teplotě.
- **Přiškrtit** ukazuje, kolik má ventil okruhu přidat, aby měly všechny okruhy rozdělovače stejnou ztrátu.

## Co výpočet neobsahuje

- Zátop, vnitřní a solární zisky, tepelnou setrvačnost a teplo do podlahy pod trubkou.
- Místní ztráty v obloucích, rozdělovači a ventilech.
- Rozdělení teploty zeminy podle ČSN EN ISO 13370 a teplotu povrchu podlahy.

Výsledek slouží pro návrh a porovnání variant. Nenahrazuje výpočet podle ČSN EN 12831 ani návrh výrobce systému.
