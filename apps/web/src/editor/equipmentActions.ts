import type { Equipment } from '@ed/core';
import { copyEquipment, pasteEquipment, removeEquipment, saveEquipment } from '@ed/geometry';
import { useProjectStore } from '../store';
export function rotateItem(e: Equipment) {
  useProjectStore.getState().dispatch(
    saveEquipment({
      ...e,
      turns: ((e.turns ?? 0) + 1) % 4,
      x: e.x + (e.widthMm - e.heightMm) / 2,
      y: e.y + (e.heightMm - e.widthMm) / 2,
      widthMm: e.heightMm,
      heightMm: e.widthMm,
    }),
  );
}
export function equipmentAction(key: string) {
  const { floorId, equipmentClipboard, project, equipmentIds, dispatch, requestFocus, batch } =
    useProjectStore.getState();
  if (key === 'delete') {
    batch(
      equipmentIds.map((id) => removeEquipment({ id })),
      'equipment.remove',
    );
    return;
  }
  if (key === 'rotate') {
    const item = project.equipment[equipmentIds[0]!];
    if (item && equipmentIds.length === 1) rotateItem(item);
    return;
  }
  if (!floorId) return;
  const clip = key === 'v' ? equipmentClipboard : copyEquipment(project, equipmentIds);
  if (!clip?.items.length) return;
  if (key === 'c') {
    useProjectStore.setState({ equipmentClipboard: clip });
    return;
  }
  dispatch(pasteEquipment({ clip, floorId }));
  const added = Object.values(useProjectStore.getState().project.equipment).filter(
    (item) => !project.equipment[item.id],
  );
  if (!added.length) return;
  useProjectStore.setState({
    placingEquipment: false,
    equipmentIds: added.map((item) => item.id),
  });
  requestFocus(added.flatMap((e) => [e, { x: e.x + e.widthMm, y: e.y + e.heightMm }]));
}
