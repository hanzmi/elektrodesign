import { type RefObject, useEffect, useState } from 'react';

/** Zobrazení prvku přes celé okno; kde to prohlížeč dovolí, i přes celou obrazovku. */
export function useFullView(stage: RefObject<HTMLElement | null>) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    // Esc ukončí celou obrazovku v prohlížeči mimo naše tlačítko
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const leaveFull = () => {
    setFull(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  };
  const enterFull = () => {
    setFull(true);
    // zakázaná celá obrazovka (vložené okno) nevadí, prvek vyplní okno aplikace
    void stage.current?.requestFullscreen?.().catch(() => undefined);
  };
  return { full, enterFull, leaveFull };
}
