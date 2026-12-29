import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import type { Masonry, Wall } from '@ed/core';
import {
  masonryView,
  openingWallSpan,
  wallElevation,
  elevationMove,
  resolveDevice,
  elevationWiring,
  masonryCorners,
  masonryPlan,
  akuProfile,
  updateWall,
  segmentMasonry,
  type BlockPiece,
} from '@ed/geometry';
import { useProjectStore } from '../store';
import { MasonryOrder } from './MasonryOrder';
import './masonry.css';

import { routeAll } from '@ed/electrical';
import { useRoutingOptions } from './routing';
import { ZoomBox } from './ZoomBox';
import type { useFullView } from './useFullView';
import { FullScreenMaximizeRegular, FullScreenMinimizeRegular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { extraProducts } from '@ed/catalog';
import { blockCode } from '../productRows';
import { products as builtin } from './masonryProducts';
import { ProductChange } from './ProductChange';
import { ProductPickerButton } from './ProductPickerButton';
import { NumberInput } from '../ui/number-field';
import { Action } from '../ui/controls';
import { WindowHead } from '../ui/window';
const mm = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });
const size = (p: { w: number; h: number }) => mm(p.w) + ' × ' + mm(p.h);
const fields = {
  lintelHeight: 'Výška překladu',
  bearing: 'Uložení na straně',
  length: 'Délka',
  height: 'Výška',
  depth: 'Tloušťka',
  bed: 'Ložná spára',
  baseJoint: 'Zakládací spára (mm)',
  joint: 'Svislá spára',
  shift: 'Zkrácení v sudé řadě',
  left: 'Začátek ±',
  right: 'Konec ±',
  base: 'Vynechat dole',
  top: 'Vynechat nahoře',
};
type Field = keyof typeof fields;
/** Měřítko kladečského plánu při 100 % (tvárnice 500 mm = 105 px). */
const PX_PER_MM = 0.21;
function description(p: BlockPiece) {
  return (
    size(p) +
    p.notches
      .map(
        (n) =>
          ' · výřez ' +
          size(n) +
          ' od levého dolního rohu dílu (x ' +
          mm(n.x - p.x) +
          ', y ' +
          mm(n.y - p.y) +
          ')',
      )
      .join('')
  );
}
/** Skupina nastavení. Sbalená ukáže hodnoty v záhlaví a zůstává v DOM. */
function Group({ id, info, children }: { id: string; info: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <details open className="brick-group" data-testid={`masonry-group-${id}`}>
      <summary>
        <strong>{t(`masonry.group.${id}`)}</strong> <span>{info}</span>
      </summary>
      {children}
    </details>
  );
}

