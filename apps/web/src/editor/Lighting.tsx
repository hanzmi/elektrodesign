import { StripForm } from './StripForm';
import { StripSwap } from './StripSwap';
import { stripSettings } from '../stripTypes';
import { saveCatalogItems } from '@ed/geometry';
import {
  roomFinder,
  connectDevice,
  ledChannelCount,
  planStripLinks,
  projectPrice,
  GLAZED_KINDS,
  lightGaps,
} from '@ed/electrical';
import { type Id, type Device } from '@ed/core';
import {
  roomLighting,
  lightingResult,
  groupMix,
  roomReflections,
  roomDaylight,
  lightQuality,
} from '../roomLighting';
import { LightCurvePanel, RoomLightPanel } from './LightModelPanel';
import { LightScenes } from './LightScenes';
import {
  type Vec2,
  resolveFloorRooms,
  roomOpenings,
  pointInPolygon,
  dirOf,
  lightWall,
  snapLightEnd,
  lerp,
  segmentIntersection,
  moveDevice,
  removeDevice,
  placeDevice,
  updateDevice,
  distance,
} from '@ed/geometry';
import { useState, useRef, useMemo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ids, useProjectStore } from '../store';
import { useCatalog } from '../catalog';
import { NumberField } from './fields';
import { visible } from '@ed/electrical';
import './lighting.css';

