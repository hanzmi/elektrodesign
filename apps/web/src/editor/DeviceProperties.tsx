import { RoomBudget } from './RoomBudgetButton';
import { SiteDiary } from './SiteDiary';
import { recordPlace } from '../siteLabels';
import { CableEntry } from './CableEntry';
import { BulkEdit, SelectionScope } from './BulkEdit';
import { useBulkStore } from '../bulkEdit';
import { DeviceGroup } from './DeviceGroup';
import { SocketLoad } from './SocketLoad';
import { SocketRow } from './SocketRow';
import { framePitchMm } from '@ed/catalog';
import { INSTALL_MODES, type Id, type InstallMode } from '@ed/core';
import { isContact, isExtraLowVoltage, isPowered, setDeviceInstallMode } from '@ed/electrical';
import {
  createAssembly,
  resolveDevice,
  setDeviceFlags,
  snapToOpening,
  splitAssembly,
  updateAssembly,
  updateDevice,
  moveDevice,
} from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { RemoveButton } from './RemoveButton';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { NumberField, SelectField, TextField } from './fields';
import { PanelProperties } from './PanelProperties';
import { CableSection } from './CableSection';
import { DeviceProduct } from './DeviceProduct';
import { LedSection } from './LedSection';
import { useAssemblyBridge } from './bridges';
import { Section, SelectionCard, useDevicePlace } from './SelectionCard';
import { LinkStatus } from './ConnectPopover';
import { useCircuitLabels } from './circuit-labels';

/** Dosah hledání okna pro navázání prvku (mm). */
const BIND_REACH_MM = 600;

