import type { Id, Project } from '@ed/core';
import { type ImportCircuitLabelsPayload, planCircuitLabels } from '@ed/electrical';
import { applyPlacement } from '@ed/geometry';
import { type DrawingPlacement, type DxfDrawing, drawingCircuitLabels } from '@ed/import';

/**
 * Čísla obvodů z výkresu pro připojení prvků k vývodům. Null, když žádné nemá v rozvaděčích
 * protějšek, nebo když podlaží popisky už má: nový import by je nahradil.
 */
export function drawingCircuits(
  p: Project,
  floorId: Id,
  dxf: Pick<DxfDrawing, 'page' | 'inserts'>,
  mmPerPt: number,
  placement: DrawingPlacement,
): ImportCircuitLabelsPayload | null {
  if (Object.values(p.circuitLabels).some((l) => l.floorId === floorId)) return null;
  const labels = drawingCircuitLabels(dxf.page, dxf.inserts).map((l) => {
    const at = applyPlacement({ x: l.at.x * mmPerPt, y: l.at.y * mmPerPt }, placement);
    return {
      text: l.text,
      panelLabel: l.panel,
      deviceLabel: l.device,
      order: l.order,
      x: Math.round(at.x),
      y: Math.round(at.y),
    };
  });
  const payload = { floorId, connect: true, labels };
  return planCircuitLabels(p, payload).matched.length ? payload : null;
}
