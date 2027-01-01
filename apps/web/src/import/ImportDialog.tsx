import { Button } from '@fluentui/react-components';
import { FolderOpenRegular } from '@fluentui/react-icons';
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
  type ImportProposal,
  type ImportReason,
  type ImportWarning,
  type DxfDrawing,
  type DxfUnit,
  type PdfPage,
  type PdfPath,
  DEFAULT_PROFILES,
  DXF_UNITS,
  DxfError,
  buildImportPlan,
  calibrateFromLine,
  detectScale,
  dxfDrawing,
  dxfMmPerPt,
  extractPdfPage,
  forkProfile,
  groupStyles,
  hasVectorDrawing,
  isBuiltInProfile,
  isDwg,
  isDxf,
  knownProfiles,
  profileFromSuggestion,
  suggestStyles,
  mmPerPtForScale,
  nearestVertex,
  pdfPageCount,
  pickProfile,
  proposeImport,
  scaleDenominator,
  setStyleClass,
  styleKey,
  suggestCrop,
  suggestDxfProfile,
} from '@ed/import';
import { inkMask, kernelForWallPx, otsuThreshold, strokeWidthAt, toGray } from '@ed/import/raster';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { loadProfileLibrary, saveProfileToLibrary } from '../autosave';
import { loadFonts } from '../export/panel-drawing';
import { useProjectStore, userCtx } from '../store';
import { type RenderedPage, openPdfRegionRenderer, renderPdfPage } from './pdf';
import { isPdf } from './pdf-lazy';
import { type RasterInfo, analyzeRaster, isLatestRaster } from './raster';
import { NumberInput } from '../ui/number-field';
import { Window } from '../ui/window';

/** Šířka náhledu listu v px (výška podle poměru stran; na obrazovce se přizpůsobí sloupci). */
const PREVIEW_W = 900;
/** Dosah přichycení konce měřicí čáry ke koncům čar výkresu (px náhledu). */
const SNAP_PX = 8;
/** Největší přiblížení náhledu importu. */
const MAX_ZOOM = 40;

/** Pohled náhledu: přiblížení s a posun (tx, ty) v pixelech plátna. */
interface PreviewView {
  s: number;
  tx: number;
  ty: number;
}

/** Přiblížení kolem bodu (cx, cy) plátna; obsah nesmí odjet mimo plátno. */
export function zoomPreview(
  v: PreviewView,
  factor: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
): PreviewView {
  const s = Math.min(MAX_ZOOM, Math.max(1, v.s * factor));
  const f = s / v.s;
  return clampPreview({ s, tx: cx - (cx - v.tx) * f, ty: cy - (cy - v.ty) * f }, w, h);
}

export function clampPreview(v: PreviewView, w: number, h: number): PreviewView {
  return {
    s: v.s,
    tx: Math.min(0, Math.max(w * (1 - v.s), v.tx)),
    ty: Math.min(0, Math.max(h * (1 - v.s), v.ty)),
  };
}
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

/** Úsečka v jednotkách výkresu (bod listu PDF, u obrázku pixel). */
interface Segment {
  a: { x: number; y: number };
  b: { x: number; y: number };
}

type PreviewMode = 'crop' | 'measure' | 'sample';

/** Výsledek rozpoznání obrázku: maska stěn (px obrázku), údaje a návrh (mm, s měřítkem). */
interface RasterResult {
  mask: Uint8Array;
  width: number;
  height: number;
  info: RasterInfo;
  proposal: ImportProposal | null;
}

interface Loaded {
  /** PDF: vektory pro návrh stěn; obrázek: jen podklad s kalibrovaným měřítkem. */
  kind: 'pdf' | 'image';
  /** Druh podkladu: obrázek, nebo PDF (i PDF jen s obrázkem – sken, tisk obrázku do PDF). */
  underlay: 'pdf' | 'image';
  bytes: Uint8Array;
  fileName: string;
  pages: number;
  pageIndex: number;
  page: PdfPage;
  rendered: RenderedPage;
  /** Výkres z DXF: jednotky místo měřítka a co se nenačetlo. `bytes` jsou pak PDF podkladu. */
  dxf?: DxfDrawing;
}

/**
 * Průvodce importem půdorysu z vektorového PDF (M1b): stránka, výřez, měřítko, třídění stylů
 * do tříd, náhled návrhu s varováními, import do prázdného podlaží a uložení profilu.
 */
