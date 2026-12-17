import type { PanelDevice } from '@ed/core';
import {
  FUSE_TERMINAL,
  dcFuse,
  dcFuseIssues,
  ledActuatorAmps,
  parkPanelFuse,
  updatePanelDevice,
} from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { OptionalNumberField } from './fields';
import { useProjectStore } from '../store';

const num = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/** Celkový proud LED aktoru a pojistka v přívodu V+, když zdroj dá víc, než aktor snese. */
export function LedFuse({ pd }: { pd: PanelDevice }) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const dispatch = useProjectStore((s) => s.dispatch);
  const { byCode } = useCatalog();
  const f = dcFuse(p, pd);
  const supply = f ? p.panelDevices[f.supplyId]! : null;
  const loadA = f ? ledActuatorAmps(p, (code) => byCode.get(code) ?? null, pd.id) : 0;
  const values = f && {
    label: pd.label,
    supply: f.supplyIds.map((id) => p.panelDevices[id]!.label).join(' + '),
    supplyA: num(f.supplyMaxA ?? 0),
    maxA: num(f.actuatorMaxA ?? 0),
    fuseMaxA: num(f.fuseMaxA ?? 0),
    fuseA: num(f.fuseA ?? 0),
    terminalA: num(FUSE_TERMINAL.maxA),
    a: num(loadA),
    type: FUSE_TERMINAL.type,
    fuse: FUSE_TERMINAL.fuse,
    v: FUSE_TERMINAL.voltageV,
  };
  return (
    <>
      <OptionalNumberField
        label={t('panelDevice.inputMaxA')}
        value={pd.inputMaxA ?? null}
        testId="pd-input-max"
        onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, inputMaxA: v }))}
      />
      {!pd.inputMaxA && pd.channelMaxA && pd.channels && (
        <p className="meta">
          {t('panelDevice.inputFromChannels', { a: num(pd.channelMaxA * pd.channels) })}
        </p>
      )}
      {f && values && (
        <>
          <p className={f.needed ? 'hint' : 'meta'} data-testid="pd-fuse-state">
            {t(
              f.needed === null
                ? 'panelDevice.fuseUnknown'
                : f.needed
                  ? 'panelDevice.fuseNeeded'
                  : 'panelDevice.fuseNotNeeded',
              values,
            )}
          </p>
          {f.fitted && (
            <OptionalNumberField
              label={t('panelDevice.fuse')}
              value={pd.fuseA ?? null}
              testId="pd-fuse"
              onCommit={(v) => dispatch(updatePanelDevice({ id: pd.id, fuseA: v }))}
            />
          )}
          {f.fitted && f.auto && (
            <p className="meta" data-testid="pd-fuse-auto">
              {t(
                f.channelsA === null
                  ? 'panelDevice.fuseAutoLimit'
                  : f.channelsA > f.fuseA! + 1e-6
                    ? 'panelDevice.fuseAutoCapped'
                    : 'panelDevice.fuseAuto',
                {
                  ...values,
                  n: f.channels,
                  channelA: num(pd.channelMaxA ?? 0),
                  sum: num(f.channelsA ?? 0),
                  source: t(
                    f.noStrips ? 'panelDevice.fuseAllChannels' : 'panelDevice.fuseConnected',
                  ),
                },
              )}
            </p>
          )}
          {f.fitted && pd.fuseSlot && (
            <p className="meta">
              {t('panelView.position', {
                row: pd.fuseSlot.row + 1,
                index: num(pd.fuseSlot.index + 1),
              })}{' '}
              <button
                data-testid="pd-fuse-park"
                onClick={() => dispatch(parkPanelFuse({ id: pd.id }))}
              >
                {t('panelDevice.fusePark')}
              </button>
            </p>
          )}
          {f.fitted && supply!.dcVoltageV === 12 && (
            <p className="meta">{t('panelDevice.fuse12V', values)}</p>
          )}
          {dcFuseIssues(f, loadA).map((code) => (
            <p key={code} className="hint warn" data-testid={`pd-fuse-${code}`}>
              {t(`findings.${code}`, values)}
            </p>
          ))}
        </>
      )}
    </>
  );
}
