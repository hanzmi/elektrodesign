import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * Obsluha události se stálou identitou, která volá vždy poslední verzi `fn`. Bez ní by se vrstvy
 * půdorysu (memo) překreslovaly při každém pohybu myši. Volat jen z událostí, ne při vykreslování.
 */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const last = useRef(fn);
  useLayoutEffect(() => {
    last.current = fn;
  });
  return useCallback((...args: A) => last.current(...args), []);
}
