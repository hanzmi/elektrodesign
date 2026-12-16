import type { Project } from '@ed/core';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { exportMetadataSheet } from './bom-export';

describe('metadata exportních XLSX', () => {
  it('přidá datum, profil, verzi schématu a právní poznámku', () => {
    const project = {
      name: 'Rodinný dům',
      rulesProfile: 'CZ-2026-12',
      schemaVersion: 9,
    } as Project;
    const t = ((key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key) as unknown as TFunction;

    expect(
      exportMetadataSheet(project, t, new Date('2026-12-16T12:00:00Z')),
    ).toEqual({
      name: 'bom.metadata',
      columnWidths: [100],
      rows: [
        ['project.name'],
        ['Rodinný dům'],
        ['panelDrawing.date:{"date":"16. 12. 2026"}'],
        ['panelDrawing.profile:{"profile":"CZ-2026-12"}'],
        ['panelDrawing.format:{"version":9}'],
        ['panelDrawing.legalNote'],
      ],
    });
  });
});
