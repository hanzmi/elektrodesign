import {
  type Id,
  type ImportProfile,
  type ImportStyleClass,
  IMPORT_STYLE_CLASSES,
  addFloor,
} from '@ed/core';
import { importPlan, saveImportProfile, setUnderlay } from '@ed/geometry';
import {
  type CropPt,
  type ImportReason,
  type OpeningWarning,
  type PdfPage,
  DEFAULT_PROFILES,
  buildImportPlan,
  detectScale,
  extractPdfPage,
  groupStyles,
  mmPerPtForScale,
  pdfPageCount,
  pickProfile,
  proposeImport,
  setStyleClass,
  styleKey,
  suggestCrop,
} from '@ed/import';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { loadProfileLibrary, saveProfileToLibrary } from '../autosave';
import { useProjectStore, userCtx } from '../store';
import { type RenderedPage, renderPdfPage } from './pdf';

/** Šířka náhledu listu v px (výška podle poměru stran). */
const PREVIEW_W = 640;
/** Kolik nejčastějších stylů průvodce ukáže k třídění. */
const MAX_STYLES = 40;

interface Loaded {
  bytes: Uint8Array;
  fileName: string;
  pages: number;
  pageIndex: number;
  page: PdfPage;
  rendered: RenderedPage;
}

/**
 * Průvodce importem půdorysu z vektorového PDF (M1b): stránka, výřez, měřítko, třídění stylů
 * do tříd, náhled návrhu s varováními, import do prázdného podlaží a uložení profilu.
 */
