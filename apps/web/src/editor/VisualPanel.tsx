import {
  type Id,
  type Project,
  ROOM_SURFACES,
  type SurfaceTarget,
  type VisualMaterial,
  assignSurface,
  removeVisualMaterial,
  saveVisualMaterial,
  surfaceKey,
} from '@ed/core';
import { purchaseDiff } from '@ed/electrical';
import { DEFAULT_LOOKS, type VisualPatch, finishQuantities } from '@ed/geometry';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bomRow } from '../bomView';
import { formatCzk } from '../budgetView';
import { useProjectStore } from '../store';
import { NumberInput } from '../ui/number-field';

export type SurfaceDraft = Parameters<typeof assignSurface>[0];
const num = (v: number) => v.toLocaleString('cs-CZ', { maximumFractionDigits: 2 });

/** Všechny úrovně, na kterých jde vybrané ploše zadat vzhled, od nejkonkrétnější. */
function levels(patch: VisualPatch): SurfaceTarget[] {
  const out: SurfaceTarget[] = patch.target ? [patch.target] : [];
  const room = /^(?:face:.*|tile:.*):([0-9A-Z]{26})$/.exec(patch.key)?.[1] as Id | undefined;
  const surface = ROOM_SURFACES.find((s) => s === patch.type);
  if (room && surface && patch.target?.kind !== 'room')
    out.push({ kind: 'room', roomId: room, surface });
  if (patch.target && patch.target.kind !== 'type' && patch.type in DEFAULT_LOOKS)
    out.push({ kind: 'type', type: patch.type as never });
  return out;
}
function productOf(p: Project, t: SurfaceTarget): string {
  if (t.kind === 'room') {
    const f = p.rooms[t.roomId]?.finish;
    const slot = { floor: f?.floor, wall: f?.wallPaint, tile: f?.tile, ceiling: f?.ceilingPaint };
    return slot[t.surface] ?? '';
  }
  if (t.kind === 'roof') return p.roofs?.find((r) => r.id === t.roofId)?.layers[0]?.name ?? '';
  return p.visual?.surfaces.find((s) => surfaceKey(s.target) === surfaceKey(t))?.product ?? '';
}
const hasProduct = (p: Project, t: SurfaceTarget) =>
  t.kind === 'type'
    ? t.type === 'facade'
    : t.kind !== 'roof' || !!p.roofs?.find((r) => r.id === t.roofId)?.layers.length;

