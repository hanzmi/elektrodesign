import type { PanelDeviceKind } from '@ed/core';

/** Typ dat při přetažení přístroje z nabídky na DIN lištu rozvaděče. */
export const PANEL_DRAG_TYPE = 'application/x-ed-panel-device';

/** Co se osazuje: druh přístroje, nebo konkrétní výrobek. */
export interface PanelItem {
  kind: PanelDeviceKind;
  modelCode?: string;
}

/** Přístroj, který se právě táhne (dataTransfer ho během tažení neprozradí). */
export const panelDrag: { item: PanelItem | null } = { item: null };