export function ImportDialog(props: { onClose: () => void }) {
  const { t } = useTranslation();
  const { project, floorId, batch, addAsset, setFloor, requestFit } = useProjectStore();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [library, setLibrary] = useState<ImportProfile[]>([]);
  const [profile, setProfile] = useState<ImportProfile | null>(null);
  const [scale, setScale] = useState<number | null>(null);
  const [crop, setCrop] = useState<CropPt | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);

  useEffect(() => {
    void loadProfileLibrary().then(setLibrary);
  }, []);

  const known = useMemo(() => {
    // pořadí: kopie v projektu, knihovna prohlížeče, výchozí profily; první výskyt id vyhrává
    const all = [...project.importProfiles, ...library, ...DEFAULT_PROFILES];
    return all.filter((p, i) => all.findIndex((q) => q.id === p.id) === i);
  }, [project.importProfiles, library]);

  const open = async (bytes: Uint8Array, fileName: string, pageIndex: number) => {
    setBusy(true);
    setError(null);
    try {
      const [pages, page, rendered] = await Promise.all([
        pdfPageCount(bytes),
        extractPdfPage(bytes, { pageIndex }),
        renderPdfPage(bytes, pageIndex + 1, 2048),
      ]);
      const groups = groupStyles(page);
      const picked = pickProfile(known, groups, page.generator);
      const working: ImportProfile = picked ?? {
        id: crypto.randomUUID(),
        name: page.generator ?? t('import.newProfile'),
        ...(page.generator ? { generator: page.generator.split(/\s/)[0]! } : {}),
        styleRules: [],
        wallThicknessesMm: [],
      };
      setProfile(working);
      setScale(detectScale(page.texts)?.denominator ?? working.scaleHint ?? null);
      setCrop(suggestCrop(page, working));
      setLoaded({ bytes, fileName, pages, pageIndex, page, rendered });
    } catch {
      setError(t('import.error.read'));
    } finally {
      setBusy(false);
    }
  };

  const groups = useMemo(() => (loaded ? groupStyles(loaded.page) : []), [loaded]);
  const mmPerPt = scale ? mmPerPtForScale(scale) : null;
  const proposal = useMemo(() => {
    if (!loaded || !profile || !mmPerPt) return null;
    return proposeImport(loaded.page, profile, { mmPerPt, ...(crop ? { crop } : {}) });
  }, [loaded, profile, mmPerPt, crop]);

  const floor = floorId ? project.floors[floorId] : undefined;
  const floorEmpty =
    !!floor &&
    !Object.values(project.wallNodes).some((n) => n.floorId === floor.id) &&
    !Object.values(project.rooms).some((r) => r.floorId === floor.id);

  const reasonText = (r: ImportReason) =>
    r.entity === 'wall'
      ? r.snapped
        ? t('import.reason.wall', { thickness: r.thicknessMm, measured: r.measuredMm })
        : t('import.reason.wallMeasured', { thickness: r.thicknessMm })
      : t('import.reason.opening', {
          kind: t(`openingKind.${r.kind}`),
          code: r.code ?? t('import.noCode'),
          arc: r.arc ? t('import.reason.arc') : '',
        });

  const doImport = () => {
    if (!loaded || !profile || !proposal || !mmPerPt) return;
    const origin = crop ? { x: crop.x0 * mmPerPt, y: crop.y0 * mmPerPt } : { x: 0, y: 0 };
    const targetId = (floorEmpty ? floor!.id : userCtx.ids.next()) as Id;
    const { payload } = buildImportPlan(proposal, {
      floorId: targetId,
      originMm: origin,
      reason: reasonText,
    });
    const assetId = `underlay-${targetId}-${loaded.fileName}`;
    addAsset(assetId, loaded.bytes);
    const saved: ImportProfile = { ...profile, ...(scale ? { scaleHint: scale } : {}) };
    batch(
      [
        ...(floorEmpty
          ? []
          : [
              addFloor({
                id: targetId,
                name: t('import.floorName', { n: project.floorOrder.length + 1 }),
                clearHeightMm: floor?.clearHeightMm ?? 2600,
              }),
            ]),
        setUnderlay({
          floorId: targetId,
          underlay: {
            assetId,
            kind: 'pdf',
            page: loaded.pageIndex + 1,
            crop: null,
            mmPerUnit: mmPerPt,
            rotationDeg: 0,
            offsetMm: { x: -origin.x, y: -origin.y },
            opacity: 0.5,
            locked: true,
            visible: true,
          },
        }),
        importPlan(payload),
        saveImportProfile({ profile: saved }),
      ],
      t('import.undoLabel'),
    );
    void saveProfileToLibrary(saved);
    setFloor(targetId);
    // nové podlaží se vykreslí až po přepnutí; žádost o přizpůsobení pohledu pošleme potom
    setTimeout(requestFit, 0);
    props.onClose();
  };

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        data-testid="import-dialog"
      >
        <header>
          <h3 id="import-title">{t('import.title')}</h3>
          <button aria-label={t('import.close')} onClick={props.onClose}>
            ×
          </button>
        </header>

        <section className="import-step">
          <label className="file">
            {t('import.chooseFile')}
            <input
              type="file"
              accept="application/pdf"
              data-testid="import-file"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) await open(new Uint8Array(await f.arrayBuffer()), f.name, 0);
              }}
            />
          </label>
          {loaded && loaded.pages > 1 && (
            <label>
              {t('import.page')}{' '}
              <select
                value={loaded.pageIndex}
                onChange={(e) => void open(loaded.bytes, loaded.fileName, Number(e.target.value))}
              >
                {Array.from({ length: loaded.pages }, (_, i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
          {busy && <p className="meta">{t('import.reading')}</p>}
          {error && <p className="error">{error}</p>}
        </section>

        {loaded && profile && (
          <div className="import-body">
            <div className="import-preview">
              <Preview
                loaded={loaded}
                crop={crop}
                onCrop={setCrop}
                highlightKey={hoverKey}
                proposal={proposal}
                mmPerPt={mmPerPt}
              />
              <p className="meta">{t('import.cropHint')}</p>
              <div className="row">
                <button onClick={() => setCrop(suggestCrop(loaded.page, profile))}>
                  {t('import.cropSuggest')}
                </button>
                <button onClick={() => setCrop(null)}>{t('import.cropWhole')}</button>
              </div>
            </div>

            <div className="import-side">
              <label>
                {t('import.scale')}{' '}
                <span className="scale-input">
                  1 :{' '}
                  <input
                    type="number"
                    min={1}
                    data-testid="import-scale"
                    value={scale ?? ''}
                    onChange={(e) =>
                      setScale(Number(e.target.value) > 0 ? Number(e.target.value) : null)
                    }
                  />
                </span>
              </label>
              {!scale && <p className="error">{t('import.scaleMissing')}</p>}

              <label>
                {t('import.profile')}{' '}
                <select
                  value={known.some((p) => p.id === profile.id) ? profile.id : ''}
                  onChange={(e) => {
                    const p = known.find((x) => x.id === e.target.value);
                    if (p) setProfile(p);
                  }}
                >
                  {!known.some((p) => p.id === profile.id) && (
                    <option value="">{profile.name}</option>
                  )}
                  {known.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('import.profileName')}{' '}
                <input
                  value={profile.name}
                  data-testid="import-profile-name"
                  onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                />
              </label>
              <label>
                {t('import.thicknesses')}{' '}
                <input
                  data-testid="import-thicknesses"
                  defaultValue={profile.wallThicknessesMm.join(', ')}
                  key={profile.id}
                  onBlur={(e) =>
                    setProfile({
                      ...profile,
                      wallThicknessesMm: e.target.value
                        .split(/[,;\s]+/)
                        .map(Number)
                        .filter((n) => n > 0),
                    })
                  }
                />
              </label>

              <h4>{t('import.styles')}</h4>
              <table className="import-styles" data-testid="import-styles">
                <tbody>
                  {groups.slice(0, MAX_STYLES).map((g) => {
                    const cls = profile.styleRules.find((r) => r.key === g.key)?.class ?? '';
                    return (
                      <tr
                        key={g.key}
                        onMouseEnter={() => setHoverKey(g.key)}
                        onMouseLeave={() => setHoverKey(null)}
                        data-key={g.key}
                      >
                        <td>
                          <StyleSwatch style={g.style} />
                        </td>
                        <td className="style-name">
                          {t('import.styleName', {
                            width: g.style.widthPt.toFixed(2),
                            layer: g.style.layer ?? t('import.noLayer'),
                          })}
                        </td>
                        <td className="num">{g.count}</td>
                        <td>
                          <select
                            aria-label={t('import.classOf', { key: g.key })}
                            value={cls}
                            onChange={(e) =>
                              setProfile(
                                setStyleClass(
                                  profile,
                                  g.key,
                                  (e.target.value || null) as ImportStyleClass | null,
                                ),
                              )
                            }
                          >
                            <option value="">{t('import.class.none')}</option>
                            {IMPORT_STYLE_CLASSES.map((c) => (
                              <option key={c} value={c}>
                                {t(`import.class.${c}`)}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <h4>{t('import.result')}</h4>
              {proposal ? (
                <div data-testid="import-summary">
                  <p>
                    {t('import.summary', {
                      walls: proposal.walls.walls.length,
                      openings: proposal.openings.length,
                    })}
                  </p>
                  <ul className="import-warnings">
                    {proposal.warnings.map((w, i) => (
                      <li key={i}>{warningText(t, w)}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="meta">{t('import.needScaleAndWalls')}</p>
              )}
              {!floorEmpty && <p className="meta">{t('import.newFloorNote')}</p>}
              <div className="row">
                <button
                  className="primary"
                  data-testid="import-apply"
                  disabled={!proposal || proposal.walls.walls.length === 0}
                  onClick={doImport}
                >
                  {t('import.apply')}
                </button>
                <button onClick={props.onClose}>{t('import.cancel')}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function warningText(t: TFunction, w: OpeningWarning): string {
  return w.kind === 'codeCount'
    ? t('import.warn.codeCount', { code: w.code, expected: w.expected, found: w.found })
    : t('import.warn.gapWithoutCode', { offset: Math.round(w.offsetMm) });
}

function StyleSwatch({ style }: { style: PdfPage['paths'][number]['style'] }) {
  const color = style.stroke ?? style.fill ?? '#000000';
  return (
    <svg width="36" height="12" aria-hidden="true">
      {style.stroke ? (
        <line
          x1="2"
          y1="6"
          x2="34"
          y2="6"
          stroke={color}
          strokeWidth={Math.max(0.5, style.widthPt * 2)}
          strokeDasharray={style.dash.length ? style.dash.join(' ') : undefined}
        />
      ) : (
        <rect x="2" y="2" width="32" height="8" fill={color} stroke="#999" strokeWidth="0.5" />
      )}
    </svg>
  );
}

/** Náhled listu s výřezem (tažením), zvýrazněným stylem a navrženými stěnami a otvory. */
function Preview(props: {
  loaded: Loaded;
  crop: CropPt | null;
  onCrop: (c: CropPt) => void;
  highlightKey: string | null;
  proposal: ReturnType<typeof proposeImport> | null;
  mmPerPt: number | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<CropPt | null>(null);
  const { page, rendered } = props.loaded;
  const k = PREVIEW_W / page.widthPt; // px náhledu na bod
  const height = Math.round(page.heightPt * k);

  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(rendered.canvas, 0, 0, c.width, c.height);
    if (props.highlightKey) {
      ctx.strokeStyle = '#ff7a00';
      ctx.lineWidth = 2;
      for (const p of page.paths) {
        if (styleKey(p.style) !== props.highlightKey) continue;
        ctx.beginPath();
        for (const s of p.segments) {
          ctx.moveTo(s.a.x * k, s.a.y * k);
          ctx.lineTo(s.b.x * k, s.b.y * k);
        }
        ctx.stroke();
      }
    }
    const { proposal, mmPerPt } = props;
    if (proposal && mmPerPt) {
      const toPx = (p: { x: number; y: number }) =>
        [(p.x / mmPerPt) * k, (p.y / mmPerPt) * k] as const;
      ctx.strokeStyle = '#12a150';
      ctx.lineWidth = 2;
      for (const w of proposal.walls.walls) {
        const [ax, ay] = toPx(proposal.walls.nodes[w.start]!);
        const [bx, by] = toPx(proposal.walls.nodes[w.end]!);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.strokeStyle = '#c026d3';
      ctx.lineWidth = 4;
      for (const o of proposal.openings) {
        const w = proposal.walls.walls[o.wall]!;
        const s = proposal.walls.nodes[w.start]!;
        const e = proposal.walls.nodes[w.end]!;
        const len = Math.hypot(e.x - s.x, e.y - s.y) || 1;
        const u = { x: (e.x - s.x) / len, y: (e.y - s.y) / len };
        const at = (d: number) => toPx({ x: s.x + u.x * d, y: s.y + u.y * d });
        const [ax, ay] = at(o.offsetMm - o.widthMm / 2);
        const [bx, by] = at(o.offsetMm + o.widthMm / 2);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    }
    const crop = live ?? props.crop;
    if (crop) {
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(crop.x0 * k, crop.y0 * k, (crop.x1 - crop.x0) * k, (crop.y1 - crop.y0) * k);
      ctx.setLineDash([]);
    }
  }, [rendered, page, k, props, live]);

  const toPt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * page.widthPt,
      y: ((e.clientY - r.top) / r.height) * page.heightPt,
    };
  };
  const rect = (a: { x: number; y: number }, b: { x: number; y: number }): CropPt => ({
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  });

  return (
    <canvas
      ref={ref}
      width={PREVIEW_W}
      height={height}
      data-testid="import-preview"
      className="import-canvas"
      onMouseDown={(e) => setDrag(toPt(e))}
      onMouseMove={(e) => drag && setLive(rect(drag, toPt(e)))}
      onMouseUp={(e) => {
        if (!drag) return;
        const c = rect(drag, toPt(e));
        setDrag(null);
        setLive(null);
        // kliknutí bez tažení výřez nemění
        if (c.x1 - c.x0 > 5 && c.y1 - c.y0 > 5) props.onCrop(c);
      }}
    />
  );
}
