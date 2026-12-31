# Fotovoltaika do hloubky

Krok 9 plánu vývoje, první část. Výpočty a jejich omezení popisuje `docs/energie.md`.

- **Panely na střeše.** Pole panelů se rozloží na plochu střechy ze Stavby (`pvLayout` v geometrii).
  Do projektu se ukládá jen zadání (plocha, orientace, odstup, mezera, vynechané panely), počet,
  výkon, sklon a azimut se vždy počítají. Změna střechy se proto hned projeví v bilanci.
- **Stringy.** Napětí při krajních teplotách a proudy proti střídači (`pvWiring`). Bez údajů
  z katalogového listu kontrola nic netvrdí a řekne, co chybí.
- **Rok a návratnost.** Dvanáct průměrných dní z výroby po měsících a cen uživatele (`energyYear`).
- Panely jsou ve 3D a v rozpočtu (skupina `pv`).
- Schéma 65. Schéma zadání energie je nově jen jednou, v `@ed/core`.

Mimo rozsah: rozdělení na fáze, stínění, polohy střešních oken a komínů, panely na ploché střeše
se stojany, DC kabely a jejich ochrany, statika a kotvení, tarify se stálými platbami.
