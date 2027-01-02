import { type Id, mirrorEquipment, turnEquipment } from '@ed/core';
import { copyEquipment, pasteEquipment } from '@ed/geometry';
import { removeObjects } from '../objectActions';
import { useProjectStore } from '../store';
export function equipmentAction(key: string, ids?: Id[]) {
  const { floorId, equipmentClipboard, project, dispatch, requestFocus, ...store } =
    useProjectStore.getState();
  const equipmentIds = ids ?? store.equipmentIds;
  if (key === 'delete') {
    removeObjects(equipmentIds.map((id) => ({ kind: 'equipment', id })));
    return;
  }
  if (key === 'rotate' || key === 'mirror') {
    if (equipmentIds.length)
      dispatch((key === 'rotate' ? turnEquipment : mirrorEquipment)({ ids: equipmentIds }));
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
