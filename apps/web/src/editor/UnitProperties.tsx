import type { Id, ServicePort } from '@ed/core';
import { isAir, portSpec, saveUnit, serviceReport } from '@ed/services';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { RemoveButton } from './RemoveButton';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { OptionalNumberField, SelectField, TextField } from './fields';
import { placeAt } from '@ed/geometry';
import { placeText, Section, SelectionCard } from './SelectionCard';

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
    <SelectionCard
      of={{ kind: 'unit', id }}
      testId="unit-properties"
      kind={t(`services.kind.${u.kind}`)}
      title={u.name || t(`services.kind.${u.kind}`)}
      place={placeText(
        placeAt(p, u.floorId, u).roomId && p.rooms[placeAt(p, u.floorId, u).roomId!]?.name,
        p.floors[u.floorId]?.name,
      )}
      locked={u.locked}
    >
      <Section id="params">
        <TextField
          label={t('services.name')}
          value={u.name}
          testId="unit-name"
          onCommit={(name) => save({ name })}
        />
        {u.kind === 'radiator' && (
          <SelectField
            label={t('radiators.type')}
            value={u.radiator ?? ''}
            testId="unit-radiator"
            options={[
              ['', '—'],
              ...[
                ...new Set([
                  ...(p.heat?.radiators?.types ?? []).map((x) => x.name),
                  ...(u.radiator ? [u.radiator] : []),
                ]),
              ].map((x) => [x, x] as [string, string]),
            ]}
            onChange={(v) => save({ radiator: v || null })}
          />
        )}
      </Section>
      <Section id="wiring">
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
      </Section>
      <Section id="advanced">
        <label className="check">
          <input
            type="checkbox"
            data-testid="unit-lock"
            checked={u.locked}
            onChange={(e) => save({ locked: e.target.checked })}
          />
          {t('services.locked')}
        </label>
      </Section>
      <RemoveButton of={{ kind: 'unit', id }} />
    </SelectionCard>
  );
}