export function Layout({
  stage,
  fullView: { full, enterFull, leaveFull },
  wall,
  shown,
  markDirty,
  saver,
  onReason,
}: {
  stage: RefObject<HTMLDivElement | null>;
  fullView: ReturnType<typeof useFullView>;
  wall: Wall;
  /** Plán je vidět; v řezu do záhlaví své akce nedává. */
  shown: boolean;
  markDirty: () => void;
  /** Uložení, které volá společné okno. Vrací důvod neúspěchu. */
  saver: RefObject<() => string | null>;
  onReason: (reason: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const { project, batch } = useProjectStore();
  const {
    levels,
    view,
    initial,
    draft: defaults,
  } = useMemo(() => masonryView(project, wall), [project, wall]);
  const [draft, set] = useState<Masonry>(defaults);
  const opts = useRoutingOptions();
  const preview = useMemo(() => {
    const walls = { ...project.walls };
    for (const { id, masonry } of segmentMasonry(view.parts, draft, view.openings))
      walls[id] = { ...project.walls[id]!, masonry };
    return { ...project, walls };
  }, [project, view, draft]);
  const cables = useMemo(() => routeAll(preview, opts), [preview, opts]);
  const [faces, setFaces] = useState({ right: true, left: true });
  // Převést lokální souřadnice obou líců na jednu osu průběžné stěny.
  const wiring = useMemo(
    () =>
      (['right', 'left'] as const).map((side) => {
        const back = side === 'left';
        const axisX = (x: number) => (back ? view.length - x : x);
        const devices = view.parts.flatMap((part) => {
          const localSide = part.backwards !== back ? 'left' : 'right';
          return wallElevation(project, part.wall, localSide, levels).devices.map((d) => ({
            ...d,
            x: back ? view.length - part.offset - part.length + d.x : part.offset + d.x,
          }));
        });
        const { lines, blocked, risers } = elevationWiring(
          preview,
          view.wall,
          side,
          { length: view.length, devices, openings: [] },
          cables,
        );
        const floor = (x: number) =>
          levels.adjacent(view.wall, axisX(x), side)[0]?.mm ?? levels.base;
        return {
          side,
          blocked,
          risers,
          color: back ? '#7928ac' : '#c5340a',
          label: t(back ? 'wall.back' : 'wall.front'),
          devices: devices.flatMap((d) =>
            d.heightMm === null ? [] : [{ ...d, x: axisX(d.x), z: floor(d.x) + d.heightMm }],
          ),
          lines: lines.map((l) => ({
            ...l,
            x: axisX(l.x),
            x2: axisX(l.x2),
            z: floor(l.x) + l.z,
            z2: floor(l.x2) + l.z2,
          })),
        };
      }),
    [project, view, levels, cables, preview, t],
  );
  // Krabice, ke kterým vede kabel kanálem: které kanálu nedosáhnou a kam je posunout.
  const boxes = useMemo(() => {
    const from = project.wallNodes[view.wall.startNode]!,
      to = project.wallNodes[view.wall.endNode]!;
    return wiring.flatMap(({ side, color, devices, risers }) =>
      devices.flatMap((d) => {
        const riser = risers.get(d.id);
        const device = project.devices[d.id];
        if (!riser?.channel || !device) return [];
        const { move } = riser;
        const dx = move ? (move.x * (to.x - from.x) + move.y * (to.y - from.y)) / view.length : 0;
        const part = view.parts.find(
          (v) => v.wall.id === resolveDevice(project, device)?.pose.wallId,
        );
        const back = side === 'left';
        let command: ReturnType<typeof elevationMove> = null;
        if (move && part) {
          const localSide = part.backwards !== back ? 'left' : 'right';
          const at = wallElevation(project, part.wall, localSide, levels).devices.find(
            (v) => v.id === d.id,
          );
          if (at)
            command = elevationMove(
              project,
              part.wall,
              localSide,
              d.id,
              'x',
              at.x + (back ? -dx : dx),
            );
        }
        const group =
          device.placement.kind === 'assembly'
            ? project.assemblies[device.placement.assemblyId]
            : undefined;
        return [
          {
            id: d.id,
            code: d.code,
            x: d.x,
            color,
            riser,
            dx,
            command,
            locked: !!(device.locked || group?.locked),
          },
        ];
      }),
    );
  }, [wiring, project, view, levels]);
  const auto = draft.minBond !== 0;
  const [zoomHost, setZoomHost] = useState<HTMLElement | null>(null);
  const customBlocks = extraProducts(project).filter((v) => v.catalog === 'block');
  const products = [...builtin, ...customBlocks];
  const product = products.find(
    (m) =>
      m.name === draft.name &&
      m.length === draft.length &&
      m.height === draft.height &&
      m.depth === draft.depth,
  );
  type Block = { name: string; length: number; height: number; depth: number };
  const applyBlock = ({ name, length, height, depth }: Block) => {
    if (!profile?.paired) previousJoint.current = draft.joint;
    const paired = akuProfile({ name, length, height, depth })?.paired;
    change({
      name,
      length,
      height,
      depth,
      shift: paired ? 125 : length / 2,
      joint: paired
        ? 2
        : profile?.paired && draft.joint === 2
          ? previousJoint.current
          : draft.joint,
    });
  };
  const [selected, select] = useState(0);
  const [selectedPiece, choose] = useState<BlockPiece | null>(null);
  const options = Array.from(
    new Map(
      Object.values(project.walls).flatMap((w) =>
        w.masonry
          ? [
              [
                JSON.stringify([
                  w.masonry.name,
                  w.masonry.length,
                  w.masonry.height,
                  w.masonry.depth,
                  w.masonry.bed,
                  w.masonry.joint,
                  w.masonry.shift,
                ]),
                w.masonry,
              ] as const,
            ]
          : [],
      ),
    ).values(),
  );
  function change(patch: Partial<Masonry>) {
    markDirty();
    set({ ...draft, ...patch });
    choose(null);
    select(0);
  }
  function input(key: Field) {
    return (
      <NumberInput
        key={key}
        live
        required
        label={fields[key]}
        unit="mm"
        value={draft[key] ?? null}
        onCommit={(v) => change({ [key]: v ?? NaN })}
      />
    );
  }
  const [beamIndex, setBeamIndex] = useState(-1);
  const opening = view.openings[beamIndex];
  const span = opening ? openingWallSpan(opening) : null;
  const clearWidth = span ? span.endMm - span.startMm : 0;
  const custom = opening ? draft.lintelSizes?.[opening.id] : undefined;
  const dimensions = custom ?? {
    length: clearWidth + 2 * (draft.bearing ?? 250),
    height: draft.lintelHeight ?? 250,
  };
  function resizeBeam(patch: Partial<typeof dimensions> | null) {
    if (!opening) return;
    const lintelSizes = { ...draft.lintelSizes };
    if (patch) lintelSizes[opening.id] = { ...dimensions, ...patch };
    else delete lintelSizes[opening.id];
    change({ lintelSizes });
  }
  const profile = akuProfile(draft);
  const previousJoint = useRef(akuProfile(initial)?.paired ? 0 : initial.joint);
  const [showChannels, show] = useState(true);
  const buildup = levels.base;
  const corners = masonryCorners(view.context, view.wall, draft);
  let plan: ReturnType<typeof masonryPlan> | undefined;
  let error: string | undefined;
  try {
    plan = masonryPlan(view.length, wall.heightMm, view.openings, draft, corners, buildup);
  } catch (e) {
    error = (e as Error).message;
  }
  const pieces = plan?.pieces ?? [],
    cuts = pieces.filter((p) => !p.full);
  const list = cuts.filter((p) => !selected || p.row === selected);
  function save() {
    batch(
      segmentMasonry(view.parts, draft, view.openings).map((p) => updateWall(p)),
      'wall.update',
    );
    return useProjectStore.getState().commandError;
  }
  const reason = view.wall.locked
    ? 'Stěna je zamčená. Odemkněte ji v jejích vlastnostech.'
    : !draft.name.trim()
      ? 'Doplňte název tvárnice.'
      : plan
        ? undefined
        : error;
  useEffect(() => {
    saver.current = save;
    onReason(reason);
  });
  function download() {
    const data = [
      'Řada;Odleva v plánu (mm);Od nosné desky (mm);Délka (mm);Výška (mm);Tloušťka (mm);Díl' +
        (plan?.aligned
          ? ';Odříznout zleva (mm);Odříznout zprava (mm);Osy odleva v plánu (mm)'
          : ''),
      ...pieces.map(
        (p) =>
          [p.row, p.x, p.y + draft.base, p.w, p.h, draft.depth]
            .map((n) => n.toFixed(2).replace('.', ','))
            .join(';') +
          ';' +
          (p.full ? 'Celý' : description(p)) +
          (p.channels
            ? ';' +
              [p.cutLeft ?? 0, draft.length - p.w - (p.cutLeft ?? 0)].map(mm).join(';') +
              ';' +
              p.channels.map(mm).join(' / ')
            : ''),
      ),
      ...(plan?.foundation ?? []).map((b) =>
        ['', b.x, draft.base, b.w, b.h, draft.depth, 'Zakládací spára']
          .join(';')
          .replaceAll('.', ','),
      ),
      ...(plan?.ring
        ? [
            [
              plan.ring.row,
              plan.ring.x,
              plan.ring.y + draft.base,
              plan.ring.w,
              plan.ring.h,
              '',
              plan.ringWarnings.length ? 'Věnec – zkontrolovat' : 'Věnec',
            ]
              .join(';')
              .replaceAll('.', ','),
          ]
        : []),
      ...(plan?.lintels ?? []).map((b, i) =>
        [
          '',
          b.x,
          b.y + draft.base,
          b.w,
          b.h,
          '',
          'Překlad P' + (i + 1) + (plan?.lintelWarnings.length ? ' – zkontrolovat' : ''),
        ]
          .join(';')
          .replaceAll('.', ','),
      ),
    ];
    if (plan?.aligned) for (let i = pieces.length + 1; i < data.length; i++) data[i] += ';;;';
    const url = URL.createObjectURL(
      new Blob(['\ufeff' + data.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kladecsky-plan.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const collisions = wiring.reduce((n, w) => n + w.blocked.size, 0);
  const join = (key: 'leftJoin' | 'rightJoin') => t(`masonry.join.${draft[key] ?? 'auto'}`);
  const ends = `${join('leftJoin')} / ${join('rightJoin')}`;
  const bonding = t('masonry.info.bond', { bed: mm(draft.bed), joint: mm(draft.joint) });
  const lintels = t('masonry.info.lintels', {
    n: view.openings.length,
    ring: draft.ringRow ?? t('masonry.info.noRing'),
  });
  const extent = t('masonry.info.extent', { base: mm(draft.base), top: mm(draft.top) });
  return (
    <>
      <div className="brick-head">
        <div>
          Stěna v ose {mm(view.length)} × {mm(wall.heightMm)} mm · tloušťka {mm(wall.thicknessMm)}{' '}
          mm
        </div>
      </div>
      {view.parts.length > 1 && (
        <div className="brick-run" data-testid="masonry-run">
          <strong>{t('masonry.run.title', { count: view.parts.length })}</strong>{' '}
          {t('masonry.run.hint')}
          <ol>
            {view.parts.map((part, i) => (
              <li key={part.wall.id} aria-current={part.wall.id === wall.id || undefined}>
                {t(part.wall.id === wall.id ? 'masonry.run.current' : 'masonry.run.part', {
                  n: i + 1,
                  from: mm(part.offset),
                  to: mm(part.offset + part.length),
                })}
                {part.wall.locked && ` · ${t('selection.locked')}`}
              </li>
            ))}
          </ol>
        </div>
      )}
      {shown && (
        <WindowHead>
          <Action onClick={download} disabled={!pieces.length}>
            Stáhnout CSV
          </Action>
        </WindowHead>
      )}
      <div className="brick-body">
        <section>
          <Group id="ends" info={ends}>
            <div className="brick-inputs">
              {(['left', 'right'] as const).map((side) => {
                const key = side === 'left' ? 'leftJoin' : 'rightJoin';
                return (
                  <label key={side}>
                    {side === 'left' ? 'Začátek stěny' : 'Konec stěny'}
                    <select
                      value={draft[key] ?? 'auto'}
                      onChange={(e) =>
                        change({
                          [key]: e.target.value === 'auto' ? undefined : e.target.value,
                          [side]: 0,
                        })
                      }
                    >
                      <option value="auto">{t('masonry.join.auto')}</option>
                      <option value="butt">{t('masonry.join.butt')}</option>
                      <option value="bond">{t('masonry.join.bond')}</option>
                    </select>
                    {corners.fixed[side] !== undefined && (
                      <>
                        {corners.fixed[side]! > 0 ? 'Přesah' : 'Na tupo'} ·{' '}
                        {mm(Math.abs(corners.fixed[side]!))} mm od osy
                      </>
                    )}
                  </label>
                );
              })}
            </div>
          </Group>
          <Group
            id="block"
            info={`${draft.name} · ${mm(draft.length)} × ${mm(draft.height)} × ${mm(draft.depth)}`}
          >
            <ProductPickerButton
              place="block"
              testId="masonry-product"
              title={t('picker.titleBlock')}
              limit={t('picker.limitBlock')}
              accept={(r) => r.catalog === 'block'}
              current={product ? blockCode(product) : null}
              action={(r) => {
                const next = r.parameters as unknown as Block;
                const paired = akuProfile(next)?.paired;
                return {
                  label: t('picker.pickBlock'),
                  reason:
                    r.code === (product && blockCode(product)) ? t('picker.already') : undefined,
                  effect: (
                    <ProductChange
                      code={product && blockCode(product)}
                      next={r}
                      kept={[t(paired ? 'picker.blockAku' : 'picker.blockKept')]}
                    />
                  ),
                  run: () => applyBlock(next),
                };
              }}
            >
              {t('picker.openBlock')}
            </ProductPickerButton>
            {product?.url && (
              <p>
                <a href={product.url} target="_blank" rel="noreferrer">
                  Karta výrobku{' '}
                  {'catalog' in product
                    ? ''
                    : product.name.startsWith('PORFIX AKU')
                      ? 'PORFIX'
                      : 'DEK'}{' '}
                  ↗
                </a>{' '}
                ·{' '}
                {profile?.paired
                  ? 'Zkontrolujte ložnou spáru a založení.'
                  : 'Spáry a založení nastavte zvlášť.'}
              </p>
            )}
            {profile &&
              (!profile.paired ? (
                <p>Jeden středový otvor. Při poloviční vazbě na sebe otvory nenavazují.</p>
              ) : plan?.aligned ? (
                <div className="aku-info">
                  <label>
                    <input
                      type="checkbox"
                      checked={showChannels}
                      onChange={(e) => show(e.target.checked)}
                    />{' '}
                    Zobrazit elektrokanálky
                  </label>
                  Ø {profile.diameter} mm · rozteč a posun řad 125 mm. Modul 250 mm počítá s
                  rozdílem 2 mm ve svislé spáře. Osy jsou orientační, průchodnost ověřte při zdění.
                </div>
              ) : (
                <div className="aku-info">
                  Kanálky nejsou zarovnané.{' '}
                  <button onClick={() => change({ joint: 2, shift: 125 })}>
                    Nastavit modul 250 mm a posun 125 mm
                  </button>
                </div>
              ))}
            {!!options.length && (
              <select
                aria-label="Převzít tvárnici"
                value=""
                onChange={(e) => {
                  const m = options[Number(e.target.value)]!;
                  const { name, length, height, depth, bed, joint, shift } = m;
                  change({ name, length, height, depth, bed, joint, shift });
                }}
              >
                <option value="" disabled>
                  Převzít z projektu…
                </option>
                {options.map((m, i) => (
                  <option key={i} value={i}>
                    {m.name} · {m.length} × {m.height} × {m.depth}
                  </option>
                ))}
              </select>
            )}
            <label>
              Název
              <input
                value={draft.name}
                maxLength={80}
                onChange={(e) => change({ name: e.target.value })}
              />
            </label>
            <div className="brick-inputs">
              {input('length')}
              {input('height')}
              {input('depth')}
            </div>
          </Group>
          <Group id="bond" info={bonding}>
            <div className="brick-inputs">
              {input('bed')}
              {input('baseJoint')}
              {input('joint')}
              {auto ? (
                <NumberInput
                  live
                  required
                  above={0}
                  label="Min. posun spár (mm)"
                  value={draft.minBond ?? null}
                  onCommit={(v) => change({ minBond: v ?? NaN })}
                />
              ) : (
                input('shift')
              )}
            </div>
            <label>
              <input
                type="checkbox"
                checked={auto}
                onChange={(e) =>
                  change({ minBond: e.target.checked ? Math.min(100, draft.length / 2) : 0 })
                }
              />{' '}
              Minimalizovat dořezy
            </label>
            <p>
              Zakládací spára se počítá jednou pod první řadou, nad hodnotou „Vynechat dole“.{' '}
              {plan && <>První řada začíná {mm(plan.courses[0]!.y + draft.base)} mm nad deskou.</>}
            </p>
            {auto && !plan?.aligned && (
              <p>
                Dořezy se pokusí přesunout od rohů a ostění o jednu spáru dovnitř řady. Minimální
                posun ověřte podle výrobce.
              </p>
            )}
            {auto &&
              !plan?.aligned &&
              ((corners.fixed.left ?? 0) < 0 || (corners.fixed.right ?? 0) < 0) && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={draft.balanceEnds ?? false}
                      onChange={(e) => change({ balanceEnds: e.target.checked })}
                    />{' '}
                    Vyrovnat krátké dořezy na tupo
                  </label>
                  <p>
                    Díl kratší než čtvrtina tvárnice se podle možností rozdělí se sousedním kusem.
                    Může přibýt řezů.
                  </p>
                </>
              )}
            <button
              onClick={() =>
                change({ minBond: 0, shift: profile?.paired ? 125 : draft.length / 2 })
              }
            >
              Poloviční vazba
            </button>
            <label>
              <input
                type="checkbox"
                checked={draft.reverse}
                onChange={(e) => change({ reverse: e.target.checked })}
              />{' '}
              Začít zprava
            </label>
            {plan && plan.rows > 1 && <p>Posun spár v pravidelné části {mm(plan.bond)} mm.</p>}
          </Group>
          <Group id="lintels" info={lintels}>
            {!!view.openings.length && (
              <>
                <div className="brick-inputs">
                  {input('lintelHeight')}
                  {input('bearing')}
                </div>
                <p>
                  Výchozí pro otvory bez vlastních rozměrů. Výšku a uložení na každé straně upravte
                  podle projektu.
                </p>
              </>
            )}
            {plan && (
              <label>
                Řada věnce
                <select
                  aria-label="Řada věnce"
                  value={draft.ringRow ?? ''}
                  onChange={(e) => change({ ringRow: Number(e.target.value) || undefined })}
                >
                  <option value="">Bez věnce</option>
                  {draft.ringRow && !plan.ring && (
                    <option disabled value={draft.ringRow}>
                      Neplatná řada {draft.ringRow}
                    </option>
                  )}
                  {plan.courses.map((c, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1}. řada · {mm(c.y + draft.base)}–{mm(c.y + draft.base + c.h)} mm
                    </option>
                  ))}
                </select>
              </label>
            )}
          </Group>
          <Group id="extent" info={extent}>
            <p>{t('masonry.floorNote', { mm: mm(buildup) })}</p>
            <div className="brick-inputs">
              {!draft.leftJoin && input('left')}
              {!draft.rightJoin && input('right')}
              {input('base')}
              {input('top')}
            </div>
            <p>
              Při nulovém přesahu se automaticky vážou rohy a T-spoje končí na tupo. Kladná hodnota
              na konci nebo začátku prodlouží zdivo za osu. Výška stěny se měří od desky a už
              zahrnuje skladbu podlahy. Parapety se měří od čisté podlahy.
            </p>
          </Group>
        </section>
        <article>
          {opening && (
            <section style={{ background: 'var(--ui-surface-soft)', padding: 12, borderRadius: 8 }}>
              <div className="brick-summary">
                <b>
                  Překlad P{beamIndex + 1} · otvor {mm(clearWidth)} × {mm(opening.heightMm)} mm
                  {opening.kind === 'window' && (
                    <div data-testid="sill-level">
                      Parapet {mm(opening.sillMm)} mm od čisté podlahy ·{' '}
                      {mm(opening.sillMm + opening.floorMm)} mm od desky
                    </div>
                  )}
                  {opening.kind === 'door' && opening.doorSize && (
                    <>
                      {' '}
                      · dveře {mm(opening.doorSize.widthMm)} × {mm(opening.doorSize.heightMm)} mm
                    </>
                  )}
                </b>
                <button onClick={() => resizeBeam(null)} disabled={!custom}>
                  Použít rozměry stěny
                </button>
                <button disabled={!plan} onClick={() => setBeamIndex(-1)}>
                  Hotovo
                </button>
              </div>
              <div className="brick-inputs">
                {(['length', 'height'] as const).map((key) => (
                  <NumberInput
                    key={key}
                    live
                    required
                    label={
                      key === 'length'
                        ? 'Celková délka (mm)'
                        : 'Výška P' + (beamIndex + 1) + ' (mm)'
                    }
                    value={dimensions[key]}
                    onCommit={(v) => resizeBeam({ [key]: v ?? NaN })}
                  />
                ))}
              </div>
              {dimensions.length > clearWidth && (
                <span>Uložení na každé straně {mm((dimensions.length - clearWidth) / 2)} mm</span>
              )}
            </section>
          )}
          {plan && (corners.left || corners.right) && (
            <p>
              <strong>
                Vazba rohů ·{' '}
                {[corners.left && 'začátek', corners.right && 'konec'].filter(Boolean).join(' a ')}
              </strong>{' '}
              — šedě sousední zdivo bez izolace.{' '}
              {corners.left && <>Vlevo {mm(2 * corners.left.half)} mm. </>}
              {corners.right && <>Vpravo {mm(2 * corners.right.half)} mm. </>}{' '}
              {plan.courses.slice(0, 2).map((c, i) => (
                <span key={i}>
                  {i + 1}. řada: {mm(c.length)} mm.{' '}
                </span>
              ))}
            </p>
          )}
          {!!plan?.jambRows.length && (
            <p role="alert">
              Dořez u ostění zůstal v řadách {plan.jambRows.join(', ')}. Zkontrolujte prostor a
              převazbu spár.
            </p>
          )}
          {!!plan?.cornerRows.length && (
            <p role="alert">
              Zkontrolujte dořez v rohu. Řady: {plan.cornerRows.join(', ')}. Ověřte vazbu podle
              detailu výrobce.
            </p>
          )}
          {view.parts.length > 1 && view.settings && (
            <p>
              Plán vychází z prvního úseku s uloženým nastavením. Vlastní rozměry překladů se
              zachovají u jednotlivých otvorů.
            </p>
          )}
          {corners.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          {view.wall.locked && <p role="alert">Pro uložení odemkněte všechny úseky stěny.</p>}
          {wall.type === 'exterior' && draft.depth < wall.thicknessMm ? (
            <p>
              Zdivo {mm(draft.depth)} mm · předpokládané vnější zateplení{' '}
              {mm(wall.thicknessMm - draft.depth)} mm. Izolace se do převazby nepočítá.
            </p>
          ) : (
            draft.depth !== wall.thicknessMm && (
              <p role="alert">
                Tloušťka tvárnice se liší od stěny. Ověřte skladbu. Plán počítá jednu vrstvu.
              </p>
            )
          )}
          {error && <p role="alert">{error}</p>}
          {plan && (
            <>
              <div className="brick-summary">
                <b>
                  {mm(plan.width)} × {mm(plan.rise)} mm
                </b>
                <span>{plan.rows} řad</span>
                <strong>Celé kusy {pieces.length - cuts.length}</strong>
                <strong>Dořezy {cuts.length}</strong>
                {collisions > 0 && (
                  <strong className="collision" data-testid="masonry-collisions">
                    {t('masonry.collisions', { count: collisions })}
                  </strong>
                )}
              </div>
              {!!plan.lintels.length && (
                <p>
                  <b style={{ color: '#4754a3' }}>Překlady · {plan.lintels.length}</b>{' '}
                  {plan.lintels.map((b, i) => (
                    <button key={i} onClick={() => setBeamIndex(i)}>
                      P{i + 1} · {size(b)} mm
                    </button>
                  ))}
                </p>
              )}
              {plan.ring && (
                <p>
                  <b style={{ color: '#0b746b' }}>Věnec · {plan.ring.row}. řada</b> ·{' '}
                  {size(plan.ring)} mm
                </p>
              )}
              {plan.ringWarnings.map((w) => (
                <p key={w} role="alert">
                  {w}
                </p>
              ))}
              {plan.lintelWarnings.map((w) => (
                <p role="alert" key={w}>
                  {w}. Výkaz je orientační.
                </p>
              ))}
              {cables.some(
                (c) =>
                  c.findings.includes('surfaceFeed') &&
                  wiring.some((w) =>
                    w.devices.some((d) => d.id === c.deviceId || d.id === c.toDeviceId),
                  ),
              ) && <p role="alert">{t('cable.finding.surfaceFeed')}</p>}
              {wiring.some((w) => w.blocked.size > 0) && (
                <p role="alert">
                  Kolize s překladem. Změňte trasu nebo přívod u prvku{' '}
                  {wiring
                    .flatMap((w) =>
                      w.devices
                        .filter((d) => w.blocked.has(d.id))
                        .map((d) => d.code + ' (' + mm(d.x + plan.left) + ' mm zleva)'),
                    )
                    .join(', ')}
                  .
                </p>
              )}
              <div className={'brick-stage' + (full ? ' full' : '')} ref={stage}>
                <div className="brick-bar">
                  <p>Od levého okraje celého plánu · řady zdola. Čísla udávají délku v mm.</p>
                  <span ref={setZoomHost} />
                  <button
                    data-testid="masonry-full"
                    aria-pressed={full}
                    onClick={full ? leaveFull : enterFull}
                  >
                    {full ? (
                      <FullScreenMinimizeRegular aria-hidden />
                    ) : (
                      <FullScreenMaximizeRegular aria-hidden />
                    )}
                    {t(full ? 'model3.fullExit' : 'model3.full')}
                  </button>
                </div>
                <div className="wire-key">
                  {wiring.map(({ side, color, label, devices }) => (
                    <label key={side} style={{ color }}>
                      <input
                        type="checkbox"
                        checked={faces[side]}
                        onChange={(e) => setFaces({ ...faces, [side]: e.target.checked })}
                      />
                      {label} · {devices.length} prvků
                    </label>
                  ))}
                  <span>Plná čára – kabel · čárkovaná – plánovaný přívod</span>
                </div>
                {boxes.length > 0 && (
                  <div className="channel-boxes" data-testid="channel-boxes">
                    <b>{t('masonry.channel.title')}</b>
                    {boxes.every((b) => b.riser.touches) && (
                      <span>{t('masonry.channel.allTouch')}</span>
                    )}
                    <ul>
                      {boxes
                        .filter((b) => !b.riser.touches)
                        .map((b) => (
                          <li key={b.id} data-testid="channel-box">
                            <span style={{ color: b.color }}>
                              {t('masonry.channel.box', { code: b.code, x: mm(plan!.left + b.x) })}
                            </span>
                            <span>
                              {t(
                                b.command
                                  ? b.dx < 0
                                    ? 'masonry.channel.moveLeft'
                                    : 'masonry.channel.moveRight'
                                  : 'masonry.channel.groove',
                                { mm: Math.round(b.riser.lengthMm) },
                              )}
                            </span>
                            {b.command && (
                              <button
                                disabled={b.locked}
                                title={b.locked ? t('masonry.channel.locked') : undefined}
                                onClick={() => batch([b.command!], 'device.move')}
                              >
                                {t('masonry.channel.move')}
                              </button>
                            )}
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                <ZoomBox
                  width={plan.width * PX_PER_MM}
                  testId="masonry-zoom"
                  barHost={zoomHost}
                  stopAtFit
                  fitLabel={t('masonry.whole')}
                >
                  {(zoom) => (
                    <svg
                      className="brick-plan"
                      aria-label="Rozložení tvárnic"
                      viewBox={`0 0 ${plan.width} ${plan.rise}`}
                      style={{
                        width:
                          zoom === null
                            ? `min(100cqw, ${plan!.width / plan!.rise} * (100cqh - 2px))`
                            : plan!.width * PX_PER_MM * zoom,
                      }}
                    >
                      {plan.foundation.map((b) => (
                        <rect
                          key={'mortar' + b.x}
                          data-testid="base-joint"
                          x={b.x}
                          y={plan.rise - b.h}
                          width={b.w}
                          height={b.h}
                          fill="#96704a"
                        >
                          <title>Zakládací spára · {mm(b.h)} mm</title>
                        </rect>
                      ))}
                      {plan.courses.map((c, i) => (
                        <g key={i} fill="#b3bfca">
                          <title>Sousední stěna · řada {i + 1}</title>
                          <rect x={0} y={plan.rise - c.y - c.h} width={c.l} height={c.h} />
                          <rect
                            x={plan.width - c.r}
                            y={plan.rise - c.y - c.h}
                            width={c.r}
                            height={c.h}
                          />
                        </g>
                      ))}
                      {plan.pockets.map((v, i) => (
                        <rect
                          key={'tee' + i}
                          x={v.x}
                          y={plan.rise - v.y - v.h}
                          width={v.w}
                          height={v.h}
                          fill="#b3bfca"
                        >
                          <title>Převazba sousední stěny · {mm(v.w)} mm</title>
                        </rect>
                      ))}
                      {pieces.map((p, i) => {
                        const box = (r: typeof p | BlockPiece['notches'][number]) =>
                          `M${r.x} ${plan.rise - r.y - r.h}h${r.w}v${r.h}h-${r.w}Z`;
                        const fs = Math.min(draft.length / 6, p.h * 0.42, p.w * 0.23);
                        return (
                          <g
                            key={i}
                            opacity={selected && selected !== p.row ? 0.3 : 1}
                            onClick={() => {
                              choose(p);
                              select(p.row);
                            }}
                          >
                            <title>
                              Řada {p.row} · {description(p)} mm
                            </title>
                            <path
                              d={[p, ...p.notches].map(box).join(' ')}
                              fillRule="evenodd"
                              vectorEffect="non-scaling-stroke"
                              stroke="#fff"
                              fill={
                                p === selectedPiece ? '#087665' : p.full ? '#b8d7ef' : '#ffc374'
                              }
                            />
                            {showChannels &&
                              p.channels?.map((x) => (
                                <line
                                  key={x}
                                  data-testid="aku-axis"
                                  x1={x}
                                  x2={x}
                                  y1={plan.rise - p.y - p.h}
                                  y2={plan.rise - p.y}
                                  stroke={p === selectedPiece ? 'white' : '#036c64'}
                                  strokeWidth={1.4}
                                  vectorEffect="non-scaling-stroke"
                                  pointerEvents="none"
                                />
                              ))}
                            {!p.full && !p.notches.length && fs > draft.length / 18 && (
                              <text
                                x={p.x + p.w / 2}
                                y={plan.rise - p.y - p.h / 2}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fontSize={fs}
                                fill={p === selectedPiece ? 'white' : '#613706'}
                              >
                                {mm(p.w)}
                              </text>
                            )}
                          </g>
                        );
                      })}
                      {plan.lintels.map((b, i) => (
                        <g
                          key={'P' + i}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setBeamIndex(i)}
                        >
                          <title>
                            Překlad P{i + 1} · {size(b)} mm
                          </title>
                          <rect
                            x={b.x}
                            y={plan.rise - b.y - b.h}
                            width={b.w}
                            height={b.h}
                            fill={i === beamIndex ? '#0676b6' : '#4754a3'}
                            stroke="white"
                            strokeWidth={4}
                          />
                          <text
                            x={b.x + b.w / 2}
                            y={plan.rise - b.y - b.h / 2}
                            fill="white"
                            fontSize={Math.min(95, b.h * 0.55, b.w / 10)}
                            textAnchor="middle"
                            dominantBaseline="middle"
                          >
                            P{i + 1} · {mm(b.w)}
                          </text>
                        </g>
                      ))}
                      {plan.ring && (
                        <g>
                          <rect
                            fill="#0b746b"
                            fillOpacity={plan.ringWarnings.length ? 0.65 : 1}
                            x={plan.ring.x}
                            y={plan.rise - plan.ring.y - plan.ring.h}
                            width={plan.ring.w}
                            height={plan.ring.h}
                          />
                          <text
                            x={plan.ring.x + plan.ring.w / 2}
                            y={plan.rise - plan.ring.y - plan.ring.h / 2}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fill="white"
                            fontSize={Math.min(plan.ring.h * 0.6, plan.ring.w / 14, 100)}
                          >
                            Věnec · {plan.ring.row}. řada
                          </text>
                        </g>
                      )}
                      {view.floors.map((part, i) => {
                        const y = plan.rise - part.mm + draft.base;
                        return y >= 0 && y <= plan.rise ? (
                          <line
                            key={i}
                            data-testid="finished-floor"
                            x1={Math.max(0, plan.left + part.offset)}
                            x2={Math.min(plan.width, plan.left + part.offset + part.length)}
                            y1={y}
                            y2={y}
                            stroke={part.mm === buildup ? '#07596d' : '#9d2462'}
                            vectorEffect="non-scaling-stroke"
                            strokeWidth={2}
                            strokeDasharray="9 5"
                            pointerEvents="none"
                          />
                        ) : null;
                      })}
                      <svg
                        width={plan.width}
                        height={plan.rise}
                        overflow="hidden"
                        data-testid="masonry-wiring"
                      >
                        {wiring.map(
                          ({ side, color, lines }) =>
                            faces[side] && (
                              <g key={side} pointerEvents="none" strokeLinecap="round">
                                {lines.map((l, i) => (
                                  <g key={i} strokeDasharray={l.planned ? '6 4' : undefined}>
                                    {['white', color].map((stroke, k) => (
                                      <line
                                        key={stroke}
                                        data-testid={
                                          k
                                            ? l.planned
                                              ? 'brick-planned'
                                              : 'brick-cable'
                                            : undefined
                                        }
                                        x1={plan.left + l.x}
                                        x2={plan.left + l.x2}
                                        y1={plan.rise + draft.base - l.z}
                                        y2={plan.rise + draft.base - l.z2}
                                        vectorEffect="non-scaling-stroke"
                                        stroke={stroke}
                                        strokeWidth={k ? 2.6 : 4.6}
                                      />
                                    ))}
                                  </g>
                                ))}
                              </g>
                            ),
                        )}
                        {wiring.map(
                          ({ side, color, devices, label, blocked }) =>
                            faces[side] && (
                              <g key={side} fill={color} stroke="white" strokeWidth={1.5}>
                                {devices
                                  .filter((d) => blocked.has(d.id))
                                  .map((d) => (
                                    <circle
                                      key={'x' + d.id}
                                      data-testid="brick-collision"
                                      vectorEffect="non-scaling-stroke"
                                      cx={plan.left + d.x}
                                      cy={plan.rise + draft.base - d.z}
                                      r={d.diameter}
                                      fill="none"
                                      stroke="#c01818"
                                      strokeWidth={3}
                                    />
                                  ))}
                                {devices.map((d) => (
                                  <circle
                                    key={d.id}
                                    data-testid="brick-device"
                                    vectorEffect="non-scaling-stroke"
                                    cx={plan.left + d.x}
                                    cy={plan.rise + draft.base - d.z}
                                    r={d.diameter / 2}
                                  >
                                    <title>
                                      {d.code} · {label} · zleva {mm(plan.left + d.x)} mm · nad
                                      podlahou {mm(d.heightMm!)} mm
                                    </title>
                                  </circle>
                                ))}
                              </g>
                            ),
                        )}
                      </svg>
                    </svg>
                  )}
                </ZoomBox>
                <small>
                  Čárkovaně · čistá podlaha nad deskou{' '}
                  {[...new Set(view.floors.map((v) => v.mm))].map((v) => mm(v) + ' mm').join(' / ')}
                </small>
                {selectedPiece && (
                  <p className="brick-info">
                    Řada {selectedPiece.row} · odleva {mm(selectedPiece.x)} mm ·{' '}
                    {description(selectedPiece)} mm
                    {selectedPiece.channels && (
                      <>
                        {' '}
                        · Osy odleva v plánu:{' '}
                        {selectedPiece.channels.map(mm).join(' / ') || 'žádná celá'}{' '}
                        {selectedPiece.channels.length ? 'mm' : ''} · Odříznout zleva{' '}
                        {mm(selectedPiece.cutLeft ?? 0)} mm, zprava{' '}
                        {mm(draft.length - selectedPiece.w - (selectedPiece.cutLeft ?? 0))} mm
                      </>
                    )}
                  </p>
                )}
              </div>
              <label>
                Výpis dořezů{' '}
                <select
                  value={selected}
                  onChange={(e) => {
                    select(Number(e.target.value));
                    choose(null);
                  }}
                >
                  <option value={0}>Všechny řady</option>
                  {Array.from({ length: plan.rows }, (_, i) => (
                    <option key={i} value={i + 1}>
                      Řada {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <div className="brick-table">
                <table>
                  <thead>
                    <tr>
                      <th>Řada</th>
                      <th>Odleva</th>
                      <th>Od desky</th>
                      <th>Délka × výška a výřezy (mm)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((p, i) => (
                      <tr
                        key={i}
                        onClick={() => choose(p)}
                        className={p === selectedPiece ? 'current' : ''}
                      >
                        <td>{p.row}</td>
                        <td>{mm(p.x)}</td>
                        <td>{mm(p.y + draft.base)}</td>
                        <td>{description(p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!list.length && <p>Žádné dořezy v tomto výběru.</p>}
              </div>
              <MasonryOrder draft={draft} plan={plan} />
            </>
          )}
          <p>
            Orientační geometrický plán jedné stěny. Dořezy jsou výsledné díly ve stěně. Překlady,
            věnce, vazby rohů, minimální převazbu a přípustné řezy ověřte podle projektu a výrobce.
            Výkres rezervuje prostor pro překlady. Únosnost, typ ani počet nosníků v tloušťce stěny
            neurčuje.
          </p>
          <details>
            <summary>Příklad pravidel pro Ytong podle DEK</summary>
            <p>
              <a
                href="https://deksoft.eu/www/bimplugin/?anonymous=1&route=skladby-detail-id-19328"
                target="_blank"
                rel="noreferrer"
              >
                DEK SN.4408A
              </a>{' '}
              uvádí pro tuto skladbu převazbu alespoň 100 mm a zakládací maltu 10 až 50 mm. Spoje
              pero–drážka se nemaltují, řezané styčné plochy bez profilace vyžadují maltu. Plán
              používá jednotnou svislou spáru. Detaily dořezů, ostění a rohů ověřte samostatně. Jiné
              systémy mohou mít odlišné požadavky.
            </p>
          </details>
        </article>
      </div>
    </>
  );
}
