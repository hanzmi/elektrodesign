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

Pro jednoho uživatele s více zařízeními, bez účtů.

- **Šifrování v prohlížeči** (AES-GCM). Klíč je v odkazu za `#`, takže ho server nikdy nedostane.
  Kdo má odkaz, může stavbu číst i měnit.
- **Server** (`worker/share.ts`) drží zašifrovanou stavbu a zvlášť zašifrované přílohy. Zná jen
  jejich velikost a čas. Meze: 40 MB na přílohu, 500 MB na stavbu, po 180 dnech bez použití se vše
  smaže. Ukončení sdílení smaže kopii hned.
- **Spojení verzí** (`mergeProjects`) je po prvcích proti poslednímu společnému stavu. Co se změnilo
  jen na jedné straně, zůstane. U údaje změněného na obou stranách platí toto zařízení a aplikace to
  řekne. Předchozí stav jde do záloh.
- Změny se odešlou samy 15 s po poslední úpravě. Cizí změny aplikace jen ohlásí, načte je uživatel.
- Je-li v prohlížeči víc kopií stejné stavby (obnovená záloha, znovu otevřený soubor), samo se
  nepřenáší nic, aby starý stav nepřepsal novější. Ruční přenos se zeptá.
- Bez zapnutého sdílení neodchází z prohlížeče nic.

Mimo rozsah: účty, role, současné kreslení více lidí, odvolání přístupu jednomu zařízení.
