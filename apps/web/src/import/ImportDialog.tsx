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
  type ImportWarning,
  type PdfPage,
  type PdfPath,
  DEFAULT_PROFILES,
  buildImportPlan,
  detectScale,
  extractPdfPage,
  forkProfile,
  groupStyles,
  isBuiltInProfile,
  knownProfiles,
  profileFromSuggestion,
  suggestStyles,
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
/** Měřítko pro návrh stylů, když se v razítku nenajde (nejčastější u půdorysů RD). */
const DEFAULT_SCALE = 50;
/** Rozměr miniatury stylu v px. */
const THUMB_W = 72;
const THUMB_H = 40;
/** Pořadí tříd v tabulce stylů: přiřazené nahoře, nejdřív ty, ze kterých vzniká návrh. */
const CLASS_ORDER: Record<ImportStyleClass, number> = {
  wall: 0,
  opening: 1,
  dimension: 2,
  hatch: 3,
  furniture: 4,
  ignore: 5,
};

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
  /** Výchozí profil, ze kterého vznikl upravovaný profil (pro návrat k původnímu). */
  const [forkedFrom, setForkedFrom] = useState<string | null>(null);
  /** Počty návrhu před poslední změnou třídy stylu (pro zobrazení rozdílu). */
  const [before, setBefore] = useState<{ walls: number; openings: number } | null>(null);
  /** Zvýší se při načtení nebo výběru profilu: jen tehdy se tabulka stylů přeřadí. */
  const [orderSeed, setOrderSeed] = useState(0);
  /** Jak profil vznikl: rozpoznaný uložený profil, nebo návrh z výkresu. */
  const [source, setSource] = useState<'known' | 'suggested'>('known');

  useEffect(() => {
    void loadProfileLibrary().then(setLibrary);
  }, []);

  // výchozí profily vždy v původní podobě, i kdyby starší verze uložila jejich úpravu
  const known = useMemo(
    () => knownProfiles(project.importProfiles, library),
    [project.importProfiles, library],
  );

  /** Vybere profil celý (načtení PDF, výběr ze seznamu, návrat k výchozímu). */
  const choose = (p: ImportProfile) => {
    setProfile(p);
    setForkedFrom(null);
    setBefore(null);
    setOrderSeed((n) => n + 1);
  };

  /** Úprava profilu; výchozí profil se nemění – první úprava z něj udělá nový profil. */
  const edit = (change: (p: ImportProfile) => ImportProfile) => {
    if (!profile) return;
    if (isBuiltInProfile(profile.id)) {
      const fork = forkProfile(profile, {
        id: crypto.randomUUID(),
        name: t('import.forkedName', { name: profile.name }),
      });
      setForkedFrom(profile.id);
      setProfile(change(fork));
    } else {
      setProfile(change(profile));
    }
  };

  /** Zapamatuje počty návrhu před změnou tříd (pro řádek s rozdílem). */
  const markBefore = () =>
    setBefore(
      proposal ? { walls: proposal.walls.walls.length, openings: proposal.openings.length } : null,
    );

  /** Jednoduchá volba: jediný styl pro stěny (či otvory); dosavadní styl té třídy se uvolní. */
  const pickClass = (cls: 'wall' | 'opening', key: string) => {
    markBefore();
    edit((p) => {
      let next = p;
      for (const r of p.styleRules) {
        if (r.class === cls && r.key !== key) next = setStyleClass(next, r.key, null);
      }
      return key ? setStyleClass(next, key, cls) : next;
    });
  };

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
      const detected = detectScale(page.texts)?.denominator ?? null;
      // neznámý výkres: styly stěn a otvorů i tloušťky se navrhnou z výkresu
      const working: ImportProfile =
        picked ??
        profileFromSuggestion(
          {
            id: crypto.randomUUID(),
            name: page.generator ?? t('import.newProfile'),
            ...(page.generator ? { generator: page.generator.split(/\s/)[0]! } : {}),
            styleRules: [],
            wallThicknessesMm: [],
          },
          suggestStyles(page, { mmPerPt: mmPerPtForScale(detected ?? DEFAULT_SCALE) }),
        );
      choose(working);
      setSource(picked ? 'known' : 'suggested');
      setScale(detected ?? working.scaleHint ?? null);
      setCrop(suggestCrop(page, working));
      setLoaded({ bytes, fileName, pages, pageIndex, page, rendered });
    } catch {
      setError(t('import.error.read'));
    } finally {
      setBusy(false);
    }
  };

  const groups = useMemo(() => (loaded ? groupStyles(loaded.page) : []), [loaded]);
  const pathsByKey = useMemo(() => {
    const m = new Map<string, PdfPath[]>();
    for (const p of loaded?.page.paths ?? []) {
      const k = styleKey(p.style);
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return m;
  }, [loaded]);
  // přeřazení jen při načtení či výběru profilu, ne při každé změně třídy (řádek by uskočil)
  const shown = useMemo(() => {
    const classOf = (key: string) => profile?.styleRules.find((r) => r.key === key)?.class;
    const rank = (key: string) => {
      const c = classOf(key);
      return c ? CLASS_ORDER[c] : 99;
    };
    return groups
      .slice(0, MAX_STYLES)
      .map((g, i) => ({ g, i }))
      .sort((a, b) => rank(a.g.key) - rank(b.g.key) || a.i - b.i)
      .map(({ g }) => g);
  }, [groups, orderSeed]);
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

              <p className="meta" data-testid="import-profile-source">
                {source === 'suggested' && !forkedFrom
                  ? t('import.sourceSuggested')
                  : t('import.sourceKnown', { name: profile.name })}
              </p>
              {(['wall', 'opening'] as const).map((cls) => {
                const current = profile.styleRules.find((r) => r.class === cls)?.key ?? '';
                return (
                  <div
                    key={cls}
                    className="import-pick"
                    onMouseEnter={() => setHoverKey(current || null)}
                    onMouseLeave={() => setHoverKey(null)}
                  >
                    <StyleThumb paths={pathsByKey.get(current) ?? []} crop={crop} />
                    <label>
                      {t(`import.pick.${cls}`)}
                      <select
                        data-testid={`import-pick-${cls}`}
                        value={current}
                        onChange={(e) => pickClass(cls, e.target.value)}
                      >
                        <option value="">{t('import.class.none')}</option>
                        {groups
                          .filter((g) => g.style.stroke)
                          .slice(0, MAX_STYLES)
                          .map((g) => (
                            <option key={g.key} value={g.key}>
                              {t('import.styleOption', {
                                width: g.style.widthPt.toFixed(2),
                                layer: g.style.layer ?? t('import.noLayer'),
                                count: g.count,
                              })}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                );
              })}
              <label>
                {t('import.thicknesses')}{' '}
                <input
                  data-testid="import-thicknesses"
                  defaultValue={profile.wallThicknessesMm.join(', ')}
                  key={profile.id}
                  onBlur={(e) => {
                    const next = e.target.value
                      .split(/[,;\s]+/)
                      .map(Number)
                      .filter((n) => n > 0);
                    if (next.join(',') === profile.wallThicknessesMm.join(',')) return;
                    edit((p) => ({ ...p, wallThicknessesMm: next }));
                  }}
                />
              </label>

              {forkedFrom && (
                <p className="meta" data-testid="import-forked">
                  {t('import.forkedNote')}{' '}
                  <button
                    data-testid="import-profile-reset"
                    onClick={() => {
                      const original = DEFAULT_PROFILES.find((p) => p.id === forkedFrom);
                      if (original) choose(original);
                    }}
                  >
                    {t('import.profileReset')}
                  </button>
                </p>
              )}
              <details className="import-advanced" data-testid="import-advanced">
                <summary>{t('import.advanced')}</summary>
                <label>
                  {t('import.profile')}{' '}
                  <select
                    value={known.some((p) => p.id === profile.id) ? profile.id : ''}
                    onChange={(e) => {
                      const p = known.find((x) => x.id === e.target.value);
                      if (p) choose(p);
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
                    onChange={(e) => {
                      const name = e.target.value;
                      edit((p) => ({ ...p, name }));
                    }}
                  />
                </label>
                <h4>{t('import.styles')}</h4>
                <table className="import-styles" data-testid="import-styles">
                  <tbody>
                    {shown.map((g) => {
                      const cls = profile.styleRules.find((r) => r.key === g.key)?.class ?? '';
                      return (
                        <tr
                          key={g.key}
                          onMouseEnter={() => setHoverKey(g.key)}
                          onMouseLeave={() => setHoverKey(null)}
                          data-key={g.key}
                        >
                          <td>
                            <StyleThumb paths={pathsByKey.get(g.key) ?? []} crop={crop} />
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
                              onChange={(e) => {
                                const c = (e.target.value || null) as ImportStyleClass | null;
                                markBefore();
                                edit((p) => setStyleClass(p, g.key, c));
                              }}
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
              </details>

              <h4>{t('import.result')}</h4>
              {proposal ? (
                <div data-testid="import-summary">
                  <p>
                    {t('import.summary', {
                      walls: proposal.walls.walls.length,
                      openings: proposal.openings.length,
                    })}
                  </p>
                  {before && (
                    <p className="meta" data-testid="import-delta">
                      {t('import.delta', {
                        walls: `${before.walls} → ${proposal.walls.walls.length}`,
                        openings: `${before.openings} → ${proposal.openings.length}`,
                      })}
                    </p>
                  )}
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

function warningText(t: TFunction, w: ImportWarning): string {
  switch (w.kind) {
    case 'codeCount':
      return t('import.warn.codeCount', { code: w.code, expected: w.expected, found: w.found });
    case 'gapWithoutCode':
      return t('import.warn.gapWithoutCode', { offset: Math.round(w.offsetMm) });
    case 'doorWithoutSwing':
      return t('import.warn.doorWithoutSwing', { code: w.code ?? t('import.noCode') });
    case 'wallsRejected': {
      const list = w.thicknessesMm.slice(0, 6).join(', ');
      return t('import.warn.wallsRejected', {
        count: w.count,
        thicknesses: w.thicknessesMm.length > 6 ? `${list}, …` : list,
      });
    }
  }
}

/** Miniatura stylu: jeho cesty ve výřezu (nebo na celém listu), přizpůsobené rámečku. */
function StyleThumb({ paths, crop }: { paths: PdfPath[]; crop: CropPt | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, THUMB_W, THUMB_H);
    const inside = (p: PdfPath) =>
      !crop ||
      p.segments.some(
        (s) => s.a.x >= crop.x0 && s.a.x <= crop.x1 && s.a.y >= crop.y0 && s.a.y <= crop.y1,
      );
    const visible = paths.filter(inside);
    if (visible.length === 0) return;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of visible)
      for (const s of p.segments)
        for (const q of [s.a, s.b]) {
          x0 = Math.min(x0, q.x);
          y0 = Math.min(y0, q.y);
          x1 = Math.max(x1, q.x);
          y1 = Math.max(y1, q.y);
        }
    // rámeček miniatury nesahá za výřez (styl se může opakovat v legendě či tabulce)
    if (crop) {
      x0 = Math.max(x0, crop.x0);
      y0 = Math.max(y0, crop.y0);
      x1 = Math.min(x1, crop.x1);
      y1 = Math.min(y1, crop.y1);
    }
    const pad = 2;
    const k = Math.min((THUMB_W - 2 * pad) / (x1 - x0 || 1), (THUMB_H - 2 * pad) / (y1 - y0 || 1));
    const ox = pad + (THUMB_W - 2 * pad - (x1 - x0) * k) / 2;
    const oy = pad + (THUMB_H - 2 * pad - (y1 - y0) * k) / 2;
    const X = (x: number) => ox + (x - x0) * k;
    const Y = (y: number) => oy + (y - y0) * k;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, THUMB_W, THUMB_H);
    ctx.clip();
    ctx.lineWidth = 0.75;
    for (const p of visible) {
      ctx.beginPath();
      for (const s of p.segments) {
        ctx.moveTo(X(s.a.x), Y(s.a.y));
        if (s.kind === 'curve')
          ctx.bezierCurveTo(X(s.c1.x), Y(s.c1.y), X(s.c2.x), Y(s.c2.y), X(s.b.x), Y(s.b.y));
        else ctx.lineTo(X(s.b.x), Y(s.b.y));
      }
      if (p.style.fill && !p.style.stroke) {
        ctx.fillStyle = p.style.fill;
        ctx.fill();
      }
      ctx.strokeStyle = p.style.stroke ?? p.style.fill ?? '#000000';
      ctx.stroke();
    }
    ctx.restore();
  }, [paths, crop]);
  return (
    <canvas ref={ref} width={THUMB_W} height={THUMB_H} className="style-thumb" aria-hidden="true" />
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
