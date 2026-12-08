import { DisciplineRegistry } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { electricalModule } from './module';

describe('electricalModule', () => {
  it('se registruje do jádra jako profese', () => {
    const registry = new DisciplineRegistry();
    registry.register(electricalModule);
    expect(registry.get('electrical')?.distributorKinds).toEqual(['panel']);
  });
});