/** Vlastnosti vybraného prvku (M2): položka, výška, označení, vazba na okno, rámeček, zámek. */
export function DeviceProperties(props: { id: Id }) {
  const { t } = useTranslation();
  const { project, dispatch, select, setConnectFor } = useProjectStore();
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const place = useDevicePlace(props.id);
  const copied = useBulkStore((s) => s.source === props.id);
  const d = project.devices[props.id];
  if (!d) return null;
  const item = byCode.get(d.catalogCode);
  const pl = d.placement;
  const pose = resolveDevice(project, d)?.pose;

  const bind = () => {
    if (!pose || pl.kind !== 'wall') return;
    const w = snapToOpening(project, d.floorId, pose, BIND_REACH_MM);
    if (!w) {
      useProjectStore.setState({ commandError: t('device.noWindowNear') });
      return;
    }
    dispatch(
      moveDevice({
        id: d.id,
        placement: { kind: 'opening', openingId: w.openingId, alongMm: w.alongMm, side: pl.side },
      }),
    );
  };
  const record =
    pose && recordPlace(project, d.floorId, pose, pl.kind === 'wall' ? pl.wallId : undefined);
  const unbind = () => {
    if (pl.kind !== 'opening') return;
    const o = project.openings[pl.openingId];
    if (!o) return;
    dispatch(
      moveDevice({
        id: d.id,
        placement: {
          kind: 'wall',
          wallId: o.wallId,
          offsetMm: o.offsetMm + pl.alongMm,
          side: pl.side,
        },
      }),
    );
  };

  const asm = pl.kind === 'assembly' ? project.assemblies[pl.assemblyId] : undefined;
  const connectable =
    isPowered(item ?? null) || isContact(item ?? null) || isExtraLowVoltage(item ?? null);
  return (
    <SelectionCard
      of={{ kind: 'device', id: d.id }}
      kind={t('panel.selected.device')}
      title={d.label || item?.name || d.catalogCode}
      detail={
        <p className="meta" data-testid="device-item">
          {item
            ? [item.name, item.series ?? item.manufacturer].filter(Boolean).join(' · ')
            : t('device.unknownItem', { code: d.catalogCode })}
        </p>
      }
      place={place}
      locked={d.locked}
      origin={d.origin}
      pending={d.review === 'pending'}
      state={
        <>
          {connectable && <LinkStatus deviceId={d.id} labels={labels} testId="link-status" />}
          {asm && (
            <p className="ui-hint" data-testid="frame-position">
              {t('selection.position', {
                n: asm.members.indexOf(d.id) + 1,
                count: asm.members.length,
              })}
            </p>
          )}
        </>
      }
      actions={
        <>
          {item?.category !== 'panel' && (
            <button data-testid="device-connect" onClick={() => setConnectFor(d.id)}>
              {t('link.open')}
            </button>
          )}
          <button onClick={() => useBulkStore.setState({ source: d.id })}>
            {t(copied ? 'bulkEdit.copied' : 'bulkEdit.copy')}
          </button>
          {pl.kind === 'assembly' && (
            <button onClick={() => select({ kind: 'assembly', id: pl.assemblyId })}>
              {t('device.selectAssembly')}
            </button>
          )}
        </>
      }
    >
      <Section id="place">
        {d.mounting === 'wall' && pl.kind !== 'assembly' && (
          <>
            <NumberField
              label={t('device.height')}
              value={d.heightMm}
              testId="device-height"
              onCommit={(v) => dispatch(updateDevice({ id: d.id, heightMm: v }))}
            />
            {d.heightMm === null && <p className="hint">{t('device.heightMissing')}</p>}
          </>
        )}
        <p className="meta" data-testid="device-bound">
          {t(`device.bound.${pl.kind}`)}
        </p>
        {pl.kind === 'wall' && (
          <button data-testid="device-bind-opening" onClick={bind}>
            {t('device.bindOpening')}
          </button>
        )}
        {pl.kind === 'opening' && <button onClick={unbind}>{t('device.unbindOpening')}</button>}
        {item?.category === 'socket' && d.mounting === 'wall' && pl.kind === 'wall' && (
          <SocketRow key={d.id} source={d} />
        )}
      </Section>
      <Section id="wiring">
        {item?.category === 'panel' && <PanelProperties deviceId={d.id} />}
        <LedSection key={`led-${d.id}`} device={d} />
        <CableSection deviceId={d.id} />
      </Section>
      <Section id="params">
        <TextField
          label={t('device.label')}
          value={d.label}
          onCommit={(v) => dispatch(updateDevice({ id: d.id, label: v }))}
        />
        <DeviceProduct deviceId={d.id} />
        <SocketLoad ids={[d.id]} />
      </Section>
      <Section id="results">
        <RoomBudget key={'budget' + d.id} entityId={d.id} />
        {record && <SiteDiary key={'site' + d.id} place={record} />}
      </Section>
      <Section id="advanced">
        <label className="entry-field">
          {t('entry.title')} <CableEntry device={d} />
        </label>
        {d.cableEntry && <p className="hint">{t('entry.info')}</p>}
        {isPowered(item ?? null) && (
          <SelectField
            label={t('installMode.label')}
            value={d.installMode ?? ''}
            testId="device-install-mode"
            options={[
              ['', t('installMode.inherit', { mode: t(`installMode.${project.installMode}`) })],
              ...INSTALL_MODES.map((m) => [m, t(`installMode.${m}`)] as [string, string]),
            ]}
            onChange={(v) =>
              dispatch(
                setDeviceInstallMode({ deviceId: d.id, mode: (v || null) as InstallMode | null }),
              )
            }
          />
        )}
        {d.reason && <p className="meta">{d.reason}</p>}
        <label className="check">
          <input
            type="checkbox"
            checked={d.locked}
            onChange={(e) => dispatch(setDeviceFlags({ id: d.id, locked: e.target.checked }))}
          />
          {t('entity.locked')}
        </label>
      </Section>
      <RemoveButton of={{ kind: 'device', id: d.id }} />
    </SelectionCard>
  );
}

