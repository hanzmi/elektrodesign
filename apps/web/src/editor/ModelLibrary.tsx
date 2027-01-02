import {
  type EquipmentType,
  type Project,
  type VisualModel,
  modelUsers,
  removeVisualModel,
  saveVisualModel,
} from '@ed/core';
import {
  MODEL_ANCHORS,
  type ModelFix,
  describeModel,
  equipmentRoomId,
  equipmentSizes,
  modelAnchor,
} from '@ed/geometry';
import { MODEL_LIMITS, ModelError, type ModelRead, readModel, writeGlb } from '@ed/io';
import { Suspense, lazy, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type OwnModel, forgetModel, keepModel, ownModels, sha256 } from '../modelStore';
import { useProjectStore } from '../store';
import './models.css';

const ModelPreview = lazy(() => import('./ModelPreview'));
const UNITS = { m: 1000, cm: 10, mm: 1, in: 25.4 } as const;
type Unit = keyof typeof UNITS;

interface Loaded {
  name: string;
  data: ModelRead;
  /** Samostatný soubor bez odkazů ven. */
  bytes: Uint8Array;
}
async function read(list: FileList): Promise<Loaded> {
  const files = [...list];
  if (files.reduce((s, f) => s + f.size, 0) > MODEL_LIMITS.unpackedBytes)
    throw new ModelError('Vybrané soubory jsou příliš velké.');
  const main = files.filter((f) => /\.(glb|gltf|zip)$/i.test(f.name));
  if (main.length !== 1) throw new ModelError('Vyberte jeden model a případně jeho přílohy.');
  const bytes = async (f: File) => new Uint8Array(await f.arrayBuffer());
  const rest = await Promise.all(
    files.filter((f) => f !== main[0]).map(async (f) => [f.name, await bytes(f)] as const),
  );
  const data = readModel(main[0]!.name, await bytes(main[0]!), Object.fromEntries(rest));
  return { name: main[0]!.name.replace(/\.\w+$/, ''), data, bytes: writeGlb(data) };
}
const mm = (n: number) => Math.round(n).toLocaleString('cs-CZ');
const size = (m: Pick<VisualModel, 'widthMm' | 'depthMm' | 'heightMm'>) =>
  `${mm(m.widthMm)} × ${mm(m.depthMm)} × ${mm(m.heightMm)} mm`;

