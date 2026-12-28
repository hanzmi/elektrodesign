import type { Id, LightScene } from '@ed/core';
import { updateRoom } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import {
  type roomLighting,
  captureScene,
  groupMix,
  lightingResult,
  sceneSettings,
  yearlyKwh,
} from '../roomLighting';
import { ids, useProjectStore } from '../store';
import { OptionalNumberField, TextField } from './fields';
import { Action } from '../ui/controls';

const fmt = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 1 });

/** Uložené světelné scény místnosti, jejich příkon a roční spotřeba. */
export function LightScenes(props: {
  roomId: Id;
  scene: ReturnType<typeof roomLighting>;
  levels: Record<string, number>;
  mix: Record<string, number[]>;
  reflected: ReadonlyMap<Id, number[]> | undefined;
  onApply: (s: ReturnType<typeof sceneSettings>) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const scenes = p.rooms[props.roomId]!.lightScenes ?? [];
  const save = (lightScenes: LightScene[]) =>
    dispatch(updateRoom({ id: props.roomId, lightScenes }));
  const change = (id: Id, patch: Partial<LightScene>) =>
    save(scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const rows = scenes.map((s) => {
    const set = sceneSettings(props.scene, s);
    const r = lightingResult(
      props.scene,
      set.levels,
      groupMix(props.scene, set.mix),
      props.reflected,
    );
    return { s, set, watts: r.watts, avg: r.avg };
  });
  const year = yearlyKwh(rows.map((r) => ({ watts: r.watts, hours: r.s.hoursPerYear })));
  return (
    <section className="lux-model" data-testid="lux-scenes">
      <h3>{t('lux.scenes')}</h3>
      <button
        data-testid="lux-scene-add"
        disabled={props.scene.lights.length === 0}
        onClick={() =>
          save([
            ...scenes,
            {
              id: ids.next(),
              name: t('lux.sceneName', { n: scenes.length + 1 }),
              hoursPerYear: null,
              levels: captureScene(props.scene, props.levels, props.mix),
            },
          ])
        }
      >
        {t('lux.sceneAdd')}
      </button>
      {rows.map(({ s, set, watts, avg }) => (
        <div key={s.id} className="lux-scene" data-testid="lux-scene">
          <TextField
            label={t('lux.sceneLabel')}
            value={s.name}
            onCommit={(name) => name.trim() && change(s.id, { name: name.trim() })}
          />
          <OptionalNumberField
            label={t('lux.hours')}
            testId="lux-scene-hours"
            value={s.hoursPerYear}
            onCommit={(hoursPerYear) => change(s.id, { hoursPerYear })}
          />
          <p>
            {fmt(avg)} lx · {fmt(watts)} W
            {s.hoursPerYear !== null && ` · ${fmt((watts * s.hoursPerYear) / 1000)} kWh`}
          </p>
          <div className="lux-tools">
            <button data-testid="lux-scene-apply" onClick={() => props.onApply(set)}>
              {t('lux.sceneApply')}
            </button>
            <button
              onClick={() =>
                change(s.id, { levels: captureScene(props.scene, props.levels, props.mix) })
              }
            >
              {t('lux.sceneUpdate')}
            </button>
            <Action kind="danger" onClick={() => save(scenes.filter((x) => x.id !== s.id))}>
              {t('action.delete')}
            </Action>
          </div>
        </div>
      ))}
      {scenes.length > 0 && (
        <p data-testid="lux-year">
          {t('lux.year', { kwh: fmt(year.kwh) })}
          {year.unknown > 0 && ` ${t('lux.yearUnknown', { count: year.unknown })}`}
        </p>
      )}
    </section>
  );
}
