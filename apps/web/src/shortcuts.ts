const editableControl =
  'input, select, textarea, [role="textbox"], [role="combobox"], [role="spinbutton"]';
const modal = '[aria-modal="true"]:is([role="dialog"], [role="alertdialog"]), dialog:modal';

/** Lokální vstupy a otevřené modály mají přednost před příkazy nad projektem. */
export function ignoresProjectShortcuts(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing) return true;
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest(editableControl))
  )
    return true;
  return modalOpen();
}

/** Je otevřené okno, které zakrývá aplikaci? */
export const modalOpen = () =>
  Array.from(document.querySelectorAll(modal)).some((el) => el.getClientRects().length > 0);

/** Jednopísmenné a kreslicí zkratky jsou aktivní jen při fokusu samotného půdorysu. */
export function isPlanShortcutTarget(event: KeyboardEvent): boolean {
  return event.target instanceof HTMLElement && event.target.hasAttribute('data-plan-shortcuts');
}
