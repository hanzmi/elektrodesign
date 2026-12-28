import type { Id } from '@ed/core';
import { placeAt, resolveDevice } from '@ed/geometry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../catalog';
import { loadFonts, safe } from '../export/panel-drawing';
import { downloadBytes } from '../file';
import { labelUrl } from '../siteLabels';
import { useProjectStore } from '../store';
import { Choice } from './diaryRows';
import { placeText } from './siteText';

/** Štítky s QR kódem: po načtení telefonem se otevře prvek ve výkresu. */
export function SiteLabels() {
  const { t } = useTranslation();
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const [floor, setFloor] = useState('');
  const [kind, setKind] = useState('panel');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const all = [
    ...Object.values(p.units).map((u) => ({
      id: u.id,
      floorId: u.floorId,
      group: 'unit',
      groupName: t('labels.units'),
      title: u.name || t(`services.kind.${u.kind}`),
      sub: u.name ? t(`services.kind.${u.kind}`) : '',
      at: { x: u.x, y: u.y } as { x: number; y: number } | null,
    })),
    ...Object.values(p.devices).map((d) => {
      const item = byCode.get(d.catalogCode);
      const name = item?.name ?? d.catalogCode;
      const panel = Object.values(p.panels).find((x) => x.deviceId === d.id);
      const mark = panel?.label || d.label;
      return {
        id: d.id,
        floorId: d.floorId,
        group: item?.category ?? 'other',
        groupName: item ? t(`catalog.category.${item.category}`) : t('labels.other'),
        title: mark || name,
        sub: mark ? name : '',
        at: resolveDevice(p, d)?.pose ?? null,
      };
    }),
  ];
  const groups = new Map(all.map((x) => [x.group, x.groupName]));
  const group = groups.has(kind) ? kind : '';
  const list = all.filter(
    (x) => (!group || x.group === group) && (!floor || x.floorId === (floor as Id)),
  );
  async function download() {
    setBusy(true);
    setError(false);
    try {
      const [{ labelsPdf }, fonts] = await Promise.all([import('@ed/io/report'), loadFonts()]);
      const title = `${t('labels.title')} – ${p.site?.name || p.name}`;
      const bytes = await labelsPdf(
        list.map((x) => ({
          url: labelUrl(location.origin, x.id),
          title: x.title,
          lines: [
            x.sub,
            placeText(
              p,
              { floorId: x.floorId, roomId: x.at && placeAt(p, x.floorId, x.at).roomId },
              t,
            ),
          ],
        })),
        fonts,
        { title, date: new Date() },
      );
      downloadBytes(bytes, `${safe(title)}.pdf`, 'application/pdf');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>{t('labels.help', { origin: location.origin })}</p>
      <div className="diary-line">
        <Choice<string>
          label={t('labels.kind')}
          value={group}
          options={[['', t('labels.all')], ...groups]}
          onChange={setKind}
        />
        <Choice<string>
          label={t('labels.floor')}
          value={floor}
          options={[
            ['', t('labels.allFloors')],
            ...p.floorOrder.map((id) => [id, p.floors[id]!.name] as const),
          ]}
          onChange={setFloor}
        />
      </div>
      <button className="primary" disabled={busy || !list.length} onClick={() => void download()}>
        {t('labels.download', { n: list.length })}
      </button>
      {error && <p role="alert">{t('labels.error')}</p>}
    </>
  );
}