/** Vlastnosti rámečku: orientace, výška, rozteč, rozložení. */
export function AssemblyProperties(props: { id: Id }) {
  const { t } = useTranslation();
  const { project, dispatch, select } = useProjectStore();
  const { byCode } = useCatalog();
  const place = useDevicePlace(project.assemblies[props.id]?.members[0]);
  const a = project.assemblies[props.id];
  if (!a) return null;
  return (
    <SelectionCard
      of={{ kind: 'assembly', id: a.id }}
      title={t('panel.selected.assembly')}
      detail={<p className="meta">{t('assembly.members', { count: a.members.length })}</p>}
      place={place}
      locked={a.members.some((id) => project.devices[id]?.locked)}
      state={<p className="ui-hint">{t('selection.frame')}</p>}
    >
      <Section id="place">
        <SelectField
          label={t('assembly.orientation')}
          value={a.orientation}
          options={[
            ['horizontal', t('assembly.horizontal')],
            ['vertical', t('assembly.vertical')],
          ]}
          onChange={(v) =>
            dispatch(updateAssembly({ id: a.id, orientation: v as 'horizontal' | 'vertical' }))
          }
        />
        <NumberField
          label={t('assembly.height')}
          value={a.heightMm ?? 0}
          testId="assembly-height"
          onCommit={(v) => dispatch(updateAssembly({ id: a.id, heightMm: v }))}
        />
        <NumberField
          label={t('assembly.pitch')}
          value={a.pitchMm}
          onCommit={(v) => dispatch(updateAssembly({ id: a.id, pitchMm: v }))}
        />
      </Section>
      <Section id="params">
        <div className="selection-positions" role="group" aria-label={t('selection.positions')}>
          {a.members.map((id, i) => {
            const d = project.devices[id];
            const name = d && (byCode.get(d.catalogCode)?.name ?? d.catalogCode);
            return (
              <button
                key={id}
                data-testid="frame-member"
                onClick={() => select({ kind: 'device', id })}
              >
                {i + 1}. {[d?.label, name].filter(Boolean).join(' · ')}
              </button>
            );
          })}
        </div>
        <TextField
          label={t('assembly.box')}
          value={a.boxType ?? ''}
          onCommit={(v) => dispatch(updateAssembly({ id: a.id, boxType: v || null }))}
        />
        <SocketLoad ids={a.members} />
      </Section>
      <Section id="results">
        <RoomBudget key={'budget' + a.id} entityId={a.id} />
      </Section>
      <button data-testid="assembly-split" onClick={() => dispatch(splitAssembly({ id: a.id }))}>
        {t('assembly.split')}
      </button>
    </SelectionCard>
  );
}

/** Výběr více prvků (Shift + klik): složení do rámečku (C5). */
export function MultiDeviceProperties() {
  const { t } = useTranslation();
  const { project, batch, multi, select } = useProjectStore();
  const bridgeOf = useAssemblyBridge();
  const { catalog, byCode } = useCatalog();
  const locked = multi.filter((id) => project.devices[id]?.locked).length;
  const first = project.devices[multi[0]!];
  const item = first ? byCode.get(first.catalogCode) : undefined;
  const series =
    item &&
    catalog.series.find((s) => s.manufacturer === item.manufacturer && s.name === item.series);
  const frame = (orientation: 'horizontal' | 'vertical') => {
    batch(
      [
        createAssembly({
          deviceIds: multi,
          orientation,
          pitchMm: item ? framePitchMm(catalog, item) : 71,
          ...(series ? { maxSlots: series.maxFrameSlots } : {}),
          boxType: project.placementDefaults.boxType,
        }),
        bridgeOf(multi[0]!),
      ],
      t('frame.undoJoin'),
    );
    const asm = Object.values(useProjectStore.getState().project.assemblies).find((a) =>
      a.members.includes(multi[0]!),
    );
    if (asm) select({ kind: 'assembly', id: asm.id });
  };
  return (
    <SelectionCard
      of={null}
      testId="multi"
      title={t('device.multi', { count: multi.length })}
      state={
        locked > 0 && (
          <p className="ui-hint" data-testid="multi-locked">
            {t('selection.multiLocked', { count: locked })}
          </p>
        )
      }
    >
      <SelectionScope ids={multi} />
      <BulkEdit ids={multi} />
      <DeviceGroup key={multi.join(',')} />
      <button
        data-testid="frame-horizontal"
        disabled={multi.length < 2}
        onClick={() => frame('horizontal')}
      >
        {t('device.toFrameH')}
      </button>
      <button disabled={multi.length < 2} onClick={() => frame('vertical')}>
        {t('device.toFrameV')}
      </button>
    </SelectionCard>
  );
}
