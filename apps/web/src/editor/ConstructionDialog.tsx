import {
  type AssignConstruction,
  CONSTRUCTION_KINDS,
  type Construction,
  type ConstructionKind,
  type ConstructionLayer,
  type Id,
  LAYER_LOOKS,
  type LayerLook,
  assignConstruction,
  constructionMm,
  constructionUse,
  outdatedWalls,
  removeConstruction,
  saveConstruction,
} from '@ed/core';
import { constructionU, setHeat, wallKey } from '@ed/services';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { roomLabels } from '../bomView';
import { useNavStore } from '../navigate';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { toNumber } from '../ui/number';
import { Window, WindowHead } from '../ui/window';
import { ConstructionLayers3D, ConstructionSection } from './ConstructionDrawing';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';
import './services.css';
import './construction.css';

const fmt = (n: number, digits = 1) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });

/** Skladby konstrukcí: vrstvy, řez, prostorový pohled a přiřazení na stavbu. */
export function ConstructionDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const list = p.constructions ?? [];
  const [chosen, choose] = useState<string | null>(null);
  const current = list.find((c) => c.id === chosen) ?? list[0];
  const old = outdatedWalls(p).length;
  return (
    <Window
      className="services constructions"
      label={t('construction.title')}
      kind="live"
      onClose={onClose}
    >
      <WindowHead>
        <Action
          small
          reason={p.floorOrder.length ? undefined : t('construction.noFloor')}
          onClick={() => {
            onClose();
            useNavStore.setState({ model3: { floorId: p.floorOrder[0]!, focus: null } });
          }}
        >
          {t('construction.show')}
        </Action>
      </WindowHead>
      <p className="hint">{t('construction.hint')}</p>
      <details open={!list.length}>
        <summary>{t('construction.dek')}</summary>
        <p>{t('construction.dekHow')}</p>
        <blockquote data-testid="construction-prompt">{t('construction.dekPrompt')}</blockquote>
      </details>
      {old > 0 && (
        <p data-testid="construction-outdated">{t('construction.outdated', { n: old })}</p>
      )}
      {list.length > 0 && (
        <div className="energy-buttons" data-testid="construction-list">
          {list.map((c) => (
            <button
              key={c.id}
              aria-pressed={c === current}
              className={c === current ? 'active' : ''}
              onClick={() => choose(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}
      {current && <Detail key={current.id} construction={current} />}
      <h4>{t('construction.add')}</h4>
      <NewConstruction
        taken={list.map((c) => c.id)}
        onAdd={(c) => {
          dispatch(saveConstruction(c));
          choose(c.id);
        }}
      />
    </Window>
  );
}

function NewConstruction(props: { taken: string[]; onAdd: (c: Construction) => void }) {
  const { t } = useTranslation();
  const empty = { name: '', kind: 'wall' as ConstructionKind, layer: '', mm: '' };
  const [d, set] = useState(empty);
  const mm = toNumber(d.mm || 'x');
  const ready = !!d.name.trim() && !!d.layer.trim() && mm >= 0;
  return (
    <form
      className="heat-fields"
      data-testid="construction-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        let n = props.taken.length + 1;
        while (props.taken.includes(`vlastni-${n}`)) n++;
        props.onAdd({
          id: `vlastni-${n}`,
          name: d.name.trim(),
          kind: d.kind,
          layers: [{ name: d.layer.trim(), thicknessMm: mm } as ConstructionLayer],
        });
        set(empty);
      }}
    >
      <label>
        {t('foundation.field.name')}
        <input
          value={d.name}
          data-testid="construction-new-name"
          onChange={(e) => set({ ...d, name: e.target.value })}
        />
      </label>
      <SelectField
        label={t('construction.kindLabel')}
        value={d.kind}
        options={CONSTRUCTION_KINDS.map((k) => [k, t(`construction.kind.${k}`)])}
        testId="construction-new-kind"
        onChange={(v) => set({ ...d, kind: v as ConstructionKind })}
      />
      <label>
        {t('construction.firstLayer')}
        <input
          value={d.layer}
          data-testid="construction-new-layer"
          onChange={(e) => set({ ...d, layer: e.target.value })}
        />
      </label>
      <label>
        {t('foundation.field.thicknessMm')}
        <input
          inputMode="decimal"
          value={d.mm}
          data-testid="construction-new-mm"
          onChange={(e) => set({ ...d, mm: e.target.value })}
        />
      </label>
      <button disabled={!ready} data-testid="construction-add">
        {t('construction.add')}
      </button>
    </form>
  );
}

function Detail({ construction: c }: { construction: Construction }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const save = (x: Partial<Construction>) => dispatch(saveConstruction({ ...c, ...x }));
  const setLayer = (i: number, x: Partial<ConstructionLayer>) =>
    save({ layers: c.layers.map((l, k) => (k === i ? { ...l, ...x } : l)) });
  const move = (i: number) => {
    const layers = [...c.layers];
    layers.splice(i - 1, 0, ...layers.splice(i, 1));
    save({ layers });
  };
  const materials = p.heat?.materials ?? {};
  const setLambda = (name: string, lambda: number | null) => {
    const next = { ...materials };
    if (lambda === null) delete next[name];
    else next[name] = { source: '', ...next[name], lambda };
    dispatch(setHeat({ heat: { ...p.heat, materials: next } }));
  };
  const calc = constructionU(p, c);
  const use = constructionUse(p, c.id);
  const used = Object.values(use).some((x) => x.length);
  return (
    <section data-testid="construction-detail">
      <div className="heat-fields">
        <TextField
          label={t('foundation.field.name')}
          value={c.name}
          onCommit={(v) => v.trim() && save({ name: v.trim() })}
        />
        <p>
          {t(`construction.kind.${c.kind}`)} · {fmt(constructionMm(c))} mm
          {c.source && (
            <>
              <br />
              {t('construction.source')}{' '}
              {c.source.url ? (
                <a href={c.source.url} target="_blank" rel="noreferrer">
                  {c.source.name}
                </a>
              ) : (
                c.source.name
              )}
              {c.source.date &&
                `, ${new Date(c.source.date + 'T12:00').toLocaleDateString('cs-CZ')}`}
            </>
          )}
        </p>
      </div>
      <div className="construction-views">
        <figure>
          <ConstructionSection construction={c} />
          <figcaption>{t('construction.section')}</figcaption>
        </figure>
        <figure>
          <ConstructionLayers3D construction={c} />
          <figcaption>{t('construction.view3d')}</figcaption>
        </figure>
      </div>
      <p className="hint">{t(`construction.order.${c.kind}`)}</p>
      <table className="ui-table" data-testid="construction-layers">
        <thead>
          <tr>
            <th>{t('foundation.field.layer')}</th>
            <th>{t('construction.look')}</th>
            <th>{t('foundation.field.thicknessMm')}</th>
            <th>{t('heat.lambda')}</th>
            {c.kind === 'roof' && <th>{t('construction.between')}</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {c.layers.map((l, i) => {
            const label = (k: string) => `${k} ${i + 1}`;
            return (
              <tr key={i}>
                <td className="wide">
                  <span className="construction-no">{i + 1}.</span>
                  <TextField
                    label=""
                    ariaLabel={label(t('foundation.field.layer'))}
                    value={l.name}
                    onCommit={(v) => v.trim() && setLayer(i, { name: v.trim() })}
                  />
                </td>
                <td>
                  <select
                    aria-label={label(t('construction.look'))}
                    value={l.look}
                    onChange={(e) => setLayer(i, { look: e.target.value as LayerLook })}
                  >
                    {LAYER_LOOKS.map((x) => (
                      <option key={x} value={x}>
                        {t(`construction.looks.${x}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <NumberField
                    label=""
                    min={0}
                    ariaLabel={label(t('foundation.field.thicknessMm'))}
                    value={l.thicknessMm}
                    onCommit={(thicknessMm) => setLayer(i, { thicknessMm })}
                  />
                </td>
                <td>
                  <OptionalNumberField
                    label=""
                    ariaLabel={label(t('heat.lambda'))}
                    value={materials[l.name]?.lambda ?? null}
                    onCommit={(v) => setLambda(l.name, v)}
                  />
                </td>
                {c.kind === 'roof' && (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={label(t('construction.between'))}
                      checked={!!l.between}
                      onChange={(e) => {
                        const next = { ...l };
                        if (e.target.checked) next.between = true;
                        else delete next.between;
                        save({ layers: c.layers.map((x, k) => (k === i ? next : x)) });
                      }}
                    />
                  </td>
                )}
                <td className="construction-acts">
                  <Action
                    small
                    kind="quiet"
                    aria-label={label(t('construction.up'))}
                    reason={i ? undefined : t('construction.isFirst')}
                    onClick={() => move(i)}
                  >
                    ↑
                  </Action>
                  <Action
                    kind="danger"
                    small
                    aria-label={label(t('action.delete'))}
                    reason={c.layers.length > 1 ? undefined : t('construction.lastLayer')}
                    onClick={() => save({ layers: c.layers.filter((_, k) => k !== i) })}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="heat-actions">
        <Action
          small
          data-testid="construction-add-layer"
          onClick={() =>
            save({
              layers: [
                ...c.layers,
                { name: t('construction.newLayer'), thicknessMm: 10, look: 'other' },
              ],
            })
          }
        >
          {t('foundation.addLayer')}
        </Action>
        <Action
          kind="danger"
          small
          reason={used ? t('construction.used') : undefined}
          onClick={() => dispatch(removeConstruction({ id: c.id }))}
        >
          {t('construction.remove')}
        </Action>
      </div>
      <p data-testid="construction-u">
        {calc.u === null
          ? t('construction.noU', { names: calc.missing.join(', ') })
          : t('construction.u', { u: fmt(calc.u, 3) })}
      </p>
      <h4>{t('construction.assign')}</h4>
      <Assign construction={c} />
    </section>
  );
}

interface Row {
  key: string;
  ids: Id[];
  label: string;
  /** Stav: kolik z nich skladbu má. */
  on: number;
  /** Nakreslená tloušťka, pokud se dá porovnat. */
  mm: number | null;
}
/** Výběr konstrukcí a přiřazení nebo odebrání skladby. */
function Assign({ construction: c }: { construction: Construction }) {
  const { t } = useTranslation();
  const { project: p, batch, selection } = useProjectStore();
  const [role, setRole] = useState<'whole' | 'inside' | 'outside'>('whole');
  const [resize, setResize] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const use = constructionUse(p, c.id);
  const rows: (Row & { kind: AssignConstruction['target']['kind'] })[] = [];
  const surface = c.kind === 'floor' ? 'floor' : 'ceiling';
  if (c.kind === 'wall') {
    const has = new Set(use.walls);
    const groups = new Map<string, Id[]>();
    for (const w of Object.values(p.walls)) {
      const key = `${w.floorId}/${wallKey(w)}`;
      groups.set(key, [...(groups.get(key) ?? []), w.id]);
    }
    const one = selection?.kind === 'wall' ? p.walls[selection.id] : undefined;
    if (one)
      rows.push({
        ...{ kind: 'walls', key: 'selected', ids: [one.id], mm: one.thicknessMm },
        label: t('construction.selectedWall'),
        on: has.has(one.id) ? 1 : 0,
      });
    for (const [key, ids] of groups) {
      const w = p.walls[ids[0]!]!;
      rows.push({
        ...{ kind: 'walls', key, ids, mm: w.thicknessMm },
        label: `${p.floors[w.floorId]?.name} · ${t(`wallType.${w.type}`)} ${fmt(w.thicknessMm)} mm (${ids.length})`,
        on: ids.filter((x) => has.has(x)).length,
      });
    }
  } else if (c.kind === 'roof')
    for (const r of p.roofs ?? [])
      rows.push({
        ...{ kind: 'roofs', key: r.id, ids: [r.id], label: r.name, mm: null },
        on: use.roofs.includes(r.id) ? 1 : 0,
      });
  else {
    for (const id of p.floorOrder) {
      const f = p.floors[id]!;
      rows.push({
        ...{ kind: 'floors', key: id, ids: [id] },
        label: t('construction.wholeFloor', { name: f.name }),
        on: f.constructions?.[surface] === c.id ? 1 : 0,
        mm: f.conduitLayers?.[surface].thicknessMm ?? 0,
      });
    }
    for (const [id, label] of roomLabels(p, t)) {
      const r = p.rooms[id]!;
      const own = surface === 'floor' ? r.floorBuildUpMm : r.ceilingBuildUpMm;
      rows.push({
        ...{ kind: 'rooms', key: id, ids: [id], label },
        on: r.constructions?.[surface] === c.id ? 1 : 0,
        mm: own ?? p.floors[r.floorId]?.conduitLayers?.[surface].thicknessMm ?? 0,
      });
    }
  }
  const picked = rows.filter((r) => checked.has(r.key));
  const run = (constructionId: string | null) => {
    const kinds = [...new Set(picked.map((r) => r.kind))];
    const commands = kinds.map((kind) => {
      const ids = [...new Set(picked.filter((r) => r.kind === kind).flatMap((r) => r.ids))];
      const target: AssignConstruction['target'] =
        kind === 'walls'
          ? { kind, ids, role }
          : kind === 'roofs'
            ? { kind, ids }
            : { kind, ids, surface };
      return assignConstruction({ constructionId, target, resize });
    });
    batch(commands, t('construction.assign'));
  };
  const mm = constructionMm(c);
  if (!rows.length) return <p>{t(`construction.nothing.${c.kind}`)}</p>;
  return (
    <div data-testid="construction-assign">
      {c.kind === 'wall' && (
        <SelectField
          label={t('construction.roleLabel')}
          value={role}
          options={(['whole', 'inside', 'outside'] as const).map((r) => [
            r,
            t(`construction.role.${r}`),
          ])}
          testId="construction-role"
          onChange={(v) => setRole(v as typeof role)}
        />
      )}
      <ul className="construction-targets">
        {rows.map((r) => (
          <li key={r.key}>
            <label>
              <input
                type="checkbox"
                checked={checked.has(r.key)}
                onChange={(e) => {
                  const next = new Set(checked);
                  if (e.target.checked) next.add(r.key);
                  else next.delete(r.key);
                  setChecked(next);
                }}
              />{' '}
              {r.label}
            </label>
            <span className="hint">
              {[
                r.on > 0 && t('construction.assigned', { n: r.on, all: r.ids.length }),
                c.kind !== 'wall' &&
                  r.mm !== null &&
                  Math.abs(r.mm - mm) > 0.5 &&
                  t('construction.differs', { drawn: fmt(r.mm), mm: fmt(mm) }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </li>
        ))}
      </ul>
      {c.kind !== 'roof' && (
        <label className="construction-resize">
          <input
            type="checkbox"
            checked={resize}
            data-testid="construction-resize"
            onChange={(e) => setResize(e.target.checked)}
          />{' '}
          {t(c.kind === 'wall' ? 'construction.resizeWall' : 'construction.resizeFloor')}
        </label>
      )}
      <div className="heat-actions">
        <Action
          kind="primary"
          data-testid="construction-apply"
          reason={picked.length ? undefined : t('construction.pick')}
          onClick={() => run(c.id)}
        >
          {t('construction.apply')}
        </Action>
        <Action
          data-testid="construction-clear"
          reason={picked.some((r) => r.on) ? undefined : t('construction.pickAssigned')}
          onClick={() => run(null)}
        >
          {t('construction.clear')}
        </Action>
      </div>
    </div>
  );
}
