import { WIFI_BAND_NAMES, type WifiBand } from '@ed/catalog';
import type { Id, WallType } from '@ed/core';
import {
  RADIO_MATERIAL_NAMES,
  type RadioMaterial,
  WIFI_DEFAULTS,
  type WifiOptions,
  wifiCoverage,
} from '@ed/lowvoltage';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { deviceCaption } from '../proposalText';
import { useProjectStore } from '../store';
import { useCircuitLabels } from './circuit-labels';
import { NumberField, OptionalNumberField, SelectField } from './fields';

/** Kroky pod a nad mezí po 5 dB, od slabého po silný signál. */
const COLORS = ['#7a1f2b', '#c8553d', '#f0a35e', '#d9e08a', '#7fc97f', '#2c9f6b'];
const colorOf = (dbm: number, limit: number) =>
  COLORS[Math.max(0, Math.min(COLORS.length - 1, Math.floor((dbm - limit) / 5) + 3))]!;

/** Odhad pokrytí Wi-Fi podlaží. Předpoklady se mění jen v zobrazení, projekt zůstává stejný. */
export function WifiCoverage() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const current = useProjectStore((s) => s.floorId);
  const { byCode } = useCatalog();
  const labels = useCircuitLabels();
  const [chosen, setFloor] = useState<Id | null>(null);
  const [open, setOpen] = useState(false);
  const [o, setOptions] = useState<WifiOptions>(WIFI_DEFAULTS);
  const change = (x: Partial<WifiOptions>) => setOptions({ ...o, ...x });
  const wanted = chosen ?? current;
  const floorId = wanted && p.floors[wanted] ? wanted : p.floorOrder[0];
  const c = useMemo(
    () =>
      open && floorId ? wifiCoverage(p, floorId, (code) => byCode.get(code) ?? null, o) : null,
    [open, p, floorId, byCode, o],
  );
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !c) return;
    const { cols, rows, values } = c.grid;
    ctx.clearRect(0, 0, cols, rows);
    values.forEach((v, i) => {
      if (v === null) return;
      ctx.fillStyle = colorOf(v, c.limitDbm);
      ctx.fillRect(i % cols, Math.floor(i / cols), 1, 1);
    });
  }, [c]);
  const hasAp = Object.values(p.devices).some(
    (d) => byCode.get(d.catalogCode)?.category === 'wifiAp',
  );
  if (!hasAp) return <p className="hint">{t('network.noWifi')}</p>;

  const material = (
    label: string,
    value: RadioMaterial,
    testId: string,
    onChange: (m: RadioMaterial) => void,
  ) => (
    <SelectField
      label={label}
      value={value}
      testId={testId}
      options={RADIO_MATERIAL_NAMES.map((m) => [m, t(`wifi.material.${m}`)])}
      onChange={(v) => onChange(v as RadioMaterial)}
    />
  );
  const roomName = (id: Id) =>
    [p.rooms[id]?.number, p.rooms[id]?.name].filter(Boolean).join(' ') || t('wifi.unnamed');
  const caption = (id: Id) => deviceCaption(p, id, byCode, labels);
  const g = c?.grid;
  const dbm = (n: number) => n.toLocaleString('cs-CZ') + ' dBm';

  return (
    <section className="knx-line" data-testid="wifi">
      <h3>{t('wifi.title')}</h3>
      <p className="hint">{t('wifi.hint')}</p>
      <button data-testid="wifi-open" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t(open ? 'wifi.close' : 'wifi.open')}
      </button>
      {c && g && (
        <>
          <div className="knx-line-fields">
            <SelectField
              label={t('wifi.floor')}
              value={floorId!}
              options={p.floorOrder.map((id) => [id, p.floors[id]!.name])}
              onChange={(v) => setFloor(v as Id)}
            />
            <SelectField
              label={t('wifi.band')}
              value={o.band}
              testId="wifi-band"
              options={WIFI_BAND_NAMES.map((b) => [b, b.replace('.', ',') + ' GHz'])}
              onChange={(v) => change({ band: v as WifiBand })}
            />
            <NumberField
              label={t('wifi.limit')}
              value={o.limitDbm}
              onCommit={(limitDbm) => change({ limitDbm })}
            />
            <OptionalNumberField
              label={t('wifi.fallback')}
              value={o.fallbackEirpDbm}
              testId="wifi-fallback"
              onCommit={(fallbackEirpDbm) => change({ fallbackEirpDbm })}
            />
          </div>
          <details>
            <summary>{t('wifi.assumptions')}</summary>
            <p className="hint">{t('wifi.assumptionsHint')}</p>
            <div className="knx-line-fields">
              {(Object.keys(o.walls) as WallType[]).map((type) => (
                <div key={type}>
                  {material(
                    t(`wallType.${type}`),
                    o.walls[type].material,
                    `wifi-wall-${type}`,
                    (m) =>
                      change({ walls: { ...o.walls, [type]: { ...o.walls[type], material: m } } }),
                  )}
                </div>
              ))}
              {material(t('wifi.slab'), o.slab, 'wifi-slab', (slab) => change({ slab }))}
              {material(t('wifi.door'), o.door.material, 'wifi-door', (m) =>
                change({ door: { ...o.door, material: m } }),
              )}
            </div>
          </details>
          {c.slabMissing && <p className="warn">{t('wifi.slabMissing')}</p>}
          {c.aps
            .filter((a) => a.state !== 'ok')
            .map((a) => (
              <p key={a.deviceId} className="warn" data-testid="wifi-ap-issue">
                {caption(a.deviceId)}: {t(`wifi.state.${a.state}`)}
              </p>
            ))}
          {g.cols > 0 && (
            <div
              data-testid="wifi-map"
              style={{ position: 'relative', maxWidth: 640, aspectRatio: `${g.cols} / ${g.rows}` }}
            >
              <canvas
                ref={canvas}
                width={g.cols}
                height={g.rows}
                style={{ width: '100%', height: '100%', imageRendering: 'pixelated' }}
              />
              <svg
                role="img"
                aria-label={t('wifi.title')}
                viewBox={`${g.x} ${g.y} ${g.cols * g.step} ${g.rows * g.step}`}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
              >
                {c.rooms.map((r) => (
                  <polygon
                    key={r.roomId}
                    points={r.polygon.map((q) => `${q.x},${q.y}`).join(' ')}
                    fill="none"
                    stroke="#101828"
                    strokeWidth={g.step / 4}
                  />
                ))}
                {c.aps.map(
                  (a) =>
                    a.local && (
                      <circle
                        key={a.deviceId}
                        cx={a.local.x}
                        cy={a.local.y}
                        r={g.step * 0.8}
                        fill="#fff"
                        stroke="#101828"
                        strokeWidth={g.step / 4}
                      >
                        <title>{caption(a.deviceId)}</title>
                      </circle>
                    ),
                )}
              </svg>
            </div>
          )}
          <p className="meta">
            {COLORS.map((color, i) => (
              <span key={color} style={{ marginRight: 12, whiteSpace: 'nowrap' }}>
                <span
                  style={{
                    display: 'inline-block',
                    width: 12,
                    height: 12,
                    marginRight: 4,
                    background: color,
                  }}
                />
                {i ? `≥ ${c.limitDbm + (i - 3) * 5}` : `< ${c.limitDbm - 10}`} dBm
              </span>
            ))}
          </p>
          {c.rooms.length === 0 ? (
            <p className="hint">{t('wifi.noRooms')}</p>
          ) : (
            <div className="table-scroll">
              <table className="knx-ga">
                <thead>
                  <tr>
                    <th>{t('wifi.room')}</th>
                    <th>{t('wifi.covered')}</th>
                    <th>{t('wifi.weakest')}</th>
                    <th>{t('wifi.mainAp')}</th>
                  </tr>
                </thead>
                <tbody>
                  {c.rooms.map((r) => (
                    <tr key={r.roomId} data-testid="wifi-room">
                      <td>{roomName(r.roomId)}</td>
                      <td className={r.coveredPct === 100 ? '' : 'warn'}>
                        {r.coveredPct === null ? '—' : r.coveredPct + ' %'}
                      </td>
                      <td>{r.weakestDbm === null ? '—' : dbm(r.weakestDbm)}</td>
                      <td>{r.mainApId ? caption(r.mainApId) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
