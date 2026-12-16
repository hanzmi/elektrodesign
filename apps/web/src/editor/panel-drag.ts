import type { PanelDeviceKind } from '@ed/core';

/** Typ dat při přetažení přístroje z horní lišty na DIN lištu rozvaděče. */
export const PANEL_DRAG_TYPE = 'application/x-ed-panel-device';

/** Druh přístroje, který se právě táhne (dataTransfer ho během tažení neprozradí). */
export const panelDrag: { kind: PanelDeviceKind | null } = { kind: null };
