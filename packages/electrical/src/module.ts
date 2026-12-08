import type { DisciplineModule } from '@ed/core';

/** Profese elektro (v1). Entity obvodů, KNX a rozvaděčů přibudou v M3–M5. */
export const electricalModule: DisciplineModule = {
  id: 'electrical',
  titleKey: 'discipline.electrical',
  deviceKinds: [
    'socket',
    'switch',
    'luminaire',
    'blind',
    'windowContact',
    'knxDevice',
    'fixedOutlet',
  ],
  lineKinds: ['cable'],
  distributorKinds: ['panel'],
};
