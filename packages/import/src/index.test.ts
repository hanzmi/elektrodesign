import { describe, expect, it } from 'vitest';
import { isSupportedImport } from './index';

describe('isSupportedImport', () => {
  it('pozná podporované typy', () => {
    expect(isSupportedImport('application/pdf')).toBe(true);
    expect(isSupportedImport('image/vnd.dwg')).toBe(false);
  });
});