export function ImportDialog(props: { onClose: () => void }) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const { project, floorId, batch, addAsset, setFloor, requestFit } = useProjectStore();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [library, setLibrary] = useState<ImportProfile[]>([]);
  const [profile, setProfile] = useState<ImportProfile | null>(null);
  /** mm na jednotku výkresu (bod listu PDF, u obrázku pixel). */
  const [mmPerPt, setMmPerPt] = useState<number | null>(null);
  /** Režim myši v náhledu: výřez, měřicí čára, nebo klik na vzorovou stěnu (obrázek). */
  const [mode, setMode] = useState<PreviewMode>('crop');
  const [measure, setMeasure] = useState<Segment | null>(null);
  const [realMm, setRealMm] = useState(1000);
  const [crop, setCrop] = useState<CropPt | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  /** Výchozí profil, ze kterého vznikl upravovaný profil (pro návrat k původnímu). */
  const [forkedFrom, setForkedFrom] = useState<string | null>(null);
  /** Počty návrhu před poslední změnou třídy stylu (pro zobrazení rozdílu). */
  const [before, setBefore] = useState<{ walls: number; openings: number } | null>(null);
  /** Zvýší se při načtení nebo výběru profilu: jen tehdy se tabulka stylů přeřadí. */
  const [orderSeed, setOrderSeed] = useState(0);
  /** Jak profil vznikl: rozpoznaný uložený profil, nebo návrh z výkresu. */
  const [source, setSource] = useState<'known' | 'suggested' | 'image'>('known');
  /** Rozpoznání z obrázku (M6): maska stěn, údaje a návrh (s měřítkem). */
  const [raster, setRaster] = useState<RasterResult | null>(null);
  const [rasterBusy, setRasterBusy] = useState(false);
  const [rasterError, setRasterError] = useState(false);
  /** Jádro zadané uživatelem nebo vzorovou stěnou; null = odhad z obrázku. */
  const [kernelPx, setKernelPx] = useState<number | null>(null);
  /** Skladby zadané uživatelem (Q5); null = tloušťky změřené v obrázku. */
  const [rasterThicknesses, setRasterThicknesses] = useState<number[] | null>(null);
  const [sampleMiss, setSampleMiss] = useState(false);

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

  /** Návrh stylů a tlouštěk z výkresu pro dané měřítko (tloušťky na měřítku závisí). */
  const suggestFor = (page: PdfPage, base: ImportProfile, mm: number): ImportProfile =>
    profileFromSuggestion(
      { ...base, styleRules: [], wallThicknessesMm: [] },
      suggestStyles(page, { mmPerPt: mm }),
    );

  /** Půdorys z DXF: vrstvy a jednotky jsou v souboru, podkladem bude PDF vytvořené z výkresu. */
  const openDxf = async (source: Uint8Array, fileName: string) => {
    const dxf = dxfDrawing(source);
    const [{ drawingPdf }, fonts] = await Promise.all([import('@ed/io/drawing'), loadFonts()]);
    const bytes = await drawingPdf(dxf.page, fonts.regular);
    const rendered = await renderPdfPage(bytes, 1, 2048);
    const mm = dxfMmPerPt(dxf, dxf.unit);
    const picked = pickProfile(known, groupStyles(dxf.page), dxf.page.generator);
    const working =
      picked ??
      suggestDxfProfile(
        dxf.page,
        {
          id: crypto.randomUUID(),
          name: fileName.replace(/\.dxf$/i, ''),
          generator: 'DXF',
          styleRules: [],
          wallThicknessesMm: [],
        },
        { mmPerPt: mm },
      );
    choose(working);
    setSource(picked ? 'known' : 'suggested');
    setMmPerPt(mm);
    setMode('crop');
    setMeasure(null);
    setCrop(suggestCrop(dxf.page, working));
    setLoaded({
      kind: 'pdf',
      underlay: 'pdf',
      bytes,
      fileName,
      pages: 1,
      pageIndex: 0,
      page: dxf.page,
      rendered,
      dxf,
    });
  };

  /** Nové měřítko; profil navržený z výkresu se pro něj navrhne znovu. */
  const applyScale = (mm: number | null) => {
    setMmPerPt(mm);
    if (mm && loaded?.kind === 'pdf' && profile && source === 'suggested' && !forkedFrom) {
      choose(
        loaded.dxf
          ? suggestDxfProfile(loaded.page, profile, { mmPerPt: mm })
          : suggestFor(loaded.page, profile, mm),
      );
    }
  };

  /** Jen podklad (obrázek či PDF bez vektorů): měřítko čarou, bez návrhu stěn. */
  const openRaster = (loadedRaster: Omit<Loaded, 'kind'>) => {
    choose({
      id: crypto.randomUUID(),
      name: loadedRaster.fileName,
      styleRules: [],
      wallThicknessesMm: [],
    });
    setSource('image');
    setMmPerPt(null);
    setCrop(null);
    setMeasure(null);
    setRaster(null);
    setKernelPx(null);
    setRasterThicknesses(null);
    setSampleMiss(false);
    // obrázek nemá měřítko: rovnou se nabídne měřicí čára
    setMode('measure');
    setLoaded({ kind: 'image', ...loadedRaster });
  };

  const openImage = async (bytes: Uint8Array, fileName: string) => {
    const bmp = await createImageBitmap(new Blob([bytes.slice()]));
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')?.drawImage(bmp, 0, 0);
    const page: PdfPage = {
      widthPt: bmp.width,
      heightPt: bmp.height,
      generator: null,
      paths: [],
      texts: [],
    };
    openRaster({
      underlay: 'image',
      bytes,
      fileName,
      pages: 1,
      pageIndex: 0,
      page,
      rendered: { canvas, pxPerPt: 1, widthPt: bmp.width, heightPt: bmp.height },
    });
  };

  const open = async (bytes: Uint8Array, fileName: string, pageIndex: number) => {
    setBusy(true);
    setError(null);
    try {
      if (isDxf(bytes) || isDwg(bytes)) {
        await openDxf(bytes, fileName);
        return;
      }
      if (!isPdf(bytes)) {
        await openImage(bytes, fileName);
        return;
      }
      const [pages, page, rendered] = await Promise.all([
        pdfPageCount(bytes),
        extractPdfPage(bytes, { pageIndex }),
        renderPdfPage(bytes, pageIndex + 1, 2048),
      ]);
      // sken / obrázek vytištěný do PDF: žádné čáry, jen podklad
      if (!hasVectorDrawing(page)) {
        openRaster({ underlay: 'pdf', bytes, fileName, pages, pageIndex, page, rendered });
        return;
      }
      const groups = groupStyles(page);
      const picked = pickProfile(known, groups, page.generator);
      const detected = detectScale(page.texts)?.mmPerPt ?? null;
      const hint = picked?.scaleHint ? mmPerPtForScale(picked.scaleHint) : null;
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
          suggestStyles(page, { mmPerPt: detected ?? mmPerPtForScale(DEFAULT_SCALE) }),
        );
      choose(working);
      setSource(picked ? 'known' : 'suggested');
      setMmPerPt(detected ?? hint);
      setMode((detected ?? hint) ? 'crop' : 'measure');
      setMeasure(null);
      setCrop(suggestCrop(page, working));
      setLoaded({
        kind: 'pdf',
        underlay: 'pdf',
        bytes,
        fileName,
        pages,
        pageIndex,
        page,
        rendered,
      });
    } catch (e) {
      setError(
        t(
          e instanceof DxfError
            ? `import.error.dxf.${e.code}`
            : /\.dxf$/i.test(fileName)
              ? 'import.error.dxf.format'
              : 'import.error.read',
        ),
      );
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
  const proposal = useMemo(() => {
    if (!loaded || loaded.kind !== 'pdf' || !profile || !mmPerPt) return null;
    return proposeImport(loaded.page, profile, { mmPerPt, ...(crop ? { crop } : {}) });
  }, [loaded, profile, mmPerPt, crop]);

  // obrázek: rozpoznání ve Web Workeru; bez měřítka jen náhled masky (Q6)
  const imageCanvas = loaded?.kind === 'image' ? loaded.rendered.canvas : null;
  const pxPerPt = loaded?.rendered.pxPerPt ?? 1;
  const mmPerPx = mmPerPt ? mmPerPt / pxPerPt : null;
  useEffect(() => {
    if (!imageCanvas) return;
    let alive = true;
    setRasterBusy(true);
    setRasterError(false);
    void analyzeRaster(imageCanvas, {
      mmPerPx,
      ...(kernelPx ? { kernelPx } : {}),
      ...(rasterThicknesses ? { thicknessesMm: rasterThicknesses } : {}),
    }).then((res) => {
      if (!alive || !isLatestRaster(res.id)) return;
      setRasterBusy(false);
      if ('error' in res) {
        setRasterError(true);
        setRaster(null);
        return;
      }
      setRaster({
        mask: res.mask,
        width: imageCanvas.width,
        height: imageCanvas.height,
        info: res.info,
        proposal: res.proposal,
      });
    });
    return () => {
      alive = false;
    };
  }, [imageCanvas, mmPerPx, kernelPx, rasterThicknesses]);
  const rasterProposal = raster?.proposal ?? null;
  const rasterWalls = rasterProposal?.walls.walls.length ?? 0;
  /** Návrh v souhrnu a náhledu: z PDF, nebo z obrázku. */
  const summary = loaded?.kind === 'image' ? rasterProposal : proposal;

  /** Inkoust obrázku pro klik na vzorovou stěnu (spočítá se jednou na obrázek). */
  const inkOfImage = useMemo(() => {
    if (!imageCanvas) return null;
    const ctx = imageCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const { data } = ctx.getImageData(0, 0, imageCanvas.width, imageCanvas.height);
    const gray = toGray(data, imageCanvas.width, imageCanvas.height);
    return inkMask(gray, otsuThreshold(gray));
  }, [imageCanvas]);

  /** Klik na vzorovou stěnu: tloušťka tahu v bodě → jádro pro další průchod. */
  const sampleWall = (p: { x: number; y: number }) => {
    if (!inkOfImage) return;
    const w = strokeWidthAt(inkOfImage, Math.round(p.x * pxPerPt), Math.round(p.y * pxPerPt));
    setSampleMiss(w === null);
    if (w === null) return;
    setRasterThicknesses(null);
    setKernelPx(kernelForWallPx(w));
    setMode('crop');
  };

  /** Jednotka DXF odpovídající měřítku; null = měřítko změřené čarou. */
  const dxfUnit =
    loaded?.dxf && mmPerPt
      ? (Object.keys(DXF_UNITS) as DxfUnit[]).find(
          (u) => Math.abs(dxfMmPerPt(loaded.dxf!, u) / mmPerPt - 1) < 1e-6,
        )
      : undefined;

  const floor = floorId ? project.floors[floorId] : undefined;
  const floorEmpty =
    !!floor &&
    !Object.values(project.wallNodes).some((n) => n.floorId === floor.id) &&
    !Object.values(project.rooms).some((r) => r.floorId === floor.id);

  const reasonText = (r: ImportReason) => {
    switch (r.entity) {
      case 'wall':
        if (loaded?.kind === 'image' && mmPerPx) {
          return t('import.reason.wallRaster', {
            thickness: r.thicknessMm,
            px: Math.round(r.measuredMm / mmPerPx),
          });
        }
        return r.snapped
          ? t('import.reason.wall', { thickness: r.thicknessMm, measured: r.measuredMm })
          : t('import.reason.wallMeasured', { thickness: r.thicknessMm });
      case 'opening':
        return t('import.reason.opening', {
          kind: t(`openingKind.${r.kind}`),
          code: r.code ?? t('import.noCode'),
          arc: r.arc ? t('import.reason.arc') : '',
        });
      case 'room':
        return r.number === null
          ? t('import.reason.roomUnnumbered', { area: formatM2(r.areaM2) })
          : t('import.reason.room', {
              number: r.number,
              area: formatM2(r.areaM2),
              table:
                r.tableM2 === null
                  ? ''
                  : t('import.reason.roomTable', { table: formatM2(r.tableM2) }),
            });
    }
  };

  const importImage = () => {
    if (!loaded || !mmPerPt) return;
    const targetId = (floorEmpty ? floor!.id : userCtx.ids.next()) as Id;
    const assetId = `underlay-${targetId}-${loaded.fileName}`;
    addAsset(assetId, loaded.bytes);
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
            kind: loaded.underlay,
            page: loaded.pageIndex + 1,
            crop: null,
            mmPerUnit: mmPerPt,
            rotationDeg: 0,
            offsetMm: { x: 0, y: 0 },
            opacity: 0.6,
            locked: true,
            visible: true,
          },
        }),
      ],
      t('import.undoLabelImage'),
    );
    setFloor(targetId);
    setTimeout(requestFit, 0);
    props.onClose();
  };

  /** Obrázek s rozpoznanými stěnami: podklad + návrh ke kontrole v jednom kroku zpět. */
  const importRaster = () => {
    if (!loaded || !mmPerPt || !rasterProposal) return;
    const targetId = (floorEmpty ? floor!.id : userCtx.ids.next()) as Id;
    const { payload } = buildImportPlan(rasterProposal, {
      floorId: targetId,
      originMm: { x: 0, y: 0 },
      reason: reasonText,
    });
    const assetId = `underlay-${targetId}-${loaded.fileName}`;
    addAsset(assetId, loaded.bytes);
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
            kind: loaded.underlay,
            page: loaded.pageIndex + 1,
            crop: null,
            mmPerUnit: mmPerPt,
            rotationDeg: 0,
            offsetMm: { x: 0, y: 0 },
            opacity: 0.5,
            locked: true,
            visible: true,
          },
        }),
        importPlan(payload),
      ],
      t('import.undoLabelRaster'),
    );
    setFloor(targetId);
    useProjectStore.getState().openReview(
      targetId,
      rasterProposal.warnings.map((w) => warningText(t, w)),
    );
    setTimeout(requestFit, 0);
    props.onClose();
  };

  const doImport = () => {
    if (loaded?.kind === 'image') return rasterWalls > 0 ? importRaster() : importImage();
    if (!loaded || !profile || !proposal || !mmPerPt) return;
    const origin = crop ? { x: crop.x0 * mmPerPt, y: crop.y0 * mmPerPt } : { x: 0, y: 0 };
    const targetId = (floorEmpty ? floor!.id : userCtx.ids.next()) as Id;
    const { payload } = buildImportPlan(proposal, {
      floorId: targetId,
      originMm: origin,
      reason: reasonText,
    });
    const assetId = `underlay-${targetId}-${loaded.fileName}${loaded.dxf ? '.pdf' : ''}`;
    addAsset(assetId, loaded.bytes);
    // list DXF je pomocný, jeho měřítko příštímu výkresu nic neřekne
    const saved: ImportProfile = loaded.dxf
      ? profile
      : { ...profile, scaleHint: scaleDenominator(mmPerPt) };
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
      t(loaded.dxf ? 'import.undoLabelDxf' : 'import.undoLabel'),
    );
    void saveProfileToLibrary(saved);
    setFloor(targetId);
    // návrh čeká na kontrolu: panel se otevře sám i s varováními importu
    useProjectStore.getState().openReview(
      targetId,
      proposal.warnings.map((w) => warningText(t, w, !!loaded.dxf)),
    );
    // nové podlaží se vykreslí až po přepnutí; žádost o přizpůsobení pohledu pošleme potom
    setTimeout(requestFit, 0);
    props.onClose();
  };

  return (
    <Window
      className="modal import-dialog"
      data-testid="import-dialog"
      label={t('import.title')}
      onClose={props.onClose}
      kind="draft"
      dirty={!!loaded}
      ask={t('window.discardImport')}
      closeLabel={t('window.cancel')}
      save={
        loaded
          ? {
              label: t(
                loaded.kind === 'image' && rasterWalls === 0
                  ? 'import.applyUnderlay'
                  : 'import.apply',
              ),
              run: doImport,
              closesItself: true,
              testId: 'import-apply',
              reason: (loaded.kind === 'image' ? mmPerPt : proposal?.walls.walls.length)
                ? undefined
                : t('import.needScaleAndWalls'),
            }
          : undefined
      }
    >
      <section className="import-step">
        <div className="file">
          <Button
            appearance="primary"
            icon={<FolderOpenRegular />}
            onClick={() => fileInput.current?.click()}
          >
            {t('import.chooseFile')}
          </Button>
          <span className="meta">{loaded?.fileName ?? t('import.noFile')}</span>
          <input
            ref={fileInput}
            type="file"
            hidden
            accept="application/pdf,image/png,image/jpeg,.dxf,.dwg"
            data-testid="import-file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await open(new Uint8Array(await f.arrayBuffer()), f.name, 0);
            }}
          />
        </div>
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
              proposal={summary}
              mask={raster}
              mmPerPt={mmPerPt}
              mode={mode}
              onSample={sampleWall}
              measure={measure}
              onMeasure={(m) => {
                setMeasure(m);
                // předvyplní délku podle dosavadního měřítka, ať stačí opravit číslo
                if (mmPerPt) {
                  setRealMm(Math.round(Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) * mmPerPt));
                }
              }}
            />
            <p className="meta">
              {mode === 'measure'
                ? t('import.measure.hint')
                : mode === 'sample'
                  ? t('import.raster.sampleHint')
                  : t('import.cropHint')}
            </p>
            {loaded.kind === 'pdf' && (
              <div className="row">
                <button onClick={() => setCrop(suggestCrop(loaded.page, profile))}>
                  {t('import.cropSuggest')}
                </button>
                <button onClick={() => setCrop(null)}>{t('import.cropWhole')}</button>
              </div>
            )}
          </div>

          <div className="import-side">
            <div className="import-measure">
              {loaded.dxf && (
                <label>
                  {t('import.dxf.unit')}{' '}
                  <select
                    data-testid="import-dxf-unit"
                    value={dxfUnit ?? ''}
                    onChange={(e) => applyScale(dxfMmPerPt(loaded.dxf!, e.target.value as DxfUnit))}
                  >
                    {!dxfUnit && <option value="">{t('import.dxf.measured')}</option>}
                    {(Object.keys(DXF_UNITS) as DxfUnit[]).map((u) => (
                      <option key={u} value={u}>
                        {t(`import.dxf.units.${u}`)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {loaded.dxf && <DxfNotes dxf={loaded.dxf} />}
              {loaded.underlay === 'pdf' && !loaded.dxf && (
                <label>
                  {t('import.scale')}{' '}
                  <span className="scale-input">
                    1 :{' '}
                    <NumberInput
                      live
                      label=""
                      ariaLabel={t('import.scale')}
                      above={0}
                      testId="import-scale"
                      value={mmPerPt ? scaleDenominator(mmPerPt) : null}
                      onCommit={(n) => applyScale(n ? mmPerPtForScale(n) : null)}
                    />
                  </span>
                </label>
              )}
              {loaded.underlay === 'image' && (
                <p data-testid="import-image-scale">
                  {mmPerPt
                    ? t('import.measure.imageScale', { mm: mmPerPt.toFixed(2) })
                    : t('import.measure.imageNeeds')}
                </p>
              )}
              <button
                data-testid="import-measure"
                aria-pressed={mode === 'measure'}
                onClick={() => setMode(mode === 'measure' ? 'crop' : 'measure')}
              >
                {t('import.measure.start')}
              </button>
              {measure && (
                <div className="row">
                  <label>
                    {t('import.measure.real')}{' '}
                    <NumberInput
                      live
                      required
                      label=""
                      ariaLabel={t('import.measure.real')}
                      above={0}
                      testId="import-measure-mm"
                      value={realMm}
                      onCommit={(v) => setRealMm(v ?? NaN)}
                    />
                  </label>
                  <button
                    className="primary"
                    data-testid="import-measure-apply"
                    onClick={() => {
                      const m = calibrateFromLine(measure.a, measure.b, realMm);
                      if (!m) return;
                      applyScale(m);
                      setMode('crop');
                    }}
                  >
                    {t('import.measure.apply')}
                  </button>
                </div>
              )}
              {!mmPerPt && <p className="error">{t('import.scaleMissing')}</p>}
            </div>

            {loaded.kind === 'image' && (
              <>
                <p className="meta" data-testid="import-raster-note">
                  {loaded.underlay === 'pdf' ? t('import.rasterPdf') : t('import.imageNote')}
                </p>
                <h4>{t('import.raster.title')}</h4>
                {rasterBusy && (
                  <p className="meta" data-testid="import-raster-busy">
                    {t('import.raster.busy')}
                  </p>
                )}
                {rasterError && <p className="error">{t('import.raster.error')}</p>}
                {raster && !rasterProposal && (
                  <p className="meta">{t('import.raster.needScale')}</p>
                )}
                <div className="row">
                  <label title={t('import.raster.kernelHint')}>
                    {t('import.raster.kernel')}{' '}
                    <NumberInput
                      label=""
                      ariaLabel={t('import.raster.kernel')}
                      integer
                      min={3}
                      max={60}
                      testId="import-raster-kernel"
                      value={kernelPx ?? raster?.info.kernelPx ?? null}
                      onCommit={setKernelPx}
                    />
                  </label>
                  <button
                    data-testid="import-raster-sample"
                    aria-pressed={mode === 'sample'}
                    onClick={() => setMode(mode === 'sample' ? 'crop' : 'sample')}
                  >
                    {t('import.raster.sample')}
                  </button>
                </div>
                {mode === 'sample' && <p className="meta">{t('import.raster.sampleHint')}</p>}
                {sampleMiss && <p className="error">{t('import.raster.sampleMiss')}</p>}
                {rasterProposal && (
                  <label>
                    {t('import.thicknesses')}{' '}
                    <input
                      data-testid="import-thicknesses"
                      key={raster?.info.thicknessesMm.join(',')}
                      defaultValue={raster?.info.thicknessesMm.join(', ')}
                      onBlur={(e) => {
                        const next = e.target.value
                          .split(/[,;\s]+/)
                          .map(Number)
                          .filter((n) => n > 0);
                        if (next.join(',') === raster?.info.thicknessesMm.join(',')) return;
                        setRasterThicknesses(next.length ? next : null);
                      }}
                    />
                  </label>
                )}
              </>
            )}
            {loaded.kind === 'pdf' && (
              <>
                <p className="meta" data-testid="import-profile-source">
                  {source === 'suggested' && !forkedFrom
                    ? t('import.sourceSuggested')
                    : t('import.sourceKnown', { name: profile.name })}
                </p>
                {/* v DXF mívají stěny víc vrstev, třídí se proto rovnou v tabulce */}
                {(loaded.dxf ? [] : (['wall', 'opening'] as const)).map((cls) => {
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
                <details
                  className="import-advanced"
                  data-testid="import-advanced"
                  open={loaded.dxf ? true : undefined}
                >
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
              </>
            )}

            {loaded.kind === 'pdf' && <h4>{t('import.result')}</h4>}
            {loaded.kind === 'image' && rasterProposal && rasterWalls === 0 && (
              <p className="meta" data-testid="import-raster-nowalls">
                {t('import.raster.noWalls')}
              </p>
            )}
            {loaded.kind === 'image' && rasterWalls === 0 ? null : summary ? (
              <div data-testid="import-summary">
                <p>
                  {t('import.summary', {
                    walls: summary.walls.walls.length,
                    openings: summary.openings.length,
                    rooms: summary.rooms.length,
                  })}
                </p>
                {before && (
                  <p className="meta" data-testid="import-delta">
                    {t('import.delta', {
                      walls: `${before.walls} → ${summary.walls.walls.length}`,
                      openings: `${before.openings} → ${summary.openings.length}`,
                    })}
                  </p>
                )}
                <ul className="import-warnings">
                  {summary.warnings.map((w, i) => (
                    <li key={i} data-testid={`import-warning-${w.kind}`}>
                      {warningText(t, w, !!loaded.dxf)}
                      {w.kind === 'scaleMismatch' && (
                        <>
                          {' '}
                          <button
                            data-testid="import-scale-from-dims"
                            onClick={() => applyScale(mmPerPtForScale(w.suggestedDenominator))}
                          >
                            {loaded.dxf
                              ? t('import.useDimUnits')
                              : t('import.useDimScale', {
                                  n: w.suggestedDenominator.toLocaleString('cs-CZ'),
                                })}
                          </button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="meta">{t('import.needScaleAndWalls')}</p>
            )}
            {!floorEmpty && <p className="meta">{t('import.newFloorNote')}</p>}
            <div className="row">
              {loaded.kind === 'image' && (
                <button
                  data-testid="import-apply-underlay"
                  disabled={!mmPerPt}
                  onClick={importImage}
                >
                  {t('import.applyUnderlayOnly')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </Window>
  );
}

/** Co se z DXF nenačetlo nebo je odhad; uživatel to má vědět před převzetím. */
function DxfNotes({ dxf }: { dxf: DxfDrawing }) {
  const { t } = useTranslation();
  const notes = [
    ...(dxf.unitGuessed ? [t('import.dxf.guessed')] : []),
    ...(dxf.external.length ? [t('import.dxf.external', { names: dxf.external.join(', ') })] : []),
    ...(dxf.farAway ? [t('import.dxf.farAway', { n: dxf.farAway })] : []),
    ...(dxf.unread.length
      ? [
          t('import.dxf.unread', {
            list: dxf.unread
              .slice(0, 6)
              .map((u) => `${u.type} ${u.count}×`)
              .join(', '),
          }),
        ]
      : []),
  ];
  if (notes.length === 0) return null;
  return (
    <ul className="import-warnings" data-testid="import-dxf-notes">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

/** Plocha v m² česky (desetinná čárka, dvě místa). */
const formatM2 = (m2: number) =>
  m2.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function warningText(t: TFunction, w: ImportWarning, dxf = false): string {
  switch (w.kind) {
    case 'codeCount':
      return t('import.warn.codeCount', { code: w.code, expected: w.expected, found: w.found });
    case 'gapWithoutCode':
      return t('import.warn.gapWithoutCode', { offset: Math.round(w.offsetMm) });
    case 'doorWithoutSwing':
      return t('import.warn.doorWithoutSwing', { code: w.code ?? t('import.noCode') });
    case 'scaleMismatch':
      if (dxf) return t('import.warn.scaleMismatchDxf', { count: w.matched });
      return t('import.warn.scaleMismatch', {
        suggested: w.suggestedDenominator.toLocaleString('cs-CZ'),
        current: w.currentDenominator.toLocaleString('cs-CZ'),
        count: w.matched,
      });
    case 'roomArea':
      return t('import.warn.roomArea', {
        number: w.number,
        area: formatM2(w.areaM2),
        table: formatM2(w.tableM2),
      });
    case 'roomMissing':
      return t('import.warn.roomMissing', { number: w.number, name: w.name });
    case 'roomWithoutNumber':
      return t('import.warn.roomWithoutNumber', { area: formatM2(w.areaM2) });
    case 'openCorner':
      return t('import.warn.openCorner', { gap: Math.round(w.gapMm) });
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
  proposal: ImportProposal | null;
  /** Maska stěn z obrázku (náhled rozpoznání, oranžově). */
  mask: RasterResult | null;
  mmPerPt: number | null;
  mode: PreviewMode;
  measure: Segment | null;
  onMeasure: (m: Segment) => void;
  onSample: (p: { x: number; y: number }) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<CropPt | null>(null);
  const [liveLine, setLiveLine] = useState<Segment | null>(null);
  const { t } = useTranslation();
  const { page, rendered } = props.loaded;
  const k = PREVIEW_W / page.widthPt; // px náhledu na bod
  const height = Math.round(page.heightPt * k);
  // přiblížení kolečkem, posun prostředním či pravým tlačítkem
  const [view, setView] = useState<PreviewView>({ s: 1, tx: 0, ty: 0 });
  const pan = useRef<{ x: number; y: number; v: PreviewView } | null>(null);
  useEffect(() => setView({ s: 1, tx: 0, ty: 0 }), [page]);
  // ostrý výřez PDF: po přiblížení se viditelná část vykreslí znovu v rozlišení náhledu
  // (výřez v pixelech celého náhledu; dokud se nepřekreslí, kreslí se starý na své místo)
  const { bytes, pageIndex, underlay } = props.loaded;
  const [sharp, setSharp] = useState<{
    canvas: HTMLCanvasElement;
    x: number;
    y: number;
    w: number;
    h: number;
    s: number;
  } | null>(null);
  const renderer = useRef<ReturnType<typeof openPdfRegionRenderer> | null>(null);
  useEffect(() => {
    setSharp(null);
    if (underlay !== 'pdf') return;
    const r = openPdfRegionRenderer(bytes, pageIndex + 1);
    r.catch(() => undefined);
    renderer.current = r;
    return () => {
      renderer.current = null;
      void r.then((x) => x.destroy()).catch(() => undefined);
    };
  }, [bytes, pageIndex, underlay]);
  useEffect(() => {
    const r = renderer.current;
    if (!r || view.s <= 1) return;
    let alive = true;
    const id = setTimeout(() => {
      const x = -view.tx / view.s;
      const y = -view.ty / view.s;
      const w = PREVIEW_W / view.s;
      const h = height / view.s;
      void r
        .then((pr) => pr.render({ x: x / k, y: y / k, w: w / k, h: h / k }, PREVIEW_W, height))
        .then((canvas) => {
          if (alive && canvas) setSharp({ canvas, x, y, w, h, s: view.s });
        })
        .catch(() => undefined);
    }, 120);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [view, k, height]);
  const sharpNow =
    sharp !== null &&
    view.s > 1 &&
    sharp.s === view.s &&
    Math.abs(sharp.x + view.tx / view.s) < 0.5 &&
    Math.abs(sharp.y + view.ty / view.s) < 0.5;
  const zoomBy = (factor: number, cx = PREVIEW_W / 2, cy = height / 2) =>
    setView((v) => zoomPreview(v, factor, cx, cy, PREVIEW_W, height));
  // kolečko musí jít zastavit (preventDefault), React ho registruje pasivně
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const cx = ((e.clientX - r.left) / r.width) * c.width;
      const cy = ((e.clientY - r.top) / r.height) * c.height;
      setView((v) => zoomPreview(v, e.deltaY < 0 ? 1.25 : 1 / 1.25, cx, cy, c.width, c.height));
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, []);
  /** Maska jako průsvitný obrázek (oranžové stěny), překreslí se jen s novou maskou. */
  const maskImage = useMemo(() => {
    const m = props.mask;
    if (!m) return null;
    const c = document.createElement('canvas');
    c.width = m.width;
    c.height = m.height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(m.width, m.height);
    for (let i = 0; i < m.mask.length; i++) {
      if (!m.mask[i]) continue;
      img.data[i * 4] = 255;
      img.data[i * 4 + 1] = 122;
      img.data[i * 4 + 2] = 0;
      img.data[i * 4 + 3] = 110;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }, [props.mask]);

  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    // vše se kreslí v souřadnicích celého náhledu; tloušťky čar dělí přiblížení
    const z = view.s;
    ctx.setTransform(z, 0, 0, z, view.tx, view.ty);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(rendered.canvas, 0, 0, c.width, c.height);
    if (sharp && z > 1) ctx.drawImage(sharp.canvas, sharp.x, sharp.y, sharp.w, sharp.h);
    if (maskImage) ctx.drawImage(maskImage, 0, 0, c.width, c.height);
    if (props.highlightKey) {
      ctx.strokeStyle = '#ff7a00';
      ctx.lineWidth = 2 / z;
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
      ctx.lineWidth = 2 / z;
      for (const w of proposal.walls.walls) {
        const [ax, ay] = toPx(proposal.walls.nodes[w.start]!);
        const [bx, by] = toPx(proposal.walls.nodes[w.end]!);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.strokeStyle = '#c026d3';
      ctx.lineWidth = 4 / z;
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
      ctx.lineWidth = 1.5 / z;
      ctx.setLineDash([6 / z, 4 / z]);
      ctx.strokeRect(crop.x0 * k, crop.y0 * k, (crop.x1 - crop.x0) * k, (crop.y1 - crop.y0) * k);
      ctx.setLineDash([]);
    }
    const line = liveLine ?? props.measure;
    if (line) {
      ctx.strokeStyle = '#dc2626';
      ctx.fillStyle = '#dc2626';
      ctx.lineWidth = 2 / z;
      ctx.beginPath();
      ctx.moveTo(line.a.x * k, line.a.y * k);
      ctx.lineTo(line.b.x * k, line.b.y * k);
      ctx.stroke();
      for (const q of [line.a, line.b]) {
        ctx.beginPath();
        ctx.arc(q.x * k, q.y * k, 3.5 / z, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }, [rendered, page, k, props, live, liveLine, maskImage, view, sharp]);

  /** Bod plátna v pixelech (bez přiblížení). */
  const canvasPx = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * PREVIEW_W,
      y: ((e.clientY - r.top) / r.height) * height,
    };
  };
  const toPt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = canvasPx(e);
    return { x: (c.x - view.tx) / view.s / k, y: (c.y - view.ty) / view.s / k };
  };
  /** Kolik pixelů obrazovky připadá na bod výkresu (s přiblížením). */
  const screenPerPt = (e: React.MouseEvent<HTMLCanvasElement>) =>
    (e.currentTarget.getBoundingClientRect().width / page.widthPt) * view.s;
  /** Bod měřicí čáry: přichycení ke koncům čar výkresu, se Shiftem vodorovně či svisle. */
  const measurePt = (e: React.MouseEvent<HTMLCanvasElement>, from?: { x: number; y: number }) => {
    const p = toPt(e);
    const reach = SNAP_PX / screenPerPt(e);
    if (from && e.shiftKey) {
      return Math.abs(p.x - from.x) >= Math.abs(p.y - from.y)
        ? { x: p.x, y: from.y }
        : { x: from.x, y: p.y };
    }
    return nearestVertex(page, p, reach) ?? p;
  };
  const rect = (a: { x: number; y: number }, b: { x: number; y: number }): CropPt => ({
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  });

  return (
    <>
      <canvas
        ref={ref}
        width={PREVIEW_W}
        height={height}
        data-testid="import-preview"
        className="import-canvas"
        data-mode={props.mode}
        data-zoom={view.s.toFixed(2)}
        data-sharp={sharpNow ? 'true' : 'false'}
        onContextMenu={(e) => e.preventDefault()}
        onMouseDown={(e) => {
          if (e.button === 1 || e.button === 2) {
            e.preventDefault();
            pan.current = { ...canvasPx(e), v: view };
            return;
          }
          if (e.button !== 0) return;
          if (props.mode === 'sample') return props.onSample(toPt(e));
          setDrag(props.mode === 'measure' ? measurePt(e) : toPt(e));
        }}
        onMouseMove={(e) => {
          if (pan.current) {
            const c = canvasPx(e);
            const { x, y, v } = pan.current;
            setView(
              clampPreview({ s: v.s, tx: v.tx + c.x - x, ty: v.ty + c.y - y }, PREVIEW_W, height),
            );
            return;
          }
          if (!drag) return;
          if (props.mode === 'measure') setLiveLine({ a: drag, b: measurePt(e, drag) });
          else setLive(rect(drag, toPt(e)));
        }}
        onMouseUp={(e) => {
          if (pan.current) {
            pan.current = null;
            return;
          }
          if (!drag) return;
          if (props.mode === 'measure') {
            const line = { a: drag, b: measurePt(e, drag) };
            setDrag(null);
            setLiveLine(null);
            // krátké kliknutí čáru nevytvoří
            if (Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y) * screenPerPt(e) > 5)
              props.onMeasure(line);
            return;
          }
          const c = rect(drag, toPt(e));
          setDrag(null);
          setLive(null);
          // kliknutí bez tažení výřez nemění
          if (c.x1 - c.x0 > 5 && c.y1 - c.y0 > 5) props.onCrop(c);
        }}
        onMouseLeave={() => {
          pan.current = null;
        }}
      />
      <div className="import-zoom" role="group" aria-label={t('import.zoom.label')}>
        <button type="button" data-testid="import-zoom-in" onClick={() => zoomBy(1.5)}>
          +
        </button>
        <button type="button" data-testid="import-zoom-out" onClick={() => zoomBy(1 / 1.5)}>
          −
        </button>
        <button
          type="button"
          data-testid="import-zoom-fit"
          disabled={view.s === 1}
          onClick={() => setView({ s: 1, tx: 0, ty: 0 })}
        >
          {t('import.zoom.fit')}
        </button>
        <span className="meta" data-testid="import-zoom-level">
          {Math.round(view.s * 100)} %
        </span>
        <span className="meta">{t('import.zoom.hint')}</span>
      </div>
    </>
  );
}