const fmt = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 1 });
const palette = ['#142344', '#285a95', '#139bad', '#60c597', '#e7df75', '#ffac4e', '#ffebda'];
const scale = [0, 50, 100, 200, 300, 500, 750];
function color(lx: number) {
  const i = scale.findIndex((n) => n > lx);
  if (i < 1) return palette.at(-1)!;
  const t = (lx - scale[i - 1]!) / (scale[i]! - scale[i - 1]!);
  const channel = (k: number, j: number) => parseInt(palette[k]!.slice(j, j + 2), 16);
  return (
    'rgb(' +
    [1, 3, 5].map((j) => Math.round(channel(i - 1, j) * (1 - t) + channel(i, j) * t)).join(',') +
    ')'
  );
}
const roomOrder = new Intl.Collator('cs', { numeric: true, sensitivity: 'accent' });
export function Rooms({ floor, close }: { floor: Id; close: () => void }) {
  const { project: p, selection } = useProjectStore();
  const rooms = useMemo(
    () =>
      resolveFloorRooms(p, floor)
        .rooms.filter((r) => r.polygon?.length)
        .map((r, i) => {
          const { name, number } = p.rooms[r.id]!;
          return { ...r, displayName: name.trim() || 'Místnost ' + (i + 1), number };
        })
        .sort(
          (a, b) =>
            roomOrder.compare(a.displayName, b.displayName) ||
            roomOrder.compare(a.number, b.number),
        ),
    [p, floor],
  );
  const [id, set] = useState<Id | null>(() => {
    if (!selection) return null;
    if (selection.kind === 'room') return selection.id;
    if (selection.kind === 'device' || selection.kind === 'cable')
      return roomFinder(p)(selection.id);
    if (selection.kind === 'assembly') {
      const find = roomFinder(p);
      for (const member of p.assemblies[selection.id]?.members ?? []) {
        const roomId = find(member);
        if (roomId) return roomId;
      }
    }
    return null;
  });
  const room = rooms.find((r) => r.id === id) ?? rooms[0];
  return (
    <>
      <header>
        <strong>Model osvětlení</strong>
        {room && (
          <select aria-label="Místnost" value={room.id} onChange={(e) => set(e.target.value as Id)}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.number} {r.displayName} · {fmt(r.areaM2 ?? 0)} m²
              </option>
            ))}
          </select>
        )}
        <button onClick={close}>Zavřít</button>
      </header>
      {room?.polygon ? (
        <Scene key={room.id} id={room.id} poly={room.polygon} />
      ) : (
        <p>Na tomto podlaží nejdřív vytvoř místnost v půdorysu.</p>
      )}
    </>
  );
}
function Scene({ id, poly }: { id: Id; poly: Vec2[] }) {
  const { t } = useTranslation();
  const { project: p, batch, dispatch, undo, canUndo } = useProjectStore();
  const room = p.rooms[id]!;
  const floorId = room.floorId;
  const { byCode } = useCatalog();
  const [plane, setPlane] = useState(Math.min(800, room.clearHeightMm - 1));
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [mix, setMix] = useState<Record<string, number[]>>({});
  const [adding, setAdding] = useState(false);
  const [code, pick] = useState('');
  const [swapTo, setSwapTo] = useState('');
  const types = [...byCode.values()].filter((i) => i.stripProfile && i.led?.role === 'strip');
  const chosen = types.find((i) => i.code === code);
  function choose(value: string) {
    pick(value);
    setAdding(false);
    mode(value ? 'strip' : null);
  }
  const [cctTool, setCctTool] = useState(false);
  const [selected, select] = useState<Id | null>(null);
  const drag = useRef<{ id: Id; x: number; y: number } | null>(null);
  const [delta, shift] = useState<Vec2 | null>(null);
  const [tool, setTool] = useState<'lamp' | 'strip' | 'move' | 'end' | null>(null);
  const [start, setStart] = useState<Vec2 | null>(null);
  const [cursor, hover] = useState<Vec2 | null>(null);
  const [error, warn] = useState('');
  const sidebar = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [magnet, setMagnet] = useState(true);
  const [side, setSide] = useState<number | null>(null);
  const walls = useMemo(() => poly.map((_, i) => lightWall(poly, i)), [poly]);
  const openings = useMemo(
    () =>
      roomOpenings(p, floorId, poly).map((o) => ({ ...o, glazed: GLAZED_KINDS.includes(o.kind) })),
    [p, floorId, poly],
  );
  const wall = side === null ? undefined : walls[side];
  function snapped(pt: Vec2) {
    if (!magnet || !start || !(tool === 'strip' || tool === 'end')) return pt;
    const end = snapLightEnd(start, pt, wall ? [wall] : walls);
    return pointInPolygon(end, poly) && visible(start, end, poly) ? end : pt;
  }
  const preview = cursor && snapped(cursor);
  const scene = useMemo(
    () => roomLighting(p, id, poly, plane, (code) => byCode.get(code) ?? null),
    [p, id, poly, plane, byCode],
  );
  const { g, lights, groups, outputs } = scene;
  const current = lights.find((l) => l.d.id === selected) ?? lights[0];
  const key = (d: Device) => groups.get(d.id) ?? d.id;
  const outputKey = current && outputs.get(current.d.id);
  const automatic =
    outputKey && lights.some((l) => l !== current && outputs.get(l.d.id) === outputKey);
  const level = (d: Device) => levels[key(d)] ?? 100;
  const channels = (d: Device) => mix[key(d)] ?? [100, 100];
  function mixChannel(d: Device, i: number, v: number) {
    setMix({ ...mix, [key(d)]: channels(d).map((old, j) => (j === i ? v : old)) });
  }
  const members = (d: Device) => lights.filter((l) => key(l.d) === key(d));
  const parts = current ? members(current.d) : [];
  const peers = lights.filter(
    (l) =>
      l.strip &&
      !l.d.locked &&
      current &&
      key(l.d) !== key(current.d) &&
      !members(l.d).some((m) => m.d.locked),
  );
  const [wire, setWire] = useState(true);
  const wiringFor = (list: typeof parts) =>
    planStripLinks(
      p,
      (code) => byCode.get(code) ?? null,
      list.map((l) => l.d.id),
    );
  const wiring = parts.length > 1 ? wiringFor(parts) : null;
  function join(other: Id | null) {
    if (!current?.strip || parts.some((l) => l.d.locked)) return;
    const target = peers.find((l) => l.d.id === other);
    if (other && !target) return;
    const group = target ? ids.next() : null;
    const affected = target ? [...parts, ...members(target.d)] : parts;
    const plan = target && wire ? wiringFor([...members(target.d), ...parts]) : null;
    if (plan?.error) return warn(plan.error);
    batch(
      [
        ...affected.map((l) => updateDevice({ id: l.d.id, lightGroupId: group })),
        ...(plan?.links ?? []).map((link) => connectDevice(link)),
      ],
      'Seskupení LED pásků',
    );
    const n = level(current.d);
    const white = channels((parts.find((l) => l.cct) ?? affected.find((l) => l.cct) ?? current).d);
    const keys = affected.map((l) => group ?? outputs.get(l.d.id) ?? l.d.id);
    setLevels({ ...levels, ...Object.fromEntries(keys.map((k) => [k, n])) });
    setMix({ ...mix, ...Object.fromEntries(keys.map((k) => [k, white])) });
    mode(null);
  }
  function erase() {
    if (!current || current.d.locked) return;
    dispatch(removeDevice({ id: current.d.id }));
    select(null);
    mode(null);
  }
  function position(x: number, y: number, rotationDeg: number) {
    if (!current || current.d.locked || current.d.placement.kind !== 'free') return;
    const a = { x, y },
      dir = dirOf(rotationDeg),
      len = current.strip ? current.length * 1000 : 0;
    if (!fits(a, { x: x + dir.x * len, y: y + dir.y * len }))
      return warn('Celý zdroj se musí vejít do místnosti.');
    dispatch(moveDevice({ id: current.d.id, placement: { kind: 'free', x, y, rotationDeg } }));
    mode(null);
  }
  const dims = wall && current ? wall.measure(current.a) : null;
  const foot = wall && dims ? wall.locate(dims.along, 0) : null;
  function setDimension(along: number, offset: number) {
    if (!wall || !current) return;
    const pt = wall.locate(along, offset);
    position(pt.x, pt.y, current.a.rotationDeg);
  }
  function align(normal: boolean) {
    if (!current || !wall) return;
    const axis = normal ? wall.n : wall.u;
    const angle = (Math.atan2(axis.y, axis.x) * 180) / Math.PI;
    const sign = Math.cos(((current.a.rotationDeg - angle) * Math.PI) / 180) < 0 ? 180 : 0;
    const candidates = [angle + sign, angle + 180 - sign];
    const v = candidates.find((deg) => {
      const dir = dirOf(deg);
      return fits(current.a, {
        x: current.a.x + dir.x * current.length * 1000,
        y: current.a.y + dir.y * current.length * 1000,
      });
    });
    if (v === undefined)
      return warn('Pásek se v tomto směru nevejde. Posuň vývod nebo zkrať pásek.');
    position(current.a.x, current.a.y, (v + 360) % 360);
  }
  function power(watts: number) {
    if (!current) return;
    update({
      watts,
      lumens: Math.round(((current.light.lumens * watts) / current.light.watts) * 100) / 100,
    });
  }

  function setChannel(i: number, field: 'power' | 'flux', v: number) {
    if (!current?.cct || current.d.locked) return;
    if (v <= 0) return warn('Zadej kladný příkon nebo tok kanálu.');
    const { d, light } = current;
    const w = [...current.channelW],
      lm = [...current.channelLm];
    if (field === 'power') {
      lm[i] = (lm[i]! * v) / w[i]!;
      w[i] = v;
    } else lm[i] = v;
    const lumens = lm[0]! + lm[1]!,
      watts = w[0]! + w[1]!;
    warn('');
    dispatch(
      updateDevice({
        id: d.id,
        light: { ...light, watts, lumens, warmShare: lm[0]! / lumens },
        ...(field === 'power'
          ? {
              led: {
                ...d.led,
                lengthM: d.led?.lengthM ?? null,
                wattsPerM: watts,
                colorWattsPerM: w,
              },
            }
          : {}),
      }),
    );
  }
  const [reflections, setReflections] = useState(room.lighting !== undefined);
  const [daylight, setDaylight] = useState(false);
  const reflected = useMemo(
    () => (reflections ? roomReflections(scene, poly) : undefined),
    [reflections, scene, poly],
  );
  const result = useMemo(
    () => lightingResult(scene, levels, groupMix(scene, mix), reflected),
    [scene, levels, mix, reflected],
  );
  const { output, watts } = result;
  const day = useMemo(
    () => (daylight ? roomDaylight(p, scene, id, poly) : null),
    [daylight, p, scene, id, poly],
  );
  const [border, setBorder] = useState(0);
  const [eye, setEye] = useState(1200);
  // UGR potřebuje odražené světlo, bez něj se nepočítá
  const quality = useMemo(
    () =>
      reflections && lights.length
        ? lightQuality(p, scene, poly, result, { borderMm: border, eyeMm: eye })
        : null,
    [reflections, lights.length, p, scene, poly, result, border, eye],
  );
  const values = day ?? result.values;
  const samples = values.filter((v): v is number => v !== null);
  const avg = samples.reduce((a, b) => a + b, 0) / (samples.length || 1);
  const unit = day ? ' %' : ' lx';
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, g.cols, g.rows);
    values.forEach((v, i) => {
      if (v !== null) {
        // mapa denního světla má stejnou stupnici, 1 % odpovídá 100
        ctx.fillStyle = color(day ? v * 100 : v);
        ctx.fillRect(i % g.cols, Math.floor(i / g.cols), 1, 1);
      }
    });
  }, [values, day, g]);
  function mode(next: typeof tool) {
    if (next) setAdding(false);
    setTool(next);
    setStart(null);
    warn('');
  }
  function fits(a: Vec2, b: Vec2) {
    return pointInPolygon(a, poly) && pointInPolygon(b, poly) && visible(a, b, poly);
  }
  function click(pt: Vec2) {
    if (!tool || !pointInPolygon(pt, poly)) return;
    if (tool === 'strip' && !start) {
      setStart(pt);
      return;
    }
    const a = start ?? pt;
    if (tool === 'end' || tool === 'move') {
      if (!current) return;
      const { d, a: origin } = current;
      if (d.locked || d.placement.kind !== 'free') return;
      if (tool === 'end') {
        if (!current.strip || !fits(origin, pt) || distance(origin, pt) < 50)
          return warn('Zvol konec uvnitř místnosti, nejméně 5 cm od vývodu.');
        batch(
          [
            moveDevice({
              id: d.id,
              placement: {
                ...d.placement,
                rotationDeg: (Math.atan2(pt.y - origin.y, pt.x - origin.x) * 180) / Math.PI,
              },
            }),
            updateDevice({
              id: d.id,
              led: { wattsPerM: null, ...d.led, lengthM: distance(origin, pt) / 1000 },
            }),
          ],
          'Změnit směr a délku LED pásku',
        );
        mode(null);
        return;
      }
      const { b, a: prev } = current;
      if (d.locked || d.placement.kind !== 'free') return;
      if (!fits(pt, { x: pt.x + b.x - prev.x, y: pt.y + b.y - prev.y }))
        return warn('Celý zdroj se musí vejít do místnosti.');
      dispatch(moveDevice({ id: d.id, placement: { ...d.placement, ...pt } }));
      mode(null);
      return;
    }
    const strip = tool === 'strip',
      length = distance(a, pt) / 1000;
    if (strip && (!fits(a, pt) || length < 0.05))
      return warn('Pásek musí být uvnitř místnosti a měřit alespoň 5 cm.');
    const deviceId = ids.next();
    const rotationDeg = strip ? (Math.atan2(pt.y - a.y, pt.x - a.x) * 180) / Math.PI : 0;
    batch(
      [
        placeDevice({
          id: deviceId,
          floorId,
          catalogCode: strip
            ? (chosen?.code ?? (cctTool ? 'GEN-LED24-CCT' : 'GEN-LED24-1'))
            : 'GEN-SV-STROP',
          placement: { kind: 'free', ...a, rotationDeg },
          heightMm: null,
          mounting: 'ceiling',
        }),
        updateDevice({
          id: deviceId,
          ...(strip && chosen
            ? stripSettings(chosen, length)
            : {
                light: { watts: 10, lumens: 1000, beamDeg: 120 },
                ...(strip
                  ? {
                      led: {
                        lengthM: length,
                        wattsPerM: 10,
                        ...(cctTool ? { colorWattsPerM: [5, 5] } : {}),
                      },
                    }
                  : {}),
              }),
        }),
      ],
      'Vložit osvětlení',
    );
    sidebar.current?.scrollTo(0, 0);
    select(deviceId);
    mode(null);
  }
  // Nejbližší průsečík ve směru pásku. Zaokrouhlujeme dolů na celý mm uvnitř místnosti.
  const limit = useMemo(() => {
    if (!current?.strip) return null;
    const { a } = current,
      dir = dirOf(a.rotationDeg),
      span = Math.hypot(g.w, g.h) + 1;
    const end = { x: a.x + span * dir.x, y: a.y + span * dir.y };
    let mm = span;
    poly.forEach((v, i) => {
      const hit = segmentIntersection(a, end, v, poly[(i + 1) % poly.length]!);
      if (hit && hit.t > 1e-8) mm = Math.min(mm, hit.t * span);
    });
    return Math.max(0, Math.floor(mm - 1e-6) / 1000).toLocaleString('cs-CZ', {
      maximumFractionDigits: 3,
    });
  }, [current, g, poly]);
  function update(change: Partial<NonNullable<Device['light']>>, length?: number) {
    if (!current || current.d.locked) return;
    const { d, light, strip, a } = current;
    if (length !== undefined) {
      const dir = dirOf(a.rotationDeg);
      if (length <= 0) return warn('Délka musí být větší než nula.');
      if (!fits(a, { x: a.x + dir.x * length * 1000, y: a.y + dir.y * length * 1000 }))
        return warn(
          `Pásek by přesáhl hranici místnosti. V tomto směru se vejde ${limit} m. Posuň vývod nebo změň směr.`,
        );
    }
    const next = { ...light, ...change };
    if (next.watts <= 0 || next.lumens <= 0 || next.beamDeg < 5 || next.beamDeg > 180)
      return warn('Zadej kladný příkon a tok, úhel 5 až 180°.');
    warn('');
    dispatch(
      updateDevice({
        id: d.id,
        light: next,
        ...(strip && (length !== undefined || change.watts !== undefined)
          ? {
              led: {
                ...d.led,
                ...(current.colors && change.watts !== undefined
                  ? {
                      colorWattsPerM: d.led!.colorWattsPerM!.map((w) =>
                        w === null ? null : (w * next.watts) / light.watts,
                      ),
                    }
                  : {}),
                wattsPerM: change.watts ?? d.led?.wattsPerM ?? null,
                lengthM: length ?? d.led?.lengthM ?? null,
              },
            }
          : {}),
      }),
    );
  }
  const xy = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.round(g.x + ((e.clientX - r.left) * g.w) / r.width),
      y: Math.round(g.y + ((e.clientY - r.top) * g.h) / r.height),
    };
  };
  const size = Math.max(g.w, g.h) / 54;
  const pointLux =
    cursor && pointInPolygon(cursor, poly)
      ? reflections || day
        ? (values[
            Math.min(g.rows - 1, Math.floor(((cursor.y - g.y) / g.h) * g.rows)) * g.cols +
              Math.min(g.cols - 1, Math.floor(((cursor.x - g.x) / g.w) * g.cols))
          ] ?? null)
        : lights.reduce((s, l) => s + (l.valid ? l.lux(cursor) * output.get(l.d.id)!.ratio : 0), 0)
      : null;
  return (
    <div
      className="lux-body"
      onKeyDown={(e) => {
        if (
          e.key === 'Delete' &&
          !e.repeat &&
          !tool &&
          selected === current?.d.id &&
          !(e.target as HTMLElement).closest(
            'input:not([type=range]),select,textarea,[contenteditable=true]',
          )
        ) {
          e.preventDefault();
          erase();
        }
      }}
    >
      <section>
        <div className="lux-tools">
          <button
            aria-pressed={tool === 'lamp'}
            onClick={() => mode(tool === 'lamp' ? null : 'lamp')}
          >
            + Svítidlo
          </button>
          <button
            aria-pressed={tool === 'strip' && !chosen && !cctTool}
            onClick={() => {
              pick('');
              setCctTool(false);
              mode(tool === 'strip' && !chosen && !cctTool ? null : 'strip');
            }}
          >
            + LED pásek
          </button>
          {tool ? (
            <button onClick={() => mode(null)}>Zrušit</button>
          ) : (
            <button disabled={!canUndo} onClick={() => undo()}>
              Zpět
            </button>
          )}
          <button
            aria-pressed={tool === 'strip' && !chosen && cctTool}
            onClick={() => {
              pick('');
              setCctTool(true);
              mode(tool === 'strip' && !chosen && cctTool ? null : 'strip');
            }}
          >
            + CCT 24 V
          </button>
          <button
            title="Přichytit směr pásku rovnoběžně nebo kolmo ke stěně"
            aria-pressed={magnet}
            onClick={() => setMagnet(!magnet)}
          >
            Magnet 90°
          </button>
          {types.length > 0 && (
            <select
              aria-label="Vlastní LED pásky"
              value={chosen?.code ?? ''}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Vlastní pásky…</option>
              {types.map((i) => (
                <option key={i.code} value={i.code}>
                  {t(`led.kind.${ledChannelCount(i)}`)} · {i.name} · {i.led?.voltageV} V{' '}
                  {i.priceCzk != null ? '· ' + fmt(i.priceCzk) + ' Kč/m' : ''}
                </option>
              ))}
            </select>
          )}
          {chosen && (
            <button
              aria-pressed={tool === 'strip'}
              onClick={() => mode(tool === 'strip' ? null : 'strip')}
            >
              Umístit pásek
            </button>
          )}
          <button
            onClick={() => {
              mode(null);
              setAdding(!adding);
              sidebar.current?.scrollTo(0, 0);
            }}
          >
            + Typ pásku
          </button>
        </div>
        <div className="lux-status">
          <p>
            {tool === 'end'
              ? 'Klikni na nový konec pásku. Vývod zůstane na místě.'
              : tool === 'strip'
                ? start
                  ? 'Klikni na konec pásku.'
                  : 'Klikni na začátek pásku ' + (chosen?.led?.voltageV ?? 24) + ' V.'
                : tool
                  ? 'Klikni na nové umístění v půdorysu.'
                  : 'Klikni na stěnu pro kóty vývodu. Tažením přesuň světlo. Delete smaže vybraný prvek.'}
          </p>
          <span>{pointLux === null ? '' : fmt(pointLux) + unit + ' v bodě'}</span>
        </div>
        <div className="lux-stats">
          {[
            ['Průměr', fmt(avg) + unit],
            ['Minimum', fmt(samples.length ? Math.min(...samples) : 0) + unit],
            ['Maximum', fmt(samples.length ? Math.max(...samples) : 0) + unit],
            ['Příkon ≈', fmt(watts) + ' W'],
          ].map(([label, v]) => (
            <div key={label}>
              {label}
              <b>{v}</b>
            </div>
          ))}
        </div>
        <div className="lux-stage">
          <div style={{ aspectRatio: g.w / g.h, width: 'min(100%, ' + (g.w / g.h) * 44 + 'vh)' }}>
            <canvas ref={canvas} width={g.cols} height={g.rows} />
            <svg
              data-testid="lux-map"
              tabIndex={0}
              onPointerMove={(e) => {
                if (!drag.current) return;
                const pt = xy(e);
                shift({ x: pt.x - drag.current.x, y: pt.y - drag.current.y });
              }}
              onPointerCancel={() => {
                drag.current = null;
                shift(null);
              }}
              onPointerUp={(e) => {
                const from = drag.current;
                drag.current = null;
                shift(null);
                if (!from || current?.d.id !== from.id) return;
                const pt = xy(e);
                if (distance(pt, from) > 2)
                  position(
                    current.a.x + pt.x - from.x,
                    current.a.y + pt.y - from.y,
                    current.a.rotationDeg,
                  );
              }}
              style={{ touchAction: 'none', cursor: tool ? 'crosshair' : 'default' }}
              viewBox={[g.x, g.y, g.w, g.h].join(' ')}
              preserveAspectRatio="none"
              onMouseMove={(e) => hover(xy(e))}
              onMouseLeave={() => hover(null)}
              onClick={(e) => click(snapped(xy(e)))}
            >
              <polygon
                points={poly.map((v) => v.x + ',' + v.y).join(' ')}
                fill="none"
                stroke="#607990"
                strokeWidth={size * 0.12}
              />
              {walls.map((w, i) => (
                <line
                  key={i}
                  data-testid="lux-wall"
                  x1={w.a.x}
                  y1={w.a.y}
                  x2={w.b.x}
                  y2={w.b.y}
                  className={'lux-wall' + (side === i ? ' active' : '')}
                  pointerEvents={tool ? 'none' : 'stroke'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSide(side === i ? null : i);
                    warn('');
                    sidebar.current?.scrollTo(0, 0);
                  }}
                />
              ))}
              <g pointerEvents="none">
                {openings.map((o) => (
                  <g
                    key={o.id}
                    data-testid="lux-opening"
                    className={'lux-opening' + (o.glazed ? ' glazed' : '')}
                  >
                    {o.leaves.map(({ hinge: h, open, closed }, i) => {
                      const r = distance(h, open);
                      const turn =
                        (open.x - h.x) * (closed.y - h.y) - (open.y - h.y) * (closed.x - h.x);
                      return (
                        <path
                          key={i}
                          d={`M${h.x} ${h.y}L${open.x} ${open.y}A${r} ${r} 0 0 ${turn > 0 ? 1 : 0} ${closed.x} ${closed.y}`}
                        />
                      );
                    })}
                    {['frame', 'gap', 'pane'].map((part) => (
                      <line
                        key={part}
                        className={part}
                        x1={o.a.x}
                        y1={o.a.y}
                        x2={o.b.x}
                        y2={o.b.y}
                      />
                    ))}
                  </g>
                ))}
              </g>
              {wall && foot && current && !tool && (
                <g pointerEvents="none">
                  <polyline
                    points={[wall.a, foot, current.a].map((v) => v.x + ',' + v.y).join(' ')}
                    stroke="white"
                    fill="none"
                    strokeWidth={size * 0.21}
                  />
                  <polyline
                    points={[wall.a, foot, current.a].map((v) => v.x + ',' + v.y).join(' ')}
                    stroke="#113358"
                    fill="none"
                    strokeWidth={size * 0.12}
                    strokeDasharray={size * 0.35}
                  />
                  <circle cx={wall.a.x} cy={wall.a.y} r={size * 0.65} fill="#fc9025" />
                  <circle cx={foot.x} cy={foot.y} r={size * 0.36} fill="white" />
                </g>
              )}
              {lights.map((l, i) => (
                <g
                  key={l.d.id}
                  data-testid="lux-source"
                  transform={
                    delta && drag.current?.id === l.d.id
                      ? 'translate(' + delta.x + ' ' + delta.y + ')'
                      : undefined
                  }
                  onPointerDown={(e) => {
                    if (tool || e.button !== 0) return;
                    const svg = e.currentTarget.ownerSVGElement!;
                    sidebar.current?.scrollTo(0, 0);
                    svg.focus({ preventScroll: true });
                    select(l.d.id);
                    warn('');
                    if (l.d.locked || l.d.placement.kind !== 'free') return;
                    svg.setPointerCapture(e.pointerId);
                    const rect = svg.getBoundingClientRect();
                    drag.current = {
                      id: l.d.id,
                      x: Math.round(g.x + ((e.clientX - rect.left) * g.w) / rect.width),
                      y: Math.round(g.y + ((e.clientY - rect.top) * g.h) / rect.height),
                    };
                  }}
                  style={{ cursor: tool ? 'crosshair' : 'grab' }}
                  onClick={(e) => {
                    if (!tool) {
                      e.stopPropagation();
                      select(l.d.id);
                      warn('');
                    }
                  }}
                >
                  {l.strip && (
                    <line
                      x1={l.a.x}
                      y1={l.a.y}
                      x2={l.b.x}
                      y2={l.b.y}
                      stroke={
                        output.get(l.d.id)!.ratio === 0
                          ? '#8798aa'
                          : current === l
                            ? '#abecff'
                            : '#fff'
                      }
                      strokeWidth={size * 0.58}
                      strokeLinecap="round"
                    />
                  )}
                  <circle
                    cx={l.a.x}
                    cy={l.a.y}
                    r={size}
                    fill={current === l ? '#0071ba' : parts.includes(l) ? '#087e7e' : '#153451'}
                    stroke="white"
                    strokeWidth={size * 0.19}
                  />
                  <text
                    x={l.a.x}
                    y={l.a.y}
                    dominantBaseline="central"
                    textAnchor="middle"
                    fill="white"
                    fontSize={size * 1.1}
                  >
                    {i + 1}
                  </text>
                </g>
              ))}
              {start && preview && (
                <line
                  x1={start.x}
                  y1={start.y}
                  x2={preview.x}
                  y2={preview.y}
                  stroke="white"
                  strokeWidth={size * 0.35}
                  strokeDasharray={preview === cursor ? size : 0}
                />
              )}
            </svg>
            {wall &&
              foot &&
              current &&
              dims &&
              !tool &&
              [
                {
                  id: 'along',
                  point: lerp(wall.a, foot, 0.5),
                  value: dims.along,
                  label: 'Od rohu',
                },
                {
                  id: 'offset',
                  point: lerp(foot, current.a, 0.5),
                  value: dims.offset,
                  label: 'Od stěny',
                },
              ].map(({ id, point, value, label }) => (
                <button
                  type="button"
                  className="lux-dim"
                  key={id}
                  title={label}
                  aria-label={'Upravit kótu ' + label}
                  disabled={current.d.locked || current.d.placement.kind !== 'free'}
                  style={{
                    left: 'clamp(39px,' + (100 * (point.x - g.x)) / g.w + '%,100% - 39px)',
                    top: 'clamp(14px,' + (100 * (point.y - g.y)) / g.h + '%,100% - 14px)',
                  }}
                  onClick={() =>
                    sidebar.current
                      ?.querySelector<HTMLInputElement>('[data-testid="lux-' + id + '"]')
                      ?.focus()
                  }
                >
                  {Math.round(value)} mm
                </button>
              ))}
          </div>
        </div>
        <div
          className="lux-scale"
          style={{ background: 'linear-gradient(90deg,' + palette.join(',') + ')' }}
        />
        <div className="lux-ticks">
          {scale.map((v) => (
            <span key={v}>
              {fmt(day ? v / 100 : v)}
              {v === 750 ? '+' + unit : ''}
            </span>
          ))}
        </div>
        {openings.length > 0 && (
          <div className="lux-legend">
            {[true, false]
              .filter((glazed) => openings.some((o) => o.glazed === glazed))
              .map((glazed) => (
                <span key={String(glazed)} className={glazed ? 'glazed' : ''}>
                  {t(glazed ? 'led.openings.glazed' : 'led.openings.solid')}
                </span>
              ))}
          </div>
        )}
        <p>{t(daylight ? 'lux.noteDaylight' : reflections ? 'lux.noteFull' : 'lux.noteDirect')}</p>
        {scene.stripCosts.length > 0 && (
          <details className="strip-costs">
            <summary>LED pásky v místnosti · délky a ceny</summary>
            {scene.stripCosts.map((row) => (
              <div key={row.code}>
                <span>{row.name}</span>
                <span>
                  {row.lengthM?.toLocaleString('cs-CZ')} m{' '}
                  {row.missingLength ? ' + neznámá délka' : ''}
                </span>
                <strong>
                  {row.totalCzk === null
                    ? 'Cena neúplná'
                    : row.totalCzk.toLocaleString('cs-CZ') + ' Kč'}
                </strong>
              </div>
            ))}
          </details>
        )}
      </section>
      {adding && (
        <aside>
          <StripForm
            close={() => setAdding(false)}
            canSwap={!!current?.strip && !current.d.locked}
            save={(item, swap) => {
              dispatch(saveCatalogItems({ items: [item] }));
              if (swap) {
                setAdding(false);
                setSwapTo(item.code);
              } else choose(item.code);
            }}
          />
        </aside>
      )}
      <aside hidden={adding} ref={sidebar}>
        <NumberField
          label="Výška měření nad podlahou (mm)"
          value={plane}
          onCommit={(n) => {
            if (n >= 0 && n < room.clearHeightMm) setPlane(n);
          }}
        />
        {current && (
          <div key={current.d.id}>
            <h3>
              {lights.indexOf(current) + 1}.{' '}
              {current.strip
                ? byCode.get(current.d.catalogCode)?.stripProfile
                  ? byCode.get(current.d.catalogCode)?.name
                  : 'Pásek od vývodu'
                : 'Svítidlo'}{' '}
              {current.d.locked ? '· zamčeno' : ''}
            </h3>
            {current.strip && <StripCost code={current.d.catalogCode} length={current.length} />}
            {current.strip && (
              <StripSwap
                key={swapTo}
                deviceId={current.d.id}
                initial={swapTo}
                onDone={() => setSwapTo('')}
              />
            )}
            {automatic && (
              <p>
                Automaticky spojeno podle kanálu · společné řízení jasu
                {current.cct ? ' i obou složek CCT' : ''}
              </p>
            )}
            {current.cct && (
              <div className="lux-cct">
                <strong>
                  CCT · {fmt(output.get(current.d.id)!.watts)} W ·{' '}
                  {fmt(output.get(current.d.id)!.flux)} lm
                </strong>
                {['Teplá bílá', 'Studená bílá'].map((name, i) => {
                  const values = channels(current.d);
                  return (
                    <div key={name}>
                      <label>
                        {name} · {values[i]} %
                        <input
                          type="range"
                          min={0}
                          max={100}
                          aria-label={name}
                          value={values[i]}
                          onChange={(e) => mixChannel(current.d, i, Number(e.target.value))}
                        />
                      </label>
                      {!current.d.locked && (
                        <div className="lux-fields">
                          <NumberField
                            label={name + ' (W/m)'}
                            value={Number(current.channelW[i]!.toFixed(3))}
                            onCommit={(n) => setChannel(i, 'power', n)}
                          />
                          <NumberField
                            label={name + ' (lm/m)'}
                            value={Number(current.channelLm[i]!.toFixed(3))}
                            onCommit={(n) => setChannel(i, 'flux', n)}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
                <small>
                  Společný jas {level(current.d)} % násobí oba kanály.{' '}
                  {current.estimated ? 'Příkon po kanálech není úplný, odhad 50/50. ' : ''}Mapa
                  zobrazuje luxy, barva značí intenzitu.
                </small>
              </div>
            )}
            {!current.d.locked && (
              <>
                {wall && dims && current.d.placement.kind === 'free' && (
                  <div className="lux-measures">
                    <strong>Kóty vývodu · stěna {(side ?? 0) + 1}</strong>
                    <div className="lux-fields">
                      <NumberField
                        testId="lux-offset"
                        label="Od stěny (mm)"
                        value={Math.round(dims.offset)}
                        onCommit={(n) => setDimension(dims.along, n)}
                      />
                      <NumberField
                        testId="lux-along"
                        label="Od rohu (mm)"
                        value={Math.round(dims.along)}
                        onCommit={(n) => setDimension(n, dims.offset)}
                      />
                    </div>
                    <p>Začátek stěny označuje oranžový bod.</p>
                    {current.strip && (
                      <>
                        <button onClick={() => align(true)}>Kolmo</button>
                        <button onClick={() => align(false)}>Rovnoběžně</button>
                      </>
                    )}
                    <button onClick={() => setSide(null)}>Skrýt kóty</button>
                  </div>
                )}
                {current.d.placement.kind === 'free' && (
                  <button onClick={() => mode('move')}>Přemístit v mapě</button>
                )}
                {current.strip && current.d.placement.kind === 'free' && (
                  <button
                    onClick={() => {
                      mode('end');
                      setStart(current.a);
                    }}
                  >
                    Změnit konec
                  </button>
                )}
                {current.strip && !current.d.led?.lengthM && (
                  <p>Bez zadané délky počítáme s 1 m.</p>
                )}
                <button className="lux-delete" onClick={erase}>
                  {parts.length > 1 ? 'Smazat úsek' : 'Smazat světlo'}
                </button>
                <div className="lux-fields">
                  <NumberField
                    label={current.strip ? 'Příkon (W/m)' : 'Příkon (W)'}
                    value={Number(current.light.watts.toFixed(3))}
                    onCommit={power}
                  />
                  {current.strip && (
                    <NumberField
                      label="Celkem (W)"
                      value={Number((current.length * current.light.watts).toFixed(2))}
                      onCommit={(w) => power(w / current.length)}
                    />
                  )}
                  {current.strip && (
                    <NumberField
                      label="Délka (m)"
                      value={Number(current.length.toFixed(3))}
                      onCommit={(n) => update({}, n)}
                    />
                  )}
                  {current.strip && current.d.placement.kind === 'free' && (
                    <NumberField
                      label="Směr (°)"
                      value={Number(current.a.rotationDeg.toFixed(2))}
                      onCommit={(v) => position(current.a.x, current.a.y, v)}
                    />
                  )}
                  {error ? (
                    <p role="alert" className="lux-hint">
                      {error}
                    </p>
                  ) : (
                    <p className="lux-hint">
                      {limit !== null ? 'Do stěny ' + limit + ' m. ' : ''}Potvrď Enterem nebo
                      kliknutím mimo pole.
                    </p>
                  )}
                  <NumberField
                    label={current.strip ? 'Tok (lm/m)' : 'Tok (lm)'}
                    value={Number(current.light.lumens.toFixed(3))}
                    onCommit={(lumens) => update({ lumens })}
                  />
                  {current.strip && (
                    <NumberField
                      label="Celkový tok (lm)"
                      value={Number((current.length * current.light.lumens).toFixed(2))}
                      onCommit={(n) => update({ lumens: n / current.length })}
                    />
                  )}
                  <NumberField
                    label="Úhel svícení (°)"
                    value={current.light.beamDeg}
                    onCommit={(beamDeg) => update({ beamDeg })}
                  />
                  {current.d.placement.kind !== 'assembly' && (
                    <NumberField
                      label="Výška (mm)"
                      value={current.z}
                      onCommit={(heightMm) => {
                        if (heightMm > 0 && heightMm <= room.clearHeightMm)
                          dispatch(updateDevice({ id: current.d.id, heightMm }));
                      }}
                    />
                  )}
                  {current.d.placement.kind === 'free' && (
                    <>
                      <NumberField
                        label="X zleva (mm)"
                        value={Math.round(current.a.x - g.x)}
                        onCommit={(n) => position(g.x + n, current.a.y, current.a.rotationDeg)}
                      />
                      <NumberField
                        label="Y shora (mm)"
                        value={Math.round(current.a.y - g.y)}
                        onCommit={(n) => position(current.a.x, g.y + n, current.a.rotationDeg)}
                      />
                    </>
                  )}
                </div>
                {current.strip && (
                  <>
                    {parts.length > 1 && (
                      <p>
                        Společné světlo · počet úseků {parts.length} ·{' '}
                        {fmt(parts.reduce((v, l) => v + l.length * l.light.watts, 0))} W při 100 %
                      </p>
                    )}
                    {parts.every((l) => !l.d.locked) && (
                      <>
                        {peers.length > 0 && (
                          <>
                            <label>
                              <input
                                type="checkbox"
                                checked={wire}
                                onChange={(e) => setWire(e.target.checked)}
                              />{' '}
                              Propojit i kabeláží
                            </label>
                            <select
                              aria-label="Spojit pásky"
                              value=""
                              onChange={(e) => join(e.target.value as Id)}
                            >
                              <option disabled value="">
                                Spojit do jednoho světla…
                              </option>
                              {peers.map((l) => (
                                <option key={l.d.id} value={l.d.id}>
                                  {lights.indexOf(l) + 1}. {l.d.label || 'LED pásek'} ·{' '}
                                  {fmt(l.length)} m
                                </option>
                              ))}
                            </select>
                          </>
                        )}
                        {wiring && wiring.links.length > 0 && (
                          <button
                            onClick={() => {
                              mode(null);
                              batch(
                                wiring.links.map((link) => connectDevice(link)),
                                'Propojení LED pásků',
                              );
                            }}
                          >
                            Propojit kabeláží
                          </button>
                        )}
                        {parts.length > 1 && parts.some((l) => l.d.lightGroupId) && (
                          <button onClick={() => join(null)}>Rozdělit světlo</button>
                        )}
                      </>
                    )}
                    <p>
                      {wiring &&
                        (wiring.error ||
                          (wiring.links.length
                            ? 'Chybí propojení pásků. '
                            : wiring.powered
                              ? 'Pásky mají společný přívod. '
                              : 'Pásky jsou propojené. Chybí přívod ke zdroji. '))}
                      Rozdělení světla ponechá kabeláž. Pásky na stejném výstupu mají společný jas.
                    </p>
                  </>
                )}
                <LightCurvePanel light={current} members={parts} />
                <p>Změna příkonu úměrně změní tok. Jas se po zavření náhledu vrátí na 100 %.</p>
              </>
            )}
          </div>
        )}
        {error && (!current || current.d.locked) && <p role="alert">{error}</p>}
        <RoomLightPanel
          roomId={id}
          model={scene.room3d}
          gaps={lightGaps(
            p,
            id,
            poly,
            lights.map((l) => l.d),
            scene.room3d,
          )}
          reflections={reflections}
          daylight={daylight}
          onReflections={setReflections}
          onDaylight={setDaylight}
        />
        {quality && (
          <div data-testid="lux-quality">
            <div className="lux-fields">
              <NumberField
                label={t('lux.border')}
                value={border}
                onCommit={(v) => setBorder(Math.max(0, v))}
              />
              <NumberField
                label={t('lux.eye')}
                value={eye}
                onCommit={(v) => v > 0 && v < room.clearHeightMm && setEye(v)}
              />
            </div>
            <p>
              {t('lux.u0')}:{' '}
              <b>{quality.u0 === null ? '–' : quality.u0.toFixed(2).replace('.', ',')}</b>
              {' · '}
              {t('lux.ugr')}: <b>{quality.glare.max === null ? '–' : fmt(quality.glare.max)}</b>
            </p>
            {quality.glare.missing > 0 && (
              <p>{t('lux.ugrMissing', { count: quality.glare.missing })}</p>
            )}
          </div>
        )}
        <LightScenes
          roomId={id}
          scene={scene}
          levels={levels}
          mix={mix}
          reflected={reflected}
          onApply={(s) => {
            setLevels(s.levels);
            setMix(s.mix);
          }}
        />
        <h3>Jas v náhledu</h3>
        <div className="lux-tools">
          {[0, 25, 50, 75, 100].map((n) => (
            <button
              key={n}
              disabled={!lights.some((l) => l.strip)}
              onClick={() =>
                setLevels({
                  ...levels,
                  ...Object.fromEntries(lights.filter((l) => l.strip).map((l) => [key(l.d), n])),
                })
              }
            >
              {n}%
            </button>
          ))}
        </div>
        <small>Všechny LED pásky · beze změny dimenzování</small>
        {lights.length === 0 && <p>V místnosti ještě nejsou svítidla.</p>}
        {lights.map(
          (l, i) =>
            members(l.d)[0] === l && (
              <div key={l.d.id} className={'lux-row ' + (parts.includes(l) ? 'chosen' : '')}>
                <button
                  onClick={() => {
                    select(l.d.id);
                    mode(null);
                  }}
                >
                  {members(l.d)
                    .map((m) => lights.indexOf(m) + 1)
                    .join(' + ')}
                  .{' '}
                  {members(l.d).length > 1
                    ? 'LED skupina'
                    : l.d.label || (l.cct ? 'CCT' : l.strip ? 'LED pásek' : 'Svítidlo')}{' '}
                  · {fmt(members(l.d).reduce((sum, m) => sum + output.get(m.d.id)!.watts, 0))} W
                </button>
                <label>
                  {members(l.d).some((m) => m.cct) && <span>{t('led.mix.master')}</span>}
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={level(l.d)}
                    aria-label={'Jas ' + (i + 1)}
                    onChange={(e) => {
                      select(l.d.id);
                      mode(null);
                      setLevels({ ...levels, [key(l.d)]: Number(e.target.value) });
                    }}
                  />
                  {level(l.d)} %
                </label>
                {members(l.d).some((m) => m.cct) &&
                  (['warm', 'cool'] as const).map((name, c) => (
                    <label key={name} className={name}>
                      <span>{t('led.mix.' + name)}</span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={channels(l.d)[c]}
                        aria-label={t('led.mix.' + name) + ' ' + (i + 1)}
                        onChange={(e) => {
                          select(l.d.id);
                          mode(null);
                          mixChannel(l.d, c, Number(e.target.value));
                        }}
                      />
                      {channels(l.d)[c]} %
                    </label>
                  ))}
                {members(l.d).some((m) => m.cct) && members(l.d).some((m) => !m.cct) && (
                  <small>{t('led.mix.onlyCct')}</small>
                )}
                {members(l.d).some((m) => !m.valid) && (
                  <small role="alert">
                    {members(l.d).some((m) => m.outside)
                      ? 'Pásek přesahuje místnost.'
                      : 'Zdroj mimo výšku výpočtu.'}{' '}
                    Nezahrnuto do luxů.
                  </small>
                )}
              </div>
            ),
        )}
      </aside>
    </div>
  );
}

function StripCost({ code, length }: { code: string; length: number }) {
  const { byCode } = useCatalog();
  const item = byCode.get(code);
  const price = useProjectStore((s) => projectPrice(s.project, 'device:' + code)) ?? item?.priceCzk;
  if (!item?.stripProfile) return null;
  return (
    <p>
      {price == null
        ? 'Cena není zadaná'
        : price.toLocaleString('cs-CZ') +
          ' Kč/m · tento úsek ' +
          (Math.round(length * Math.round(price * 100)) / 100).toLocaleString('cs-CZ') +
          ' Kč'}{' '}
    </p>
  );
}
