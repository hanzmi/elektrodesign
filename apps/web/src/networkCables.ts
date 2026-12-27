export const DATA_CABLE_TYPES = ['U/UTP Cat5e', 'U/UTP Cat6', 'U/FTP Cat6A', 'S/FTP Cat7'];
export const COAX_CABLE_TYPES = ['koax 75 Ω'];

import { extraProducts } from '@ed/catalog';
import type { Project } from '@ed/core';
export function cableOptions(p: Project, type: 'data' | 'coax') {
  return [
    ...(type === 'data' ? DATA_CABLE_TYPES : COAX_CABLE_TYPES),
    ...extraProducts(p).flatMap((v) => (v.catalog === 'cable' && v.type === type ? [v.name] : [])),
  ];
}
