import type { Id, Project } from '@ed/core';
import { legacyWallZones, wallZoneBands, zoneParams } from '@ed/electrical';
import type { RulesProfile } from '@ed/rules';
import { useTranslation } from 'react-i18next';

export const bandColors = { horizontal: '#008568', vertical: '#2464bc' };

export function installationBands(
  p: Project,
  id: Id,
  profile: RulesProfile,
  length: number,
  height: number,
) {
  const overrides = zoneParams(profile, p.rulesOverrides)
    ? p.rulesOverrides
    : { 'ZONE.WALL': legacyWallZones };
  const zones = wallZoneBands(p, id, profile, overrides);
  if (!zones) return [];
  const top = Math.min(height, p.floors[p.walls[id]!.floorId]!.clearHeightMm);
  return [
    ...zones.horizontal.map(({ zFrom, zTo }) => ({
      left: 0,
      right: length,
      bottom: Math.max(0, zFrom),
      top: Math.min(top, zTo),
      color: bandColors.horizontal,
    })),
    ...zones.vertical.map(({ sFrom, sTo }) => ({
      left: sFrom,
      right: sTo,
      bottom: 0,
      top,
      color: bandColors.vertical,
    })),
  ].filter((b) => b.top > b.bottom);
}

export function BandLegend({ project, profile }: { project: Project; profile: RulesProfile }) {
  const { t } = useTranslation();
  return (
    <div style={{ fontSize: 14, margin: '6px 0' }} data-testid="band-legend">
      <span style={{ color: bandColors.horizontal }}>▬ {t('bands.horizontal')}</span> ·{' '}
      <span style={{ color: bandColors.vertical }}>▮ {t('bands.vertical')}</span> ·{' '}
      {t(zoneParams(profile, project.rulesOverrides) ? 'bands.project' : 'bands.legacy')} ·{' '}
      {t('bands.scope')}
    </div>
  );
}
