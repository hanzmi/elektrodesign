import {
  type Id,
  PIPE_FAMILIES,
  PIPE_USES,
  type PipeFamily,
  type PipeProduct,
  type PipeProductInput,
  type PipeUse,
  isPipeStick,
  removePipeProduct,
  removePipeProfile,
  savePipeProduct,
  savePipeProfile,
} from '@ed/core';
import { pipeLocalEnds, pipeProductImpact } from '@ed/geometry';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
import { Action } from '../ui/controls';
import { Disclosure } from './FoundationRuns';
import { NumberField, OptionalNumberField, SelectField, TextField } from './fields';

const fmt = (n: number, digits = 1) => n.toLocaleString('cs-CZ', { maximumFractionDigits: digits });
type Dim = 'lengthMm' | 'angleDeg' | 'z0Mm' | 'z1Mm' | 'z2Mm' | 'offsetMm';
const DIMS: Partial<Record<PipeFamily, Dim[]>> = {
  pipe: ['lengthMm'],
  drain: ['lengthMm'],
  elbow: ['angleDeg', 'z0Mm', 'z1Mm'],
  branch: ['angleDeg', 'z0Mm', 'z1Mm', 'z2Mm'],
  double: ['angleDeg', 'z0Mm', 'z1Mm', 'z2Mm'],
  reducer: ['lengthMm', 'offsetMm'],
  coupling: ['lengthMm'],
  sleeve: ['lengthMm'],
  access: ['lengthMm'],
  passage: ['lengthMm'],
  adapter: ['lengthMm'],
  fan: ['lengthMm'],
  cap: ['lengthMm'],
  suction: ['lengthMm'],
  outlet: ['lengthMm'],
};
const RADON_ONLY: PipeFamily[] = ['drain', 'suction', 'fan', 'outlet'];
const families = (use: PipeUse) =>
  (Object.keys(PIPE_FAMILIES) as PipeFamily[]).filter(
    (f) => use === 'radon' || !RADON_ONLY.includes(f),
  );
type End = NonNullable<PipeProductInput['ends']>[number];

