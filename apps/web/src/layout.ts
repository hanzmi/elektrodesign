import { useEffect, useState } from 'react';
import { create } from 'zustand';

/** Rozložení panelů výkresu (#138). Patří k zařízení, do projektu se neukládá. */
export type Side = 'left' | 'right';
export interface PanelLayout {
  width: Record<Side, number>;
  open: Record<Side, boolean>;
  /** Na úzké obrazovce je otevřený nejvýš jeden panel, pod výkresem. */
  sheet: Side | null;
}

export const PANEL_MIN = 200;
export const PANEL_MAX = 520;
/** Tolik místa zůstane výkresu mezi panely. */
const CANVAS_MIN = 560;
/** Užší okno už dva panely vedle výkresu neunese. */
export const NARROW = 900;

export const DEFAULT_LAYOUT: PanelLayout = {
  width: { left: 288, right: 288 },
  open: { left: true, right: true },
  sheet: 'right',
};

const clamp = (v: number) => Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, v)));

/** Skutečné šířky pro dané okno. Uložená volba se nemění, v širším okně se zase použije. */
export function fitWidths(layout: PanelLayout, windowWidth: number): Record<Side, number> {
  const want = { left: clamp(layout.width.left), right: clamp(layout.width.right) };
  const free = Math.max(2 * PANEL_MIN, windowWidth - CANVAS_MIN);
  const used = (['left', 'right'] as const).reduce(
    (sum, side) => sum + (layout.open[side] ? want[side] : 0),
    0,
  );
  if (used <= free) return want;
  const both = layout.open.left && layout.open.right;
  if (!both) return { left: Math.min(want.left, free), right: Math.min(want.right, free) };
  const left = Math.max(PANEL_MIN, Math.min(free - PANEL_MIN, (free * want.left) / used));
  return { left: Math.floor(left), right: Math.floor(free - left) };
}

/** Co se přečte z úložiště; cokoli poškozeného nahradí výchozí hodnota. */
export function readLayout(raw: string | null): PanelLayout {
  let data: unknown = null;
  try {
    data = JSON.parse(raw ?? 'null');
  } catch {
    /* poškozený zápis = výchozí rozložení */
  }
  const pick = (from: unknown, key: string): unknown =>
    from && typeof from === 'object' ? (from as Record<string, unknown>)[key] : undefined;
  const width = (side: Side) => {
    const v = pick(pick(data, 'width'), side);
    return typeof v === 'number' && Number.isFinite(v) ? clamp(v) : DEFAULT_LAYOUT.width[side];
  };
  const open = (side: Side) => pick(pick(data, 'open'), side) !== false;
  const sheet = pick(data, 'sheet');
  return {
    width: { left: width('left'), right: width('right') },
    open: { left: open('left'), right: open('right') },
    sheet: sheet === 'left' || sheet === null ? sheet : DEFAULT_LAYOUT.sheet,
  };
}

const KEY = 'ed.layout';
const load = () => {
  try {
    return readLayout(localStorage.getItem(KEY));
  } catch {
    return DEFAULT_LAYOUT;
  }
};

interface LayoutStore {
  layout: PanelLayout;
  setWidth: (side: Side, width: number) => void;
  setOpen: (side: Side, open: boolean) => void;
  setSheet: (sheet: Side | null) => void;
  reset: () => void;
}

export const useLayoutStore = create<LayoutStore>((set, get) => {
  const change = (next: Partial<PanelLayout>) => {
    const layout = { ...get().layout, ...next };
    set({ layout });
    try {
      localStorage.setItem(KEY, JSON.stringify(layout));
    } catch {
      /* Volba platí pro tuto relaci. */
    }
  };
  return {
    layout: load(),
    setWidth: (side, width) => change({ width: { ...get().layout.width, [side]: clamp(width) } }),
    setOpen: (side, open) => change({ open: { ...get().layout.open, [side]: open } }),
    setSheet: (sheet) => change({ sheet }),
    reset: () => change(DEFAULT_LAYOUT),
  };
});

/** Otevře panel, který má něco sdělit, na úzkém i širokém okně. */
export function showPanel(side: Side) {
  const { layout, setOpen, setSheet } = useLayoutStore.getState();
  if (window.innerWidth < NARROW) {
    if (layout.sheet !== side) setSheet(side);
  } else if (!layout.open[side]) setOpen(side, true);
}

export function useWindowWidth() {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return width;
}