/** Modely stavby, osobní knihovna a nahrání nového souboru. */
export function ModelLibrary() {
  const { t } = useTranslation();
  const project = useProjectStore((s) => s.project);
  const assets = useProjectStore((s) => s.assets);
  const [own, setOwn] = useState<OwnModel[]>([]);
  const [file, setFile] = useState<{ loaded: Loaded; replace: VisualModel | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // druh určuje značku v půdorysu, zóny a výkaz; z modelu ho poznat nejde
  const [kind, setKind] = useState<EquipmentType>('chair');
  const reload = () => void ownModels().then(setOwn, () => setOwn([]));
  useEffect(reload, []);
  const models = project.visual?.models ?? [];
  const pick = async (list: FileList | null, replace: VisualModel | null) => {
    if (!list?.length) return;
    setBusy(true);
    setError(null);
    try {
      setFile({ loaded: await read(list), replace });
    } catch (e) {
      setError(e instanceof ModelError ? e.message : t('models.failed'));
    }
    setBusy(false);
  };
  const upload = (replace: VisualModel | null) => (
    <label className="model-upload">
      {t(replace ? 'models.replace' : 'models.add')}{' '}
      <input
        type="file"
        multiple
        accept=".glb,.gltf,.zip,.bin,.png,.jpg,.jpeg,.webp"
        data-testid={replace ? 'model-replace' : 'model-file'}
        disabled={busy}
        onChange={(e) => {
          void pick(e.target.files, replace);
          e.target.value = '';
        }}
      />
    </label>
  );
  const library = own.filter((o) => !models.some((m) => m.assetId === o.assetId));
  return (
    <details className="models" data-testid="models">
      <summary>{t('models.title', { n: models.length })}</summary>
      <p className="hint">{t('models.hint')}</p>
      {upload(null)}
      {busy && <p role="status">{t('models.reading')}</p>}
      {error && <p role="alert">{error}</p>}
      {file && (
        <ModelForm
          key={file.loaded.name + (file.replace?.id ?? '')}
          {...file}
          project={project}
          onClose={() => {
            setFile(null);
            reload();
          }}
        />
      )}
      {models.length > 0 && <h4>{t('models.inProject')}</h4>}
      <ul>
        {models.map((m) => {
          const users = modelUsers(project, m.id);
          return (
            <li key={m.id} data-testid="model-row">
              <b>{m.name}</b>
              <small>
                {size(m)} · {t('models.uses', { count: users.length })}
                {m.licence && ` · ${m.licence}`}
              </small>
              {!assets[m.assetId] && <p role="status">{t('models.noFile')}</p>}
              {!m.shareable && <p>{t('models.private')}</p>}
              {m.missing.length > 0 && <p>{t('models.missing', { list: m.missing.join(', ') })}</p>}
              <div className="row">
                <label>
                  {t('models.as')}{' '}
                  <select
                    data-testid="model-kind"
                    value={kind}
                    onChange={(e) => setKind(e.target.value as EquipmentType)}
                  >
                    {(Object.keys(equipmentSizes) as EquipmentType[]).map((k) => (
                      <option key={k} value={k}>
                        {t('equipment.' + k)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  data-testid="model-place"
                  onClick={() =>
                    useProjectStore.setState({
                      ...{ placingModel: m.id, placingEquipment: true, equipmentKind: kind },
                    })
                  }
                >
                  {t('models.place')}
                </button>
                {upload(m)}
                <button
                  onClick={() =>
                    useProjectStore.getState().dispatch(removeVisualModel({ id: m.id }))
                  }
                >
                  {t('models.remove')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {library.length > 0 && <h4>{t('models.own')}</h4>}
      <ul>
        {library.map((o) => (
          <li key={o.assetId} data-testid="model-own">
            <b>{o.model.name}</b>
            <small>{size(o.model)}</small>
            <div className="row">
              <button
                onClick={() => {
                  const s = useProjectStore.getState();
                  s.addAsset(o.assetId, o.bytes);
                  s.dispatch(saveVisualModel({ ...o.model, id: crypto.randomUUID() }));
                }}
              >
                {t('models.use')}
              </button>
              <button onClick={() => void forgetModel(o.assetId).then(reload)}>
                {t('models.forget')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ModelForm({
  loaded,
  replace,
  project: p,
  onClose,
}: {
  loaded: Loaded;
  replace: VisualModel | null;
  project: Project;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data, bytes } = loaded;
  const [form, set] = useState({
    name: replace?.name ?? loaded.name,
    source: replace?.source ?? '',
    licence: replace?.licence ?? '',
    shareable: replace?.shareable ?? false,
    unit: 'm' as Unit,
    up: 'y' as ModelFix['up'],
    turns: replace?.turns ?? 0,
    anchor: 'centre' as (typeof MODEL_ANCHORS)[number],
  });
  const [error, setError] = useState<string | null>(null);
  const fix = { mmPerUnit: UNITS[form.unit], up: form.up, turns: form.turns };
  const shape = describeModel(data.parts, fix);
  const anchorMm = modelAnchor(form.anchor, shape);
  const users = replace ? modelUsers(p, replace.id) : [];
  const save = async () => {
    if (!form.name.trim()) return setError(t('models.noName'));
    const assetId = `models/${await sha256(bytes)}.glb`;
    const model: VisualModel = {
      id: replace?.id ?? crypto.randomUUID(),
      ...{ name: form.name.trim(), source: form.source, licence: form.licence },
      ...{ shareable: form.shareable, assetId, anchorMm, ...fix, ...shape },
      ...{ triangles: data.triangles, missing: data.missing.slice(0, 200) },
    };
    try {
      await keepModel(model, bytes);
    } catch {
      // plné úložiště: model zůstane v otevřené stavbě, do souboru se ale uloží jen sdílitelný
      if (!form.shareable) return setError(t('models.noSpace'));
    }
    const s = useProjectStore.getState();
    if (!s.assets[assetId]) s.addAsset(assetId, bytes);
    s.dispatch(saveVisualModel(model));
    if (!useProjectStore.getState().commandError) onClose();
  };
  return (
    <form
      className="model-form"
      data-testid="model-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Suspense fallback={<p role="status">{t('models.reading')}</p>}>
        <ModelPreview data={data} fix={fix} shape={shape} anchor={anchorMm} />
      </Suspense>
      <p data-testid="model-size">
        {size(shape)} · {t('models.triangles', { n: data.triangles.toLocaleString('cs-CZ') })}
      </p>
      {data.missing.length > 0 && (
        <p role="status" data-testid="model-missing">
          {t('models.missing', { list: data.missing.join(', ') })}
        </p>
      )}
      {data.notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
      <label>
        {t('models.unit')}{' '}
        <select
          data-testid="model-unit"
          value={form.unit}
          onChange={(e) => set({ ...form, unit: e.target.value as Unit })}
        >
          {Object.keys(UNITS).map((u) => (
            <option key={u} value={u}>
              {t(`models.units.${u}`)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('models.up')}{' '}
        <select
          data-testid="model-up"
          value={form.up}
          onChange={(e) => set({ ...form, up: e.target.value as 'y' | 'z' })}
        >
          <option value="y">Y</option>
          <option value="z">Z</option>
        </select>
      </label>
      <button
        type="button"
        data-testid="model-turn"
        onClick={() => set({ ...form, turns: (form.turns + 1) % 4 })}
      >
        {t('models.turn', { deg: form.turns * 90 })}
      </button>
      <label>
        {t('models.anchor')}{' '}
        <select
          data-testid="model-anchor"
          value={form.anchor}
          onChange={(e) => set({ ...form, anchor: e.target.value as typeof form.anchor })}
        >
          {MODEL_ANCHORS.map((a) => (
            <option key={a} value={a}>
              {t(`models.anchors.${a}`)}
            </option>
          ))}
        </select>
      </label>
      {(['name', 'source', 'licence'] as const).map((k) => (
        <label key={k}>
          {t(`models.${k}`)}{' '}
          <input
            data-testid={`model-${k}`}
            maxLength={k === 'source' ? 500 : 200}
            value={form[k]}
            onChange={(e) => set({ ...form, [k]: e.target.value })}
          />
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          data-testid="model-shareable"
          checked={form.shareable}
          onChange={(e) => set({ ...form, shareable: e.target.checked })}
        />
        {t('models.shareable')}
      </label>
      {replace && (
        <div data-testid="model-affected">
          <b>{t('models.affected', { count: users.length })}</b>
          <p>
            {size(replace)} → {size(shape)}
          </p>
          <ul>
            {users.map((e) => {
              const room = equipmentRoomId(p, e);
              return (
                <li key={e.id}>
                  {e.name ?? t('equipment.' + e.kind)} · {p.floors[e.floorId]?.name}
                  {room && ` · ${p.rooms[room]!.name || p.rooms[room]!.number}`}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button className="primary" data-testid="model-save">
          {t(replace ? 'models.confirmReplace' : 'models.save')}
        </button>
        <button type="button" onClick={onClose}>
          {t('visual.cancel')}
        </button>
      </div>
    </form>
  );
}
