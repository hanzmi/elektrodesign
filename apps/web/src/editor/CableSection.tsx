import type { CableKind, Id } from '@ed/core';
import {
  cableOf,
  currentPath,
  isExtraLowVoltage,
  panelFeeder,
  setCableBends,
  setCableFree,
  setCableLocked,
  setCableRoutes,
  setCableType,
} from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';
import { TextField } from './fields';
import { CableFacts } from './CableFacts';
import { cableKey, metres, useLiveCableTable, useLiveCables, useRoutingOptions } from './routing';
import { Action } from '../ui/controls';
import { CableEntrySelect } from './CableEntry';
import { Section, SelectionCard, useDevicePlace } from './SelectionCard';

/** Kabel prvku (M4 C4, C7): typ, délka, stav, zamknutí a volné vedení. */
export function CableSection(props: { deviceId: Id }) {
  const cables = useLiveCables();
  return (
    <>
      {(['power', 'bus', 'signal'] as const).map((kind) => {
        const c = cables.byKey.get(cableKey(props.deviceId, kind));
        return c ? <CableBox key={kind} deviceId={props.deviceId} kind={kind} /> : null;
      })}
    </>
  );
}

export function CableBox(props: { deviceId: Id; kind: CableKind }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const cables = useLiveCables();
  const c = cables.byKey.get(cableKey(props.deviceId, props.kind))!;
  const entity = cableOf(p, props.deviceId, props.kind);
  const ref = { deviceId: props.deviceId, kind: props.kind };
  const locked = entity?.locked ?? false;
  const feeder = props.kind === 'power' && panelFeeder(p, props.deviceId) !== null;
  const { byCode } = useCatalog();
  const opts = useRoutingOptions();
  /** Nová cesta zamčeného kabelu, jehož konec se posunul. */
  const now = c.findings.includes('frozenMoved')
    ? currentPath(p, opts, props.deviceId, props.kind)
    : null;
  const led =
    props.kind === 'power' &&
    isExtraLowVoltage(byCode.get(p.devices[props.deviceId]?.catalogCode ?? '') ?? null);
  return (
    <fieldset className="cable-box" data-testid={`cable-${props.kind}`}>
      <legend>
        {t(
          props.kind === 'bus'
            ? 'cable.titleBus'
            : props.kind === 'signal'
              ? 'cable.titleSignal'
              : feeder
                ? 'cable.titleFeeder'
                : 'cable.title',
        )}
      </legend>
      <TextField
        label={t('cable.type')}
        value={entity?.cableType ?? ''}
        testId={`cable-type-${props.kind}`}
        onCommit={(v) => dispatch(setCableType({ ...ref, cableType: v.trim() || null }))}
      />
      {!entity?.cableType && c.cableType && (
        <p className="meta">
          {t(led ? 'cable.typeLed' : feeder ? 'cable.typeFeeder' : 'cable.typeDefault', {
            type: c.cableType,
          })}
        </p>
      )}
      <p className="cable-length" data-testid={`cable-length-${props.kind}`}>
        {c.lengthMm === null ? t('cable.lengthNone') : t('cable.length', { m: metres(c.lengthMm) })}{' '}
        <span className="meta">· {t(`cable.status.${c.status}`)}</span>
      </p>
      {c.lengthMm !== null && c.status === 'route' && (
        <p className="meta">
          {t('cable.detail', {
            path: metres(c.pathMm),
            stub: metres(c.stubMm),
            reserve: metres(c.reserveMm),
          })}
        </p>
      )}
      <label className="entry-field">
        {t('entry.cable')} <CableEntrySelect deviceId={props.deviceId} kind={props.kind} />
      </label>
      <CableRoutes deviceId={props.deviceId} kind={props.kind} />
      {c.findings
        .filter((f) => f !== 'reservesMissing')
        .map((f) => (
          <p key={f} className="hint warn" data-testid="cable-finding">
            {t(`cable.finding.${f}`)}
          </p>
        ))}
      {c.findings.includes('frozenMoved') && (
        <Action
          small
          data-testid="cable-refreeze"
          reason={now ? undefined : t('cable.finding.noRoute')}
          onClick={() => now && dispatch(setCableLocked({ ...ref, locked: true, frozen: now }))}
        >
          {now
            ? t('cable.refreeze', { m: metres(now.lengthMm + c.reserveMm) })
            : t('cable.refreezeNone')}
        </Action>
      )}
      <label className="check">
        <input
          type="checkbox"
          data-testid={`cable-lock-${props.kind}`}
          checked={locked}
          disabled={!locked && c.status === 'noRoute'}
          onChange={(e) =>
            dispatch(
              setCableLocked(
                e.target.checked
                  ? {
                      ...ref,
                      locked: true,
                      frozen: {
                        points: c.points,
                        edgeIds: c.edgeIds,
                        lengthMm: c.pathMm + c.stubMm,
                      },
                    }
                  : { ...ref, locked: false },
              ),
            )
          }
        />
        {t('cable.lock')}
      </label>
      <label className="check">
        <input
          type="checkbox"
          data-testid={`cable-free-${props.kind}`}
          checked={entity?.free ?? false}
          disabled={locked}
          onChange={(e) => dispatch(setCableFree({ ...ref, free: e.target.checked }))}
        />
        {t('cable.free')}
      </label>
    </fieldset>
  );
}

