import type { Opening } from '@ed/core';
import { updateOpening } from '@ed/geometry';
import { useTranslation } from 'react-i18next';
import { useProjectStore } from '../store';
export function PortalHeight({ opening: o }: { opening: Opening }) {
  const { t } = useTranslation();
  const dispatch = useProjectStore((s) => s.dispatch);
  const wall = useProjectStore((s) => s.project.walls[o.wallId]);
  if (o.kind !== 'liftSlide' || !o.sillMm || !wall) return null;
  return (
    <form
      className="portal-height"
      key={o.id + ':' + o.heightMm + ':' + o.sillMm}
      onSubmit={(e) => {
        e.preventDefault();
        const heightMm = Number(new FormData(e.currentTarget).get('height'));
        if (heightMm > 0 && heightMm <= wall.heightMm)
          dispatch(updateOpening({ id: o.id, sillMm: 0, heightMm }));
      }}
    >
      <span>{t('opening.raised', { code: o.code ?? '', width: o.widthMm, sill: o.sillMm })}</span>
      <label>
        {t('opening.portalHeight')}{' '}
        <input
          type="number"
          name="height"
          min="1"
          max={wall.heightMm}
          required
          defaultValue={Math.min(wall.heightMm, o.heightMm + o.sillMm)}
        />
      </label>
      <button type="submit">{t('opening.lower')}</button>
    </form>
  );
}
