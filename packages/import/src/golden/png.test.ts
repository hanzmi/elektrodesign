import { describe, expect, it } from 'vitest';
import { flatImage } from '../raster/synthetic';
import { decodePngGray, writePngGray } from './png';

describe('PNG pro testy', () => {
  it('zápis a čtení šedotónu tam a zpět', () => {
    const img = flatImage();
    const back = decodePngGray(writePngGray(img));
    expect([back.width, back.height]).toEqual([img.width, img.height]);
    expect(Buffer.from(back.data).equals(Buffer.from(img.data))).toBe(true);
  });
});
