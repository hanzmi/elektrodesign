import type { Id } from '@ed/core';
import { cableOf, setCableFree, setCableLocked, setCableType } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { TextField } from './fields';
import { cableKey, metres, useCables } from './routing';

/** Kabel prvku (M4 C4, C7): typ, délka, stav, zamknutí a volné vedení. */
export function CableSection(props: { deviceId: Id }) {
  const cables = useCables();
  return (
    <>
      {(['power', 'bus'] as const).map((kind) => {
        const c = cables.byKey.get(cableKey(props.deviceId, kind));
        return c ? <CableBox key={kind} deviceId={props.deviceId} kind={kind} /> : null;
      })}
    </>
  );
}

function CableBox(props: { deviceId: Id; kind: 'power' | 'bus' }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const cables = useCables();
  const c = cables.byKey.get(cableKey(props.deviceId, props.kind))!;
  const entity = cableOf(p, props.deviceId, props.kind);
  const ref = { deviceId: props.deviceId, kind: props.kind };
  const locked = entity?.locked ?? false;
  return (
    <fieldset className="cable-box" data-testid={`cable-${props.kind}`}>
      <legend>{t(props.kind === 'bus' ? 'cable.titleBus' : 'cable.title')}</legend>
      <TextField
        label={t('cable.type')}
        value={entity?.cableType ?? ''}
        testId={`cable-type-${props.kind}`}
        onCommit={(v) => dispatch(setCableType({ ...ref, cableType: v.trim() || null }))}
      />
      {!entity?.cableType && c.cableType && (
        <p className="meta">{t('cable.typeDefault', { type: c.cableType })}</p>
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
      {c.findings
        .filter((f) => f !== 'reservesMissing')
        .map((f) => (
          <p key={f} className="hint warn" data-testid="cable-finding">
            {t(`cable.finding.${f}`)}
          </p>
        ))}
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
