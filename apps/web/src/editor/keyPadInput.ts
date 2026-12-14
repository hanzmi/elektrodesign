import type { KeyboardEvent } from 'react';
export function keyPadInput(e: KeyboardEvent<HTMLInputElement>) {
  if (
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.shiftKey ||
    e.nativeEvent.isComposing ||
    /^[0-9.,]$/.test(e.key)
  )
    return;
  // Some keypads report navigation keys instead of digits.
  const digit = /^Numpad([0-9])$/.exec(e.code)?.[1];
  if (!digit && e.code !== 'NumpadDecimal' && e.code !== 'NumpadComma') return;
  e.preventDefault();
  const input = e.currentTarget;
  input.setRangeText(digit ?? ',', input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
  return input.value;
}
