import { describe, expect, it } from 'vitest';
import { catalogItemSchema } from './schema';

describe('catalogItemSchema', () => {
  it('přijme minimální položku a odmítne neznámou montáž', () => {
    const item = {
      code: 'X1',
      category: 'socket',
      manufacturer: 'Schneider',
      name: 'Zásuvka',
      mounting: 'wall',
      defaultHeightMm: 300,
    };
    expect(catalogItemSchema.parse(item)).toMatchObject(item);
    expect(() => catalogItemSchema.parse({ ...item, mounting: 'roof' })).toThrow();
  });
});
