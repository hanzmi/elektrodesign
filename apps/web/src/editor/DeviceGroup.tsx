import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { planDeviceGroup, type GroupAction } from '@ed/electrical';
import { useProjectStore } from '../store';
import { useCatalog } from '../catalog';

export function DeviceGroup() {
  const { t } = useTranslation();
  const { project, multi, batch } = useProjectStore();
  const { byCode } = useCatalog();
  const devices = multi.map((id) => project.devices[id]);
  const [height, setHeight] = useState('');
  const [message, setMessage] = useState('');
  if (multi.length < 2) return null;
  if (
    devices.some(
      (d) => !d || d.locked || d.placement.kind === 'assembly' || d.placement.kind === 'opening',
    )
  )
    return <p className="hint">{t('bulk.selection')}</p>;
  const wall = devices[0]!.placement;
  const same =
    wall.kind === 'wall' &&
    devices.every(
      (d) =>
        d?.placement.kind === 'wall' &&
        d.placement.wallId === wall.wallId &&
        d.placement.side === wall.side,
    );
  function apply(action: GroupAction) {
    const result = planDeviceGroup(
      project,
      multi,
      action,
      Number(height),
      (code) => byCode.get(code)?.category ?? 'other',
    );
    if (typeof result === 'string') {
      setMessage(result);
      return;
    }
    if (!result.length) {
      setMessage('unchanged');
      return;
    }
    batch(result, t('bulk.' + action));
    setMessage('');
  }
  return (
    <fieldset className="socket-row">
      <legend>{t('bulk.title')}</legend>
      <small>{t('bulk.shortcuts')}</small>
      {devices.every((d) => d?.placement.kind === 'wall' && d.mounting === 'wall') && (
        <>
          <label>
            {t('bulk.heightLabel')}
            <input
              type="number"
              min="1"
              value={height}
              onChange={(e) => {
                setHeight(e.target.value);
                setMessage('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') apply('height');
              }}
            />
          </label>
          <button disabled={!height} onClick={() => apply('height')}>
            {t('bulk.height')}
          </button>
        </>
      )}
      {!same && (
        <>
          <small>{t('bulk.hint')}</small>
          <button onClick={() => apply('alignY')}>{t('bulk.alignY')}</button>
          <button onClick={() => apply('alignX')}>{t('bulk.alignX')}</button>
        </>
      )}
      {multi.length >= 3 && (
        <>
          <small>{t('bulk.fixed')}</small>
          {same ? (
            <button onClick={() => apply('spreadWall')}>{t('bulk.spreadWall')}</button>
          ) : (
            <>
              <button onClick={() => apply('spreadX')}>{t('bulk.spreadX')}</button>
              <button onClick={() => apply('spreadY')}>{t('bulk.spreadY')}</button>
            </>
          )}
        </>
      )}
      {message && <p role={message === 'unchanged' ? 'status' : 'alert'}>{t('bulk.' + message)}</p>}
    </fieldset>
  );
}
