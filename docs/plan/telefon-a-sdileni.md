# Telefon a sdílení

Krok 8 plánu vývoje. Na telefonu dnes výkres dostane čtvrtinu obrazovky a jedním prstem v něm jde
omylem něco posunout. Stavba je navíc jen v prohlížeči, ve kterém vznikla.

## Část 1: režim Na stavbě

- Volba patří zařízení (`localStorage`), projekt se nemění. Zapíná se v horní liště na úzké
  obrazovce nebo v Domů → Nastavení, vypíná tlačítkem Celá aplikace.
- **Výkres jen ke čtení** přes většinu obrazovky. Kreslí ho stejná funkce jako tištěný výkres
  (`floorDrawing`), jen v měřítku podle přiblížení, aby značky a písmo zůstaly čitelné. Obsah jde
  přepnout na slaboproud, vodu, topení, větrání, uzemnění nebo vše.
- Jeden prst posouvá, dva přibližují, klepnutí ukáže údaje prvku, jednotky, místnosti nebo stěny:
  výrobek, místo, výšku nad podlahou a obvod. Polohu značek na listu vrací výkres (`marks`).
- **Nahlásit vadu** u objektu otevře novou vadu s vyplněným místem.
- Dole je přepínač Výkres, Přehled, Úkoly, Vady, Deník. Ostatní části Řízení zůstávají v záložkách.
- Hledání nabízí jen místnosti, stěny, prvky a jednotky. Štítek s QR kódem otevře prvek také tady.

Mimo rozsah: kreslení a úpravy modelu na telefonu, 3D, okótování vzdáleností klepnutím.

## Část 2: přenos mezi zařízeními

Specifikace počítá s v1 bez serveru a slibuje, že aplikace nic neodesílá. Kdo a jak má stavbu
sdílet, proto rozhoduje uživatel. Do rozhodnutí se stavba přenáší souborem `.edc`.
