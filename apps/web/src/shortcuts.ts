const editableControl =
  'input, select, textarea, [role="textbox"], [role="combobox"], [role="spinbutton"]';
const modal = '[aria-modal="true"]:is([role="dialog"], [role="alertdialog"]), dialog:modal';

/** Pole, ve kterém klávesy upravují text. */
export const isEditable = (el: HTMLElement) =>
  el.isContentEditable || !!el.closest(editableControl);

/** Lokální vstupy a otevřené modály mají přednost před příkazy nad projektem. */
export function ignoresProjectShortcuts(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing) return true;
  const target = event.target;
  if (target instanceof HTMLElement && isEditable(target)) return true;
  return modalOpen() || !!document.querySelector('.workspace > .model-stage');
}

/** Je otevřené okno, které zakrývá aplikaci? */
export const modalOpen = () =>
  Array.from(document.querySelectorAll(modal)).some((el) => el.getClientRects().length > 0);

/** Jednopísmenné a kreslicí zkratky jsou aktivní jen při fokusu samotného půdorysu. */
export function isPlanShortcutTarget(event: KeyboardEvent): boolean {
  return event.target instanceof HTMLElement && event.target.hasAttribute('data-plan-shortcuts');
}

/** Přehled pro nápovědu; popis je v překladech pod `shortcut`. Na macOS platí ⌘ místo Ctrl. */
export const SHORTCUTS: readonly {
  group: 'everywhere' | 'plan' | 'draw' | 'list' | 'field';
  rows: readonly (readonly [keys: string, action: string])[];
}[] = [
  {
    group: 'everywhere',
    rows: [
      ['Ctrl+K', 'search'],
      ['Ctrl+Z', 'undo'],
      ['Ctrl+Y, Ctrl+Shift+Z', 'redo'],
      ['Shift+F10, klávesa nabídky', 'menu'],
      ['Delete, Backspace', 'delete'],
    ],
  },
  {
    group: 'plan',
    rows: [
      ['Enter', 'detail'],
      ['← ↑ → ↓', 'arrows'],
      ['0–9', 'exact'],
      ['Ctrl+C, Ctrl+V, Ctrl+D', 'copy'],
      ['F', 'fit'],
      ['+, −', 'zoom'],
      ['V, Esc', 'select'],
      ['W', 'wall'],
      ['O', 'opening'],
      ['R', 'room'],
      ['P', 'device'],
      ['T', 'route'],
      ['S', 'riser'],
    ],
  },
  {
    group: 'draw',
    rows: [
      ['Enter', 'finish'],
      ['Esc', 'cancel'],
      ['Pravé tlačítko', 'right'],
    ],
  },
  {
    group: 'list',
    rows: [
      ['Enter', 'listDetail'],
      ['← ↑ → ↓', 'listMove'],
    ],
  },
  {
    group: 'field',
    rows: [
      ['Enter', 'fieldEnter'],
      ['Esc', 'fieldEscape'],
      ['Ctrl+Z', 'fieldUndo'],
      ['Esc', 'windowEscape'],
      ['Ctrl+Z, Ctrl+Y', 'windowUndo'],
    ],
  },
];