/** Ruční vedení: trasy, kterými má kabel projít (v pořadí od prvku), a kudy skutečně vede. */
function CableRoutes(props: { deviceId: Id; kind: CableKind }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const cables = useLiveCables();
  const c = cables.byKey.get(cableKey(props.deviceId, props.kind))!;
  const entity = cableOf(p, props.deviceId, props.kind);
  const via = entity?.viaRoutes ?? [];
  const ref = { deviceId: props.deviceId, kind: props.kind };
  const label = (id: Id) => p.routes[id]?.label ?? '?';
  const actual: string[] = [];
  for (const e of c.edgeIds) {
    const r = p.routeEdges[e]?.routeId;
    const l = r ? label(r) : null;
    if (l && actual.at(-1) !== l) actual.push(l);
  }
  const all = Object.values(p.routes).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  const locked = entity?.locked ?? false;
  const set = (viaRoutes: Id[]) => dispatch(setCableRoutes({ ...ref, viaRoutes }));
  return (
    <div className="cable-routes" data-testid={`cable-routes-${props.kind}`}>
      <span className="cable-routes-title">{t('cable.via')}</span>
      {actual.length > 0 && (
        <p className="meta" data-testid={`cable-actual-${props.kind}`}>
          {t('cable.viaActual', { routes: actual.join(' → ') })}
        </p>
      )}
      {locked ? (
        <p className="meta">{t('cable.viaLocked')}</p>
      ) : all.length === 0 ? (
        <p className="meta">{t('cable.viaNone')}</p>
      ) : (
        <>
          <div className="chips">
            {via.length === 0 && <span className="meta">{t('cable.viaAuto')}</span>}
            {via.map((r, i) => (
              <span key={`${r}-${i}`} className="chip" data-testid="cable-via">
                {label(r)}
                <button
                  className="linklike"
                  aria-label={t('cable.viaRemove', { label: label(r) })}
                  onClick={() => set(via.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="row">
            <select
              value=""
              data-testid={`cable-via-add-${props.kind}`}
              onChange={(e) => e.target.value && set([...via, e.target.value as Id])}
            >
              <option value="">{t('cable.viaAdd')}</option>
              {all
                .filter((r) => r.id !== via.at(-1))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
            </select>
            {via.length > 0 && (
              <button data-testid={`cable-via-reset-${props.kind}`} onClick={() => set([])}>
                {t('cable.viaReset')}
              </button>
            )}
          </div>
          <p className="hint">{t('cable.viaHint')}</p>
        </>
      )}
    </div>
  );
}

/**
 * Vybraný vodič (M4b): jeho kabel a nápověda k zalamování. Kuličkou uprostřed úseku vodič zalomíte
 * (stane se volným s vlastním tvarem), dvojklik na bod ho odebere, „Vést po trasách“ vrátí výpočet.
 */
export function CableProperties(props: { deviceId: Id; kind: CableKind; title: string }) {
  const { t } = useTranslation();
  const { project: p, dispatch, select } = useProjectStore();
  const place = useDevicePlace(props.deviceId);
  const cables = useLiveCables();
  const c = cables.byKey.get(cableKey(props.deviceId, props.kind));
  const { rows } = useLiveCableTable();
  const row = rows.find((r) => r.deviceId === props.deviceId && r.kind === props.kind);
  const entity = cableOf(p, props.deviceId, props.kind);
  const ref = { deviceId: props.deviceId, kind: props.kind };
  return (
    <SelectionCard
      of={{ kind: 'cable', id: props.deviceId, cable: props.kind }}
      testId="cable-properties"
      title={props.title}
      place={place}
      locked={entity?.locked}
      actions={
        <button onClick={() => select({ kind: 'device', id: props.deviceId })}>
          {t('selection.selectDevice')}
        </button>
      }
    >
      <Section id="wiring">
        {row && <CableFacts row={row} rows={rows} />}
        {c ? <CableBox deviceId={props.deviceId} kind={props.kind} /> : <p className="hint">—</p>}
      </Section>
      <Section id="place">
        <p className="hint">{t('cable.bendHint')}</p>
        {entity && entity.bends.length > 0 && (
          <p className="meta" data-testid="cable-bends">
            {t('cable.bends', { count: entity.bends.length })}{' '}
            <button
              data-testid="cable-bends-clear"
              disabled={entity.locked}
              onClick={() => dispatch(setCableBends({ ...ref, bends: [] }))}
            >
              {t('cable.bendsClear')}
            </button>
          </p>
        )}
        {entity?.free && (
          <button
            data-testid="cable-to-routes"
            disabled={entity.locked}
            onClick={() => dispatch(setCableFree({ ...ref, free: false }))}
          >
            {t('cable.toRoutes')}
          </button>
        )}
      </Section>
    </SelectionCard>
  );
}