export function VisualPanel({
  project: p,
  next,
  patch,
  draft,
  onDraft,
  onPlan,
}: {
  project: Project;
  /** Projekt s rozpracovanou změnou. */
  next: Project;
  patch: VisualPatch | null;
  draft: SurfaceDraft | null;
  onDraft: (d: SurfaceDraft | null) => void;
  onPlan: (id: Id, kind: 'wall' | 'opening' | 'room') => void;
}) {
  const { t } = useTranslation();
  const { dispatch } = useProjectStore();
  const [at, setAt] = useState(0);
  const [editing, edit] = useState<VisualMaterial | null>(null);
  const key = patch?.key;
  useEffect(() => {
    setAt(0);
    onDraft(null);
  }, [key]);
  const options = patch ? levels(patch) : [];
  const target = options[Math.min(at, options.length - 1)];
  const own = target && p.visual?.surfaces.find((s) => surfaceKey(s.target) === surfaceKey(target));
  const materials = p.visual?.materials ?? [];
  const diff = useMemo(() => (draft ? purchaseDiff(p, next) : []), [p, next, draft]);
  const product = target ? (draft?.product ?? productOf(p, target)) : '';
  const materialId = draft?.materialId !== undefined ? draft.materialId : own?.materialId;
  const names = useMemo(
    () => [
      ...new Set(
        Object.values(p.rooms).flatMap((r) =>
          [r.finish?.floor, r.finish?.tile, r.finish?.wallPaint, r.finish?.ceilingPaint].filter(
            (x): x is string => !!x,
          ),
        ),
      ),
    ],
    [p.rooms],
  );
  const face =
    target?.kind === 'face'
      ? finishQuantities(p).faces.filter(
          (f) => f.wallId === target.wallId && f.side === target.side,
        )
      : [];
  const change = (x: Partial<SurfaceDraft>) =>
    target && onDraft({ ...(draft ?? {}), target, ...x });
  const label = (x: SurfaceTarget) =>
    x.kind === 'type'
      ? t('visual.level.type', { type: t(`visual.type.${x.type}`) })
      : x.kind === 'room'
        ? t('visual.level.room', {
            room: p.rooms[x.roomId]?.name || p.rooms[x.roomId]?.number || '',
            type: t(`visual.type.${x.surface}`),
          })
        : t(`visual.level.${x.kind}`);
  const plan = patch && patchPlan(p, patch);
  return (
    <section className="visual-card" data-testid="visual-panel">
      <h4>{t('visual.surface')}</h4>
      {!patch || !target ? (
        <p>{t(patch ? 'visual.fixed' : 'visual.pickHint')}</p>
      ) : (
        <>
          <p data-testid="visual-picked" data-key={patch.key}>
            <strong>{t(`visual.type.${patch.type as 'wall'}`)}</strong>
            {' · '}
            {patch.look.material
              ? `${patch.look.material.name} (${t(`visual.from.${patch.look.from!}`)})`
              : t('visual.default')}
            {face.length > 0 &&
              ` · ${num(face.reduce((s, f) => s + f.netM2, 0))} m² ${t('visual.net')}`}
          </p>
          <fieldset>
            <legend>{t('visual.where')}</legend>
            {options.map((x, i) => (
              <label key={surfaceKey(x)}>
                <input
                  type="radio"
                  name="visual-level"
                  data-testid={`visual-level-${x.kind}`}
                  checked={x === target || surfaceKey(x) === surfaceKey(target)}
                  onChange={() => {
                    setAt(i);
                    onDraft(null);
                  }}
                />{' '}
                {label(x)}
              </label>
            ))}
          </fieldset>
          <label>
            {t('visual.material')}{' '}
            <select
              data-testid="visual-material"
              value={materialId ?? ''}
              onChange={(e) => change({ materialId: e.target.value || null })}
            >
              <option value="">{t('visual.inherit')}</option>
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          {hasProduct(p, target) && (
            <label>
              {t('visual.product')}{' '}
              <input
                data-testid="visual-product"
                list="visual-products"
                maxLength={120}
                value={product}
                onChange={(e) => change({ product: e.target.value })}
              />
              <datalist id="visual-products">
                {names.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
          )}
          {draft && (
            <div data-testid="visual-impact" role="status">
              {diff.length ? (
                <ul>
                  {diff.map((d) => (
                    <li key={d.key}>
                      {bomRow(next, d.line, t).name}: {num(d.before?.qty ?? 0)} →{' '}
                      {num(d.after?.qty ?? 0)} {d.line.unit},{' '}
                      {d.costDeltaCents === null
                        ? t('visual.noPrice')
                        : (d.costDeltaCents > 0 ? '+' : '') + formatCzk(d.costDeltaCents)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t('visual.noImpact')}</p>
              )}
              {diff.length > 0 && <strong>{total(diff, t)}</strong>}
              <div className="row">
                <button
                  data-testid="visual-apply"
                  onClick={() => {
                    const trimmed = draft.product?.trim();
                    dispatch(
                      assignSurface({
                        ...draft,
                        ...(draft.product !== undefined && { product: trimmed || null }),
                      }),
                    );
                    onDraft(null);
                  }}
                >
                  {t('visual.apply')}
                </button>
                <button onClick={() => onDraft(null)}>{t('visual.cancel')}</button>
              </div>
            </div>
          )}
          {plan && (
            <button data-testid="visual-to-plan" onClick={() => onPlan(plan.id, plan.kind)}>
              {t('model3.toPlan')}
            </button>
          )}
        </>
      )}
      <details>
        <summary data-testid="visual-materials">
          {t('visual.materials', { n: materials.length })}
        </summary>
        <ul>
          {materials.map((m) => (
            <li key={m.id}>
              <i aria-hidden className="visual-swatch" style={{ background: m.color }} />
              <button onClick={() => edit(m)}>{m.name}</button>
              <button
                aria-label={t('visual.remove', { name: m.name })}
                onClick={() => dispatch(removeVisualMaterial({ id: m.id }))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <button
          data-testid="visual-new-material"
          onClick={() =>
            edit({
              id: crypto.randomUUID(),
              ...{ name: '', color: '#d8cfc0', roughness: 0.8, metalness: 0 },
            })
          }
        >
          {t('visual.newMaterial')}
        </button>
        {editing && <MaterialForm key={editing.id} value={editing} onClose={() => edit(null)} />}
      </details>
    </section>
  );
}
const total = (diff: ReturnType<typeof purchaseDiff>, t: ReturnType<typeof useTranslation>['t']) =>
  diff.some((d) => d.costDeltaCents === null)
    ? t('visual.totalUnknown')
    : t('visual.total', {
        sum: formatCzk(diff.reduce((s, d) => s + d.costDeltaCents!, 0)),
      });

function patchPlan(p: Project, x: VisualPatch) {
  const id = x.sourceId;
  return p.walls[id]
    ? { id, kind: 'wall' as const }
    : p.openings[id]
      ? { id, kind: 'opening' as const }
      : p.rooms[id]
        ? { id, kind: 'room' as const }
        : null;
}

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const MAX_TEXTURE = 16 * 1024 * 1024;
/** Obrázek se ukládá jednou podle obsahu a projekt na něj jen odkazuje. */
async function storeTexture(file: File) {
  const ext = EXT[file.type];
  if (!ext || file.size > MAX_TEXTURE) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    (await createImageBitmap(file)).close();
  } catch {
    return null;
  }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const assetId = `textures/${hash}.${ext}`;
  const s = useProjectStore.getState();
  if (!s.assets[assetId]) s.addAsset(assetId, bytes);
  return assetId;
}

function MaterialForm({ value, onClose }: { value: VisualMaterial; onClose: () => void }) {
  const { t } = useTranslation();
  const { dispatch } = useProjectStore();
  const [m, set] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const load = async (file: File | undefined, kind: 'texture' | 'normal') => {
    if (!file) return;
    const assetId = await storeTexture(file);
    if (!assetId) return setError(t('visual.form.badTexture'));
    setError(null);
    const origin = { assetId, name: file.name.slice(0, 200), source: '', licence: '' };
    set((old) =>
      kind === 'texture'
        ? {
            ...old,
            texture: { widthMm: 1000, heightMm: 1000, rotationDeg: 0, ...old.texture, ...origin },
          }
        : { ...old, normal: origin },
    );
  };
  return (
    <form
      className="visual-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!m.name.trim()) return setError(t('visual.form.noName'));
        dispatch(saveVisualMaterial({ ...m, name: m.name.trim() }));
        onClose();
      }}
    >
      <label>
        {t('visual.form.name')}{' '}
        <input
          data-testid="material-name"
          maxLength={200}
          value={m.name}
          onChange={(e) => set({ ...m, name: e.target.value })}
        />
      </label>
      <label>
        {t('visual.form.color')}{' '}
        <input
          type="color"
          data-testid="material-color"
          value={m.color}
          onChange={(e) => set({ ...m, color: e.target.value })}
        />
      </label>
      {(['roughness', 'metalness'] as const).map((k) => (
        <label key={k}>
          {t(`visual.form.${k}`)}{' '}
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={m[k]}
            onChange={(e) => set({ ...m, [k]: Number(e.target.value) })}
          />
        </label>
      ))}
      {(['texture', 'normal'] as const).map((kind) => (
        <fieldset key={kind}>
          <legend>{t(`visual.form.${kind}`)}</legend>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            data-testid={`material-${kind}`}
            aria-label={t(`visual.form.${kind}`)}
            onChange={(e) => void load(e.target.files?.[0], kind)}
          />
          {m[kind] && (
            <>
              <p>{m[kind].name}</p>
              {(['source', 'licence'] as const).map((k) => (
                <label key={k}>
                  {t(`visual.form.${k}`)}{' '}
                  <input
                    data-testid={`material-${kind}-${k}`}
                    maxLength={k === 'source' ? 500 : 200}
                    value={m[kind]![k]}
                    onChange={(e) => set({ ...m, [kind]: { ...m[kind]!, [k]: e.target.value } })}
                  />
                </label>
              ))}
              <button
                type="button"
                onClick={() => {
                  const rest = { ...m };
                  delete rest[kind];
                  set(rest);
                }}
              >
                {t('visual.remove', { name: m[kind].name })}
              </button>
            </>
          )}
        </fieldset>
      ))}
      {m.texture && (
        <div className="row">
          {(['widthMm', 'heightMm', 'rotationDeg'] as const).map((k) => (
            <NumberInput
              key={k}
              required
              live
              label={t(`visual.form.${k}`)}
              testId={`material-${k}`}
              min={k === 'rotationDeg' ? -360 : 1}
              max={k === 'rotationDeg' ? 360 : 50_000}
              value={m.texture![k]}
              onCommit={(v) => v !== null && set({ ...m, texture: { ...m.texture!, [k]: v } })}
            />
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button data-testid="material-save">{t('visual.form.save')}</button>
        <button type="button" onClick={onClose}>
          {t('visual.cancel')}
        </button>
      </div>
    </form>
  );
}
