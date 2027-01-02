import {
  EARTH_STOCK_KINDS,
  type EarthStock,
  type EarthStockItem,
  type Id,
  earthMaterialKey,
  saveEarthStock,
  setEarthNoJoint,
} from '@ed/core';
import {
  type EarthCut,
  type EarthCutProposal,
  type EarthCutVariant,
  earthMaterials,
  earthingCut,
} from '@ed/electrical';
import { applyEarthCut } from '@ed/geometry';
import { type EarthPoint, earthingNetwork } from '@ed/services';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { startEarthCut } from '../compute/earthCut';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import type { EarthCutDrawing } from './EarthingCutMap';
import { sheetColor } from './FoundationMeshMap';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import { localToWorld } from './view';
import './foundation.css';
import { useFoundationMarks } from './foundationMarks';

const fmt = (n: number, digits = 2) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
const metres = (mm: number) => fmt(mm / 1000, 3);

/** Dodávané délky vodiče, návrh jeho dělení a nářez. */
export function EarthingCut({
  jump,
  onDraw = () => undefined,
}: {
  jump: (at: EarthPoint, x?: { edgeId?: Id }) => void;
  onDraw?: ((v: EarthCutDrawing | null) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { project: p } = useProjectStore();
  const materials = earthMaterials(p);
  const [picked, setPicked] = useState('');
  const material = materials.find((x) => x === picked) ?? materials[0];
  if (!earthingNetwork(p).edges.length) return null;
  return (
    <div className="foundation" data-testid="earth-cut">
      <h4>{t('earthwork.cut.title')}</h4>
      {!material ? (
        <p>{t('earthwork.cut.noMaterial')}</p>
      ) : (
        <>
          {materials.length > 1 && (
            <SelectField
              label={t('earthwork.cut.material')}
              value={material}
              options={materials.map((x) => [x, x])}
              onChange={setPicked}
            />
          )}
          <Stock key={material} material={material} />
          <Plan key={`plan ${material}`} material={material} jump={jump} onDraw={onDraw} />
        </>
      )}
    </div>
  );
}

function Stock({ material }: { material: string }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const stock = p.earthwork?.stock.find(
    (x) => earthMaterialKey(x.material) === earthMaterialKey(material),
  );
  const items = stock?.items ?? [];
  const [kind, setKind] = useState<EarthStockItem['kind']>('pack');
  const [m, setM] = useState('');
  const mm = Math.round(toNumber(m || 'x') * 1000);
  const save = (c: Partial<Omit<EarthStock, 'material'>>) =>
    dispatch(saveEarthStock({ material, ...c }));
  const change = (id: Id, c: Partial<EarthStockItem>) =>
    save({ items: items.map((x) => (x.id === id ? { ...x, ...c } : x)) });
  const long = (label: string, k: 'minRestMm' | 'minPieceMm' | 'maxPieceMm') => (
    <OptionalNumberField
      label={label}
      min={k === 'maxPieceMm' ? 0.001 : 0}
      value={stock?.[k] == null ? null : stock[k] / 1000}
      placeholder={t('foundation.unset')}
      testId={`earth-cut-${k}`}
      onCommit={(v) => save({ [k]: v === null ? null : Math.round(v * 1000) })}
    />
  );
  const edges = earthingNetwork(p).edges.filter(
    (e) => e.material && earthMaterialKey(e.material) === earthMaterialKey(material),
  );
  const banned = edges.filter((e) => p.earthwork?.noJoint.includes(e.id)).length;
  return (
    <>
      <h5>{t('earthwork.cut.items')}</h5>
      {items.map((x, i) => (
        <details key={x.id} data-testid="earth-stock-item">
          <summary>
            {[
              x.name || t('earthwork.cut.item', { n: i + 1 }),
              `${metres(x.mm)} m`,
              t(`earthwork.cut.kinds.${x.kind}`),
              x.kind === 'rest' && `${x.count} ks`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </summary>
          <div className="heat-fields">
            <TextField
              label={t('earthwork.cut.name')}
              value={x.name}
              onCommit={(v) => change(x.id, { name: v.trim() })}
            />
            <NumberField
              label={t(x.kind === 'metre' ? 'earthwork.cut.maxLengthM' : 'earthwork.cut.lengthM')}
              value={x.mm / 1000}
              min={0.001}
              onCommit={(v) => change(x.id, { mm: Math.round(v * 1000) })}
            />
            {x.kind === 'rest' ? (
              <NumberField
                label={t('earthwork.cut.count')}
                integer
                min={0}
                value={x.count ?? 0}
                onCommit={(count) => change(x.id, { count })}
              />
            ) : (
              <OptionalNumberField
                label={t(x.kind === 'metre' ? 'earthwork.cut.pricePerM' : 'earthwork.cut.price')}
                min={0}
                value={x.priceCzk}
                placeholder={t('foundation.unset')}
                testId="earth-stock-price"
                onCommit={(priceCzk) => change(x.id, { priceCzk })}
              />
            )}
          </div>
          <label className="foundation-check">
            <input
              type="checkbox"
              checked={x.on}
              data-testid="earth-stock-on"
              onChange={(e) => change(x.id, { on: e.target.checked })}
            />
            {t('earthwork.cut.on')}
          </label>
          <Action
            small
            kind="danger"
            onClick={() => save({ items: items.filter((k) => k.id !== x.id) })}
          >
            {t('earthwork.cut.remove')}
          </Action>
        </details>
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          const item = {
            name: '',
            kind,
            mm,
            count: kind === 'rest' ? 1 : null,
            priceCzk: null,
            on: true,
          };
          dispatch(saveEarthStock({ material, items: [...items, item] }));
          setM('');
        }}
      >
        <SelectField
          label={t('earthwork.cut.kind')}
          value={kind}
          testId="earth-stock-kind"
          options={EARTH_STOCK_KINDS.map((k) => [k, t(`earthwork.cut.kinds.${k}`)])}
          onChange={(v) => setKind(v as EarthStockItem['kind'])}
        />
        <label>
          {t(kind === 'metre' ? 'earthwork.cut.maxLengthM' : 'earthwork.cut.lengthM')}
          <input
            value={m}
            inputMode="decimal"
            data-testid="earth-stock-m"
            onChange={(e) => setM(e.target.value)}
          />
        </label>
        <button disabled={!(mm > 0)} data-testid="earth-stock-add">
          {t('earthwork.cut.add')}
        </button>
      </form>
      <Disclosure reveal={false} testId="earth-cut-rules" summary={t('earthwork.cut.rules')}>
        <div className="heat-fields">
          {long(t('earthwork.cut.maxPiece'), 'maxPieceMm')}
          {long(t('earthwork.cut.minPiece'), 'minPieceMm')}
          {long(t('earthwork.cut.minRest'), 'minRestMm')}
          <NumberField
            label={t('earthwork.cut.kerf')}
            min={0}
            value={stock?.kerfMm ?? 0}
            onCommit={(kerfMm) => save({ kerfMm })}
          />
          <NumberField
            label={t('earthwork.cut.clear')}
            min={0}
            value={stock?.clearMm ?? 0}
            onCommit={(clearMm) => save({ clearMm })}
          />
          <OptionalNumberField
            label={t('earthwork.cut.maxBend')}
            min={0}
            value={stock?.maxBendDeg ?? null}
            placeholder={t('foundation.unset')}
            onCommit={(maxBendDeg) => save({ maxBendDeg })}
          />
          <OptionalNumberField
            label={t('earthwork.cut.bendRadius')}
            min={1}
            value={stock?.bendRadiusMm ?? null}
            placeholder={t('foundation.unset')}
            testId="earth-bend-radius"
            onCommit={(bendRadiusMm) => save({ bendRadiusMm })}
          />
          {!!stock?.bendRadiusMm && (
            <TextField
              label={t('earthwork.cut.bendSource')}
              value={stock.bendSource ?? ''}
              onCommit={(bendSource) => save({ bendSource })}
            />
          )}
          <OptionalNumberField
            label={t('earthwork.cut.kgPerM')}
            min={0.001}
            value={stock?.kgPerM ?? null}
            placeholder={t('foundation.unset')}
            onCommit={(kgPerM) => save({ kgPerM })}
          />
        </div>
      </Disclosure>
      <Disclosure
        reveal={false}
        testId="earth-no-joint"
        summary={t('earthwork.cut.noJoint', { n: banned })}
      >
        <p className="hint">{t('earthwork.cut.noJointHint')}</p>
        <div className="foundation-parts">
          {edges.map((e, i) => (
            <label key={e.id} className="foundation-check">
              <input
                type="checkbox"
                checked={!!p.earthwork?.noJoint.includes(e.id)}
                data-testid="earth-no-joint-edge"
                onChange={(v) => dispatch(setEarthNoJoint({ edgeId: e.id, on: v.target.checked }))}
              />
              {e.label} {i + 1} · {fmt(e.lengthM)} m
            </label>
          ))}
        </div>
      </Disclosure>
    </>
  );
}

function Plan({
  material,
  jump,
  onDraw,
}: {
  material: string;
  jump: (at: EarthPoint) => void;
  onDraw: (v: EarthCutDrawing | null) => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<EarthCutProposal | null>(null);
  const [chosen, setChosen] = useState<EarthCutVariant | null>(null);
  const [piece, setPiece] = useState<number | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  // změna sítě nebo délek dělá z návrhu starý údaj
  useEffect(() => {
    setFound(null);
    setChosen(null);
    setPiece(null);
    return () => {
      cancel.current?.();
      cancel.current = null;
      setBusy(false);
    };
  }, [p.routeEdges, p.routeNodes, p.routes, p.earthwork, p.foundation, p.materialPricesCzk]);

  const now = earthingCut(p, material);
  const mark = useFoundationMarks().conductor(material);
  const cut = chosen?.cut ?? now;
  const planned = Object.values(p.earthwork?.joints ?? {}).some((x) => x.auto);
  const active = !!now.stock?.items.length;
  const drawing: EarthCutDrawing | null = active
    ? {
        selected: piece,
        pieces: cut.pieces.map((x) => ({
          no: x.no,
          bin: x.bin,
          label: `${x.no} · ${metres(x.mm)} m`,
          points: x.points.map((v) => localToWorld(v, p.floors[v.floorId]!.placement)),
        })),
      }
    : null;
  const key = JSON.stringify(drawing);
  const last = useRef(onDraw);
  last.current = onDraw;
  useEffect(() => {
    last.current(JSON.parse(key) as EarthCutDrawing | null);
  }, [key]);
  useEffect(() => () => last.current(null), []);

  if (!active) return null;
  const facts = (c: EarthCut) => {
    const x = c.totals;
    const all = x.priceCzk !== null && x.jointCzk !== null;
    return [
      t('earthwork.cut.facts', {
        pieces: x.pieces,
        joints: x.joints,
        bought: x.bought,
        m: metres(x.boughtMm),
      }),
      x.stockMm > 0 && t('earthwork.cut.fromStock', { v: metres(x.stockMm) }),
      x.restMm > 0.5 && t('earthwork.cut.rest', { v: metres(x.restMm) }),
      x.kerfMm > 0 && t('earthwork.cut.kerfLoss', { v: metres(x.kerfMm) }),
      x.wasteMm > 0.5 && t('earthwork.cut.waste', { v: metres(x.wasteMm) }),
      c.stock?.kgPerM && t('earthwork.cut.kg', { v: fmt((x.boughtMm / 1000) * c.stock.kgPerM, 1) }),
      x.priceCzk !== null &&
        t(all ? 'earthwork.cut.czkAll' : 'earthwork.cut.czk', {
          v: fmt(x.priceCzk + (all ? x.jointCzk! : 0)),
        }),
    ]
      .filter(Boolean)
      .join(' · ');
  };
  return (
    <>
      <div className="foundation-picks">
        <button
          type="button"
          className="primary"
          data-testid="earth-cut-propose"
          onClick={() => {
            if (busy) {
              cancel.current?.();
              cancel.current = null;
              setBusy(false);
              return;
            }
            setBusy(true);
            setFound(null);
            setChosen(null);
            cancel.current = startEarthCut(p, material, (v) => {
              cancel.current = null;
              setBusy(false);
              setFound(v);
              setChosen(v.variants[0] ?? null);
            });
          }}
        >
          {t(busy ? 'earthwork.cut.cancel' : 'earthwork.cut.propose')}
        </button>
        {planned && !found && (
          <Action small onClick={() => dispatch(applyEarthCut({ material, joints: [] }))}>
            {t('earthwork.cut.drop')}
          </Action>
        )}
      </div>
      {busy && <p role="status">{t('earthwork.cut.computing')}</p>}
      {found?.blocked && (
        <p role="alert" data-testid="earth-cut-blocked">
          {t(`earthwork.cut.blocked.${found.blocked.code}`, {
            v: metres(found.blocked.missingMm ?? 0),
          })}{' '}
          {found.blocked.at && (
            <Action small onClick={() => jump(found.blocked!.at!)}>
              {t('earthwork.show')}
            </Action>
          )}
        </p>
      )}
      {found && found.variants.length > 0 && (
        <div data-testid="earth-cut-variants">
          <ul className="foundation-runs">
            {found.variants.map((v) => (
              <li key={v.goals.join()}>
                <button
                  type="button"
                  aria-pressed={v === chosen}
                  data-testid="earth-cut-variant"
                  onClick={() => setChosen(v)}
                >
                  <b>{v.goals.map((g) => t(`earthwork.cut.goal.${g}`)).join(', ')}</b>
                  <small>{facts(v.cut)}</small>
                </button>
              </li>
            ))}
          </ul>
          {chosen && <p className="hint">{t(`earthwork.cut.proven.${chosen.proven}`)}</p>}
          {found.noPrice && <p className="hint">{t(`earthwork.cut.noPrice.${found.noPrice}`)}</p>}
          <div className="foundation-picks">
            <button
              type="button"
              className="primary"
              data-testid="earth-cut-use"
              disabled={!chosen}
              onClick={() =>
                chosen &&
                dispatch(applyEarthCut({ material, joints: chosen.joints, goal: chosen.goals[0] }))
              }
            >
              {t('earthwork.cut.use')}
            </button>
          </div>
        </div>
      )}
      {!chosen && <p data-testid="earth-cut-now">{facts(now)}</p>}
      {(cut.issues.length > 0 || cut.noLap.length > 0) && (
        <ul data-testid="earth-cut-issues">
          {cut.issues.map((x) => (
            <li key={x.code + x.piece}>
              {t(`earthwork.cut.issue.${x.code}`, { n: x.piece, v: metres(x.missingMm ?? 0) })}
            </li>
          ))}
          {cut.noLap.length > 0 && <li>{t('earthwork.cut.noLap', { n: cut.noLap.length })}</li>}
        </ul>
      )}
      <h5>{t('earthwork.cut.bins')}</h5>
      <ul className="foundation-runs" data-testid="earth-cut-bins">
        {cut.bins.map((b) => (
          <li key={b.no}>
            <b style={{ color: sheetColor(b.no) }}>
              {mark}-R{b.no} · {b.item.name || t(`earthwork.cut.kinds.${b.item.kind}`)}{' '}
              {metres(b.mm)} m
            </b>{' '}
            {[
              t('earthwork.cut.cuts', {
                list: b.pieces.map((n) => `${n} (${metres(cut.pieces[n - 1]!.mm)} m)`).join(' + '),
              }),
              b.restMm > 0.5 &&
                t(b.waste ? 'earthwork.cut.binWaste' : 'earthwork.cut.binRest', {
                  v: metres(b.restMm),
                }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </li>
        ))}
      </ul>
      <table className="ui-table" data-testid="earth-cut-pieces">
        <thead>
          <tr>
            <th>{t('earthwork.cut.piece')}</th>
            <th>{t('earthwork.cut.length')}</th>
            <th>{t('earthwork.cut.from')}</th>
          </tr>
        </thead>
        <tbody>
          {cut.pieces.map((x) => (
            <tr key={x.no} aria-selected={piece === x.no}>
              <td>
                <Action small onClick={() => setPiece(piece === x.no ? null : x.no)}>
                  {mark}-{x.no}
                </Action>
              </td>
              <td>
                {metres(x.mm)} m
                {x.lapMm > 0 && (
                  <small> {t('earthwork.cut.pieceLap', { v: fmt(x.lapMm, 0) })}</small>
                )}
              </td>
              <td>{x.bin ?? t('earthwork.cut.none')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
