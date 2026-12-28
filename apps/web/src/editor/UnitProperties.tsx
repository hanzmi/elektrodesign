import type { Id, ServicePort } from '@ed/core';
import { isAir, portSpec, removeUnit, saveUnit, serviceReport } from '@ed/services';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { Panel } from './Panel';
import { Action } from '../ui/controls';

const fmt = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/** Vlastnosti zařízení TZB: název, přípojky s průtokem a výškou, řízení ventilu. */
export function UnitProperties({ id }: { id: Id }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const { byCode } = useCatalog();
  const report = useMemo(() => serviceReport(p), [p]);
  const u = p.units[id];
  if (!u) return null;
  const save = (change: Partial<Parameters<typeof saveUnit>[0]>) =>
    dispatch(
      saveUnit({
        id,
        floorId: u.floorId,
        x: u.x,
        y: u.y,
        kind: u.kind,
        name: u.name,
        ...change,
      }),
    );
  const setPort = (medium: string, change: Partial<ServicePort>) =>
    save({ ports: u.ports.map((q) => (q.medium === medium ? { ...q, ...change } : q)) });
  return (
    <Panel title={t(`services.kind.${u.kind}`)} testId="unit-properties">
      <TextField
        label={t('services.name')}
        value={u.name}
        testId="unit-name"
        onCommit={(name) => save({ name })}
      />
      {u.ports.map((q) => {
        const spec = portSpec(u.kind, q.medium)!;
        const found = report.ports.find((x) => x.unitId === id && x.medium === q.medium);
        const unit = isAir(q.medium) ? 'm³/h' : 'l/min';
        return (
          <fieldset key={q.medium} className="unit-port">
            <legend>{t(`services.medium.${q.medium}`)}</legend>
            {!spec.auto && q.medium !== 'circulation' && (
              <OptionalNumberField
                label={t(spec.role === 'root' ? 'services.available' : 'services.flow', { unit })}
                value={q.flow}
                testId={`unit-flow-${q.medium}`}
                onCommit={(flow) => setPort(q.medium, { flow })}
              />
            )}
            <OptionalNumberField
              label={t('services.portHeight')}
              value={q.zMm}
              testId={`unit-height-${q.medium}`}
              onCommit={(zMm) => setPort(q.medium, { zMm })}
            />
            <p className="meta" data-testid={`unit-state-${q.medium}`}>
              {t(found?.nodeId ? 'services.connected' : 'services.notConnected')}
              {(spec.role === 'root' || spec.auto) &&
                found?.flow != null &&
                ` · ${t('services.demand', { flow: fmt(found.flow), unit })}`}
            </p>
          </fieldset>
        );
      })}
      {u.kind === 'irrigationValve' && (
        <SelectField
          label={t('services.control')}
          value={u.controlDeviceId ?? ''}
          testId="unit-control"
          options={[
            ['', t('services.noControl')],
            ...Object.values(p.devices).map(
              (d) =>
                [d.id, d.label || (byCode.get(d.catalogCode)?.name ?? d.catalogCode)] as [
                  string,
                  string,
                ],
            ),
          ]}
          onChange={(v) => save({ controlDeviceId: (v || null) as Id | null })}
        />
      )}
      <label className="check">
        <input
          type="checkbox"
          data-testid="unit-lock"
          checked={u.locked}
          onChange={(e) => save({ locked: e.target.checked })}
        />
        {t('services.locked')}
      </label>
      <Action kind="danger" disabled={u.locked} onClick={() => dispatch(removeUnit({ id }))}>
        {t('action.delete')}
      </Action>
    </Panel>
  );
}
