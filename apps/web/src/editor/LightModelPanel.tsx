import type { Id, RoomLight } from '@ed/core';
import {
  type LightGap,
  type LightRoom,
  LIGHT_DEFAULTS,
  removePhotometry,
  roomLight,
  savePhotometry,
} from '@ed/electrical';
import { updateDevice, updateRoom } from '@ed/geometry';
import { readPhotometricFile } from '@ed/io';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { roomLighting } from '../roomLighting';
import { useProjectStore } from '../store';
import { NumberField, OptionalNumberField } from './fields';

type Light = ReturnType<typeof roomLighting>['lights'][number];

/** Odrazy, denní světlo a předpoklady místnosti. */
export function RoomLightPanel(props: {
  roomId: Id;
  model: LightRoom;
  gaps: LightGap[];
  reflections: boolean;
  daylight: boolean;
  onReflections: (v: boolean) => void;
  onDaylight: (v: boolean) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const set = roomLight(p, props.roomId);
  const own = p.rooms[props.roomId]!.lighting ?? {};
  const field = (key: keyof RoomLight) => (
    <NumberField
      key={key}
      label={t(`lux.${key}`)}
      value={set[key]}
      onCommit={(v) => dispatch(updateRoom({ id: props.roomId, lighting: { ...own, [key]: v } }))}
    />
  );
  return (
    <section className="lux-model" data-testid="lux-model">
      <h3>{t('lux.title')}</h3>
      <label>
        <input
          type="checkbox"
          data-testid="lux-reflections"
          checked={props.reflections}
          onChange={(e) => props.onReflections(e.target.checked)}
        />{' '}
        {t('lux.reflections')}
      </label>
      <label>
        <input
          type="checkbox"
          data-testid="lux-daylight"
          checked={props.daylight}
          disabled={props.model.windows.length === 0}
          onChange={(e) => props.onDaylight(e.target.checked)}
        />{' '}
        {t('lux.daylight')}
      </label>
      {(props.reflections || props.daylight) && (
        <details>
          <summary>{t('lux.assumptions')}</summary>
          <div className="lux-fields">
            {(['ceilingPct', 'wallsPct', 'floorPct', 'furniturePct'] as const).map(field)}
            {props.daylight && (['glassPct', 'groundPct'] as const).map(field)}
          </div>
          <p>{t('lux.defaults', LIGHT_DEFAULTS)}</p>
        </details>
      )}
      {props.gaps.map((g) => (
        <p key={g.code}>{t(`lux.gap.${g.code}`, { count: g.count })}</p>
      ))}
      {props.daylight && <p>{t('lux.daylightNote')}</p>}
    </section>
  );
}

/** Křivka svítivosti, difuzor a směr vybraného světla. */
export function LightCurvePanel({ light, members }: { light: Light; members: Light[] }) {
  const { t } = useTranslation();
  const { project: p, dispatch, batch } = useProjectStore();
  const [error, setError] = useState('');
  const file = light.d.light?.photometryId ? p.photometries[light.d.light.photometryId] : undefined;
  const own = light.d.light;
  const change = (patch: { up?: boolean; diffuserPct?: number | undefined }) =>
    batch(
      members.map((m) => {
        const { up = m.d.light?.up } = patch;
        const cover = 'diffuserPct' in patch ? patch.diffuserPct : m.d.light?.diffuserPct;
        const next = { ...m.light };
        delete next.up;
        delete next.diffuserPct;
        if (up) next.up = true;
        if (cover !== undefined) next.diffuserPct = cover;
        return updateDevice({ id: m.d.id, light: next });
      }),
      t('lux.change'),
    );
  const files = Object.values(p.photometries).sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  return (
    <div className="lux-curve" data-testid="lux-curve">
      <label>
        <input
          type="checkbox"
          data-testid="lux-up"
          checked={own?.up === true}
          onChange={(e) => change({ up: e.target.checked })}
        />{' '}
        {t('lux.up')}
      </label>
      <label>
        <input
          type="checkbox"
          data-testid="lux-diffuser"
          checked={own?.diffuserPct !== undefined}
          onChange={(e) => change({ diffuserPct: e.target.checked ? 70 : undefined })}
        />{' '}
        {t('lux.diffuser')}
      </label>
      {own?.diffuserPct !== undefined && (
        <NumberField
          label={t('lux.diffuserPct')}
          value={own.diffuserPct}
          onCommit={(diffuserPct) => change({ diffuserPct })}
        />
      )}
      {!light.strip && (
        <>
          {files.length > 0 && (
            <select
              aria-label={t('lux.curve')}
              data-testid="lux-curve-select"
              value={file?.id ?? ''}
              onChange={(e) => {
                const next = p.photometries[e.target.value as Id];
                const base = { ...light.light, ...own };
                delete base.photometryId;
                dispatch(
                  updateDevice({
                    id: light.d.id,
                    light: next
                      ? {
                          ...base,
                          photometryId: next.id,
                          lumens: next.lumens,
                          watts: next.watts ?? base.watts,
                        }
                      : base,
                  }),
                );
              }}
            >
              <option value="">{t('lux.noCurve')}</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          <label>
            {t('lux.import')}
            <input
              type="file"
              accept=".ies,.ldt"
              data-testid="lux-curve-input"
              onChange={async (e) => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                if (!picked) return;
                try {
                  const data = readPhotometricFile(new Uint8Array(await picked.arrayBuffer()));
                  setError('');
                  dispatch(
                    savePhotometry({
                      data: {
                        ...data,
                        name: data.name || picked.name,
                        fileName: picked.name.slice(0, 200),
                      },
                      deviceIds: [light.d.id],
                    }),
                  );
                } catch (x) {
                  setError(x instanceof Error ? x.message : String(x));
                }
              }}
            />
          </label>
          {file && (
            <p data-testid="lux-curve-info">
              {[file.name, file.manufacturer, `${Math.round(file.lumens)} lm`, file.fileName]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {files
            .filter((f) => !Object.values(p.devices).some((d) => d.light?.photometryId === f.id))
            .map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => dispatch(removePhotometry({ id: f.id }))}
              >
                {t('lux.removeCurve', { name: f.name })}
              </button>
            ))}
          {file && own?.diffuserPct !== undefined && <p>{t('lux.diffuserWins')}</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** Barva světla a meze výkonu. Mez omezí jen svit, kabely se dál dimenzují na plný příkon. */
export function LightOutputPanel({ light, members }: { light: Light; members: Light[] }) {
  const { t } = useTranslation();
  const { batch } = useProjectStore();
  const own = light.d.light;
  type Patch = {
    [K in 'colorK' | 'warmK' | 'coolK' | 'limitW' | 'channelLimitW']?: number | number[] | null;
  };
  const change = (patch: Patch) =>
    batch(
      members.map((m) => {
        const next = { ...m.light } as Record<string, unknown>;
        for (const [k, v] of Object.entries(patch))
          if (v === null) delete next[k];
          else next[k] = v;
        return updateDevice({ id: m.d.id, light: next as typeof m.light });
      }),
      t('lux.changeOutput'),
    );
  const unit = light.strip ? 'W/m' : 'W';
  const field = (key: 'colorK' | 'warmK' | 'coolK') => (
    <OptionalNumberField
      key={key}
      label={t(`lux.${key}`)}
      testId={`lux-${key}`}
      value={own?.[key] ?? null}
      onCommit={(v) => change({ [key]: v })}
    />
  );
  const limits = own?.channelLimitW;
  const channel = (i: 0 | 1) => (
    <OptionalNumberField
      key={i}
      label={t(i ? 'lux.coolLimit' : 'lux.warmLimit', { unit })}
      value={limits?.[i] ?? null}
      onCommit={(v) => {
        // bez meze platí plný příkon kanálu
        const full = light.channelW;
        const next = [0, 1].map((k) => (k === i ? (v ?? full[k]!) : (limits?.[k] ?? full[k]!)));
        change({ channelLimitW: next.every((w, k) => w >= full[k]!) ? null : next });
      }}
    />
  );
  return (
    <details className="lux-output" data-testid="lux-output">
      <summary>{t('lux.output')}</summary>
      <div className="lux-fields">
        {light.cct ? (['warmK', 'coolK'] as const).map(field) : field('colorK')}
        <OptionalNumberField
          label={t('lux.limitW', { unit })}
          testId="lux-limitW"
          value={own?.limitW ?? null}
          onCommit={(v) => change({ limitW: v })}
        />
        {light.cct && ([0, 1] as const).map(channel)}
      </div>
      <p>{t('lux.outputNote')}</p>
    </details>
  );
}
