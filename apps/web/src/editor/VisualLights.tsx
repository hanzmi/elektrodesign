import type { Id } from '@ed/core';
import { mixForKelvin } from '@ed/electrical';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { LIGHT_PLANE_MM, lightColor, lightKey } from '../twinLight';
import { useNavStore } from '../navigate';
import { palette, scale } from './lux-scale';
import { useSimState } from './sim-state';
import type { LitRoom } from './useTwinLight';
import { useVisualState } from './visual-state';

const num = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 0 });
/** Světla místnosti ve 3D: jas, bílá a součty ze stejného výpočtu jako okno Osvětlení. */
export function VisualLights({
  rooms,
  busy,
  error,
  byKnx,
}: {
  rooms: LitRoom[];
  busy: boolean;
  error: string | null;
  /** Jas právě určuje simulace KNX. */
  byKnx: boolean;
}) {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const view = useVisualState();
  const sim = useSimState();
  const name = (id: Id) => p.rooms[id]?.name || p.rooms[id]?.number || t('room.unnamed');
  return (
    <details open={view.light !== 'day'} className="visual-card" data-testid="visual-lights">
      <summary>{t('visual.lights.title')}</summary>
      <div className="row" role="group" aria-label={t('visual.lights.title')}>
        {(['day', 'lamps', 'lux'] as const).map((m) => (
          <button
            key={m}
            data-testid={`visual-light-${m}`}
            aria-pressed={view.light === m}
            onClick={() => view.set({ light: m })}
          >
            {t(`visual.lights.${m}`)}
          </button>
        ))}
      </div>
      {view.light === 'lux' && (
        <div className="visual-scale" aria-label={t('visual.lights.scale')}>
          {scale.map((v, i) => (
            <span key={v} style={{ background: palette[i], color: i < 2 ? '#fff' : '#111' }}>
              {v}
            </span>
          ))}{' '}
          lx
        </div>
      )}
      {!rooms.length && <p>{t('visual.lights.empty')}</p>}
      {busy && <p role="status">{t('visual.lights.busy')}</p>}
      {error && <p role="alert">{t('visual.lights.failed', { why: error })}</p>}
      {byKnx && <p className="hint">{t('visual.lights.byKnx')}</p>}
      {rooms.map(({ id, scene, result }) => {
        const keys = [...new Map(scene.lights.map((l) => [lightKey(scene, l), l])).entries()];
        return (
          <fieldset key={id} data-testid="visual-light-room">
            <legend>{name(id)}</legend>
            <output data-testid="visual-light-sum">
              {t('visual.lights.sum', {
                ...{ w: result.watts.toLocaleString('cs-CZ', { maximumFractionDigits: 1 }) },
                ...{ lm: num(result.flux), lx: num(result.avg), mm: LIGHT_PLANE_MM },
              })}
            </output>
            {result.limited.length > 0 && (
              <p role="status">{t('lux.limited', { count: result.limited.length })}</p>
            )}
            {result.assumed > 0 && (
              <p className="hint">{t('visual.lights.assumed', { count: result.assumed })}</p>
            )}
            {keys.map(([key, l], i) => {
              const members = scene.lights.filter((x) => lightKey(scene, x) === key);
              const label =
                l.d.label || (members.length > 1 ? t('visual.lights.group') : `${i + 1}.`);
              const { warmK, coolK } = lightColor(l);
              const level = sim.levels[key] ?? 100;
              const [w = 100, c = 100] = sim.mix[key] ?? [];
              const warmth = w + c ? c / (w + c) : 0.5;
              return (
                <div key={key} className="visual-light">
                  <label>
                    {label} · {level} %
                    <input
                      type="range"
                      {...{ min: 0, max: 100, step: 5, value: level, disabled: byKnx }}
                      aria-label={t('visual.lights.level', { name: label })}
                      onChange={(e) =>
                        sim.set({ levels: { ...sim.levels, [key]: Number(e.target.value) } })
                      }
                    />
                  </label>
                  {l.cct && (
                    <label>
                      {t('visual.lights.cct', { warm: num(warmK), cool: num(coolK) })}
                      <input
                        type="range"
                        {...{ min: 0, max: 1, step: 0.05, value: warmth, disabled: byKnx }}
                        aria-label={t('visual.lights.white', { name: label })}
                        onChange={(e) => {
                          const s = Number(e.target.value);
                          const k = 1 / (1 / warmK + s * (1 / coolK - 1 / warmK));
                          sim.set({
                            mix: { ...sim.mix, [key]: mixForKelvin(k, warmK, coolK) },
                          });
                        }}
                      />
                    </label>
                  )}
                </div>
              );
            })}
            <button
              data-testid="visual-light-detail"
              onClick={() =>
                useNavStore.getState().setLighting({
                  ...{ kind: 'lighting', floorId: p.rooms[id]!.floorId },
                  ...{ roomId: id, deviceId: null },
                })
              }
            >
              {t('visual.lights.detail')}
            </button>
          </fieldset>
        );
      })}
      <small>{t('visual.lights.note')}</small>
    </details>
  );
}