/** Profily spojů a výrobky; všechny rozměry jsou z podkladů, aplikace žádné nenabízí. */
export function PipeProducts({ use }: { use: PipeUse }) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const [chosen, setChosen] = useState<Id | null>(null);
  const [name, setName] = useState('');
  const work = p.pipework;
  const profiles = work?.profiles ?? [];
  const products = (work?.products ?? []).filter((x) => x.uses.includes(use));
  const current = products.find((x) => x.id === chosen);
  return (
    <div data-testid="pipe-catalog">
      <p className="hint">{t('pipework.catalog.hint')}</p>
      <h5>{t('pipework.catalog.profiles')}</h5>
      {profiles.map((x) => (
        <Disclosure
          key={x.id}
          reveal={x.odMm === null}
          testId="pipe-profile"
          summary={[
            x.name,
            x.odMm !== null && `⌀ ${fmt(x.odMm)} mm`,
            x.depthMm === null
              ? t('pipework.catalog.noDepth')
              : t('pipework.catalog.depthIs', { mm: fmt(x.depthMm - x.gapMm) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          <div className="heat-fields">
            {(['name', 'dn', 'source'] as const).map((k) => (
              <TextField
                key={k}
                label={t(`pipework.profile.${k}`)}
                value={x[k]}
                onCommit={(v) =>
                  (k !== 'name' || v.trim()) && dispatch(savePipeProfile({ id: x.id, [k]: v }))
                }
              />
            ))}
            {(['odMm', 'wallMm', 'socketOdMm', 'depthMm'] as const).map((k) => (
              <OptionalNumberField
                key={k}
                above={0}
                label={t(`pipework.profile.${k}`)}
                value={x[k]}
                testId={`pipe-profile-${k}`}
                placeholder={t('foundation.unset')}
                onCommit={(v) => dispatch(savePipeProfile({ id: x.id, [k]: v }))}
              />
            ))}
            <NumberField
              min={0}
              label={t('pipework.profile.gapMm')}
              value={x.gapMm}
              testId="pipe-profile-gapMm"
              onCommit={(gapMm) => dispatch(savePipeProfile({ id: x.id, gapMm }))}
            />
          </div>
          <Action small kind="danger" onClick={() => dispatch(removePipeProfile({ id: x.id }))}>
            {t('pipework.catalog.removeProfile')}
          </Action>
        </Disclosure>
      ))}
      <form
        className="heat-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          dispatch(savePipeProfile({ name: name.trim() }));
          setName('');
        }}
      >
        <label>
          {t('pipework.catalog.newProfile')}
          <input
            value={name}
            data-testid="pipe-profile-name"
            placeholder={t('pipework.catalog.profileExample')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button disabled={!name.trim()} data-testid="pipe-profile-add">
          {t('pipework.catalog.addProfile')}
        </button>
      </form>
      {profiles.length > 0 && (
        <>
          <h5>{t('pipework.catalog.products')}</h5>
          <ul className="foundation-runs">
            {products.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  aria-pressed={x.id === chosen}
                  data-testid="pipe-product"
                  onClick={() => setChosen(x.id === chosen ? null : x.id)}
                >
                  <b>{x.name}</b>
                  <small>
                    {[
                      t(`pipework.family.${x.family}`),
                      x.maker,
                      x.code,
                      pipeLocalEnds(x).gaps.length > 0 && t('pipework.catalog.incomplete'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </button>
              </li>
            ))}
          </ul>
          <ProductForm
            key={current?.id ?? `new-${products.length}`}
            use={use}
            value={current ?? null}
            onDone={() => setChosen(null)}
          />
        </>
      )}
    </div>
  );
}

function blankEnds(family: PipeFamily, profileId: Id): End[] {
  const n = PIPE_FAMILIES[family] ?? 2;
  return Array.from({ length: n }, (_, i) => ({
    joint: family === 'coupling' || i > 0 ? 'socket' : 'spigot',
    profileId,
    depthMm: null,
    cut: isPipeStick(family) && i === 0,
    at: PIPE_FAMILIES[family] === null ? blankAt(i) : null,
  }));
}
const blankAt = (i: number) => ({ x: 0, y: 0, z: 0, azimuthDeg: i ? 0 : 180, riseDeg: 0 });

/** Rozepsaný výrobek se uloží najednou; u použitého je předem vidět, co se změnou posune. */
function ProductForm({
  value,
  use,
  onDone,
}: {
  value: PipeProduct | null;
  use: PipeUse;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { project: p, dispatch } = useProjectStore();
  const work = p.pipework!;
  const first = work.profiles[0]!.id;
  const [draft, setDraft] = useState<PipeProductInput & { family: PipeFamily; ends: End[] }>(() =>
    value
      ? { ...value }
      : { name: '', family: 'pipe', uses: [use], dims: {}, ends: blankEnds('pipe', first) },
  );
  const [open, setOpen] = useState(false);
  const set = (x: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...x }));
  const used = !!value && work.runs.some((r) => r.parts.some((x) => x.productId === value.id));
  const impact = useMemo(() => {
    if (!used) return null;
    try {
      return pipeProductImpact(p, draft);
    } catch {
      return null;
    }
  }, [used, p, draft]);
  const own = PIPE_FAMILIES[draft.family] === null;
  const changed = value && JSON.stringify({ ...value }) !== JSON.stringify(draft);
  const setEnd = (i: number, x: Partial<End>) =>
    set({ ends: draft.ends.map((e, k) => (k === i ? { ...e, ...x } : e)) });
  if (!value && !open)
    return (
      <Action small data-testid="pipe-product-new" onClick={() => setOpen(true)}>
        {t('pipework.catalog.newProduct')}
      </Action>
    );
  return (
    <fieldset data-testid="pipe-product-form">
      <legend>{value ? value.name : t('pipework.catalog.newProduct')}</legend>
      <div className="heat-fields">
        <TextField
          label={t('pipework.product.name')}
          value={draft.name ?? ''}
          testId="pipe-product-name"
          onCommit={(name) => set({ name: name.trim() })}
        />
        {!used && (
          <SelectField
            label={t('pipework.product.family')}
            value={draft.family}
            testId="pipe-product-family"
            options={families(use).map((f) => [f, t(`pipework.family.${f}`)])}
            onChange={(v) =>
              set({ family: v as PipeFamily, dims: {}, ends: blankEnds(v as PipeFamily, first) })
            }
          />
        )}
        {(DIMS[draft.family] ?? []).map((k) =>
          k === 'offsetMm' ? (
            <NumberField
              key={k}
              label={t(`pipework.product.${k}`)}
              value={draft.dims?.offsetMm ?? 0}
              onCommit={(offsetMm) => set({ dims: { ...draft.dims, offsetMm } })}
            />
          ) : (
            <OptionalNumberField
              key={k}
              above={0}
              label={t(`pipework.product.${k}`)}
              value={draft.dims?.[k] ?? null}
              testId={`pipe-product-${k}`}
              placeholder={t('foundation.unset')}
              onCommit={(v) => set({ dims: { ...draft.dims, [k]: v } })}
            />
          ),
        )}
        {DIMS[draft.family]?.includes('lengthMm') && (
          <SelectField
            label={t('pipework.product.lengthKind')}
            value={draft.dims?.lengthKind ?? 'total'}
            testId="pipe-product-kind"
            options={(['total', 'laid'] as const).map((k) => [k, t(`pipework.product.${k}`)])}
            onChange={(v) => set({ dims: { ...draft.dims, lengthKind: v as 'total' | 'laid' } })}
          />
        )}
        <SelectField
          label={t('pipework.product.seal')}
          value={draft.seal ?? ''}
          testId="pipe-product-seal"
          options={[
            ['', t('foundation.unset')],
            ...(['included', 'separate', 'none'] as const).map((k): [string, string] => [
              k,
              t(`pipework.product.seals.${k}`),
            ]),
          ]}
          onChange={(v) => set({ seal: (v || null) as PipeProduct['seal'] })}
        />
      </div>
      {draft.ends.map((e, i) => (
        <div key={i} className="heat-fields" data-testid="pipe-product-end">
          <SelectField
            label={t('pipework.product.end', { n: i + 1, what: endRole(draft.family, i, t) })}
            value={e.joint}
            options={(['spigot', 'socket'] as const).map((k) => [k, t(`pipework.joint.${k}`)])}
            onChange={(v) =>
              setEnd(i, { joint: v as End['joint'], cut: v === 'spigot' && !!e.cut })
            }
          />
          <SelectField
            label={t('pipework.product.profile')}
            value={e.profileId}
            testId={`pipe-end-profile-${i}`}
            options={work.profiles.map((x) => [x.id, x.name])}
            onChange={(v) => setEnd(i, { profileId: v as Id })}
          />
          {e.joint === 'socket' && (
            <OptionalNumberField
              above={0}
              label={t('pipework.product.depth')}
              value={e.depthMm ?? null}
              placeholder={t('pipework.product.byProfile')}
              onCommit={(depthMm) => setEnd(i, { depthMm })}
            />
          )}
          {own &&
            (['x', 'y', 'z', 'azimuthDeg', 'riseDeg'] as const).map((k) => (
              <NumberField
                key={k}
                label={t(`pipework.product.at.${k}`)}
                value={e.at?.[k] ?? 0}
                onCommit={(v) => setEnd(i, { at: { ...(e.at ?? blankAt(i)), [k]: v } })}
              />
            ))}
          {isPipeStick(draft.family) && e.joint === 'spigot' && (
            <label className="foundation-check">
              <input
                type="checkbox"
                checked={!!e.cut}
                onChange={(v) => setEnd(i, { cut: v.target.checked })}
              />
              {t('pipework.product.cut')}
            </label>
          )}
        </div>
      ))}
      {own && !used && (
        <div className="foundation-picks">
          <Action
            small
            onClick={() =>
              set({
                ends: [
                  ...draft.ends,
                  {
                    ...{ joint: 'socket' as const, profileId: first },
                    at: blankAt(draft.ends.length),
                  },
                ],
              })
            }
          >
            {t('pipework.product.addEnd')}
          </Action>
          {draft.ends.length > 1 && (
            <Action small onClick={() => set({ ends: draft.ends.slice(0, -1) })}>
              {t('pipework.product.removeEnd')}
            </Action>
          )}
        </div>
      )}
      <Disclosure
        reveal={false}
        testId="pipe-product-more"
        summary={t('pipework.product.documents')}
      >
        <div className="heat-fields">
          {(['maker', 'code', 'material', 'area', 'stiffness', 'source', 'version'] as const).map(
            (k) => (
              <TextField
                key={k}
                label={t(`pipework.product.${k}`)}
                value={draft[k] ?? ''}
                onCommit={(v) => set({ [k]: v.trim() })}
              />
            ),
          )}
          <OptionalNumberField
            min={1}
            label={t('pipework.product.packSize')}
            value={draft.packSize ?? null}
            placeholder={t('foundation.unset')}
            onCommit={(packSize) => set({ packSize })}
          />
        </div>
        {PIPE_USES.map((k) => (
          <label key={k} className="foundation-check">
            <input
              type="checkbox"
              checked={!!draft.uses?.includes(k)}
              onChange={(e) =>
                set({
                  uses: PIPE_USES.filter((u) =>
                    u === k ? e.target.checked : draft.uses?.includes(u),
                  ),
                })
              }
            />
            {t(`pipework.use.${k}`)}
          </label>
        ))}
      </Disclosure>
      {impact && changed && (
        <p role="status" data-testid="pipe-impact">
          {impact.blocked
            ? t('pipework.catalog.blocked', { mark: impact.blocked })
            : t('pipework.catalog.impact', {
                n: impact.parts,
                mm: fmt(impact.shiftMm),
                issues: Math.max(0, impact.issues),
              })}
        </p>
      )}
      <div className="foundation-picks">
        <Action
          small
          kind="primary"
          data-testid="pipe-product-save"
          {...(!draft.name && { reason: t('pipework.catalog.needName') })}
          {...(impact?.blocked && {
            reason: t('pipework.catalog.blocked', { mark: impact.blocked }),
          })}
          onClick={() => {
            dispatch(savePipeProduct(draft));
            if (!useProjectStore.getState().commandError) onDone();
          }}
        >
          {t(value ? 'pipework.catalog.saveProduct' : 'pipework.catalog.addProduct')}
        </Action>
        {value && !used && (
          <Action
            small
            kind="danger"
            onClick={() => {
              dispatch(removePipeProduct({ id: value.id }));
              onDone();
            }}
          >
            {t('pipework.catalog.removeProduct')}
          </Action>
        )}
        <Action
          small
          kind="quiet"
          onClick={() => {
            setOpen(false);
            onDone();
          }}
        >
          {t('pipework.cancel')}
        </Action>
      </div>
    </fieldset>
  );
}
const endRole = (family: PipeFamily, i: number, t: (k: string) => string) =>
  family === 'branch' || family === 'double'
    ? t(`pipework.role.${i < 2 ? 'through' : 'side'}`)
    : family === 'reducer'
      ? t(`pipework.role.${i ? 'narrow' : 'wide'}`)
      : t('pipework.role.end');
