import { expect, it } from 'vitest';
import { textMatcher } from './search';

it('najde s diakritikou i bez ní, podle kódu, výrobce a slov v jiném pořadí', () => {
  const fields = ['Zásuvka 230 V dvojnásobná', 'GEN-ZAS-2', 'Schneider Electric', null, undefined];
  for (const q of [
    'zásuvka',
    'ZASUVKA 230v',
    '230 v dvojnasobna',
    'gen-zas-2',
    'schneider zas',
    '',
  ])
    expect(textMatcher(q)(fields), q).toBe(true);
  for (const q of ['zásuvka 400 V', 'xyz', 'null']) expect(textMatcher(q)(fields), q).toBe(false);
});

it('najde i jiný tvar slova a wifi psané bez pomlčky', () => {
  expect(textMatcher('nabídka')(['Cenové nabídky'])).toBe(true);
  expect(textMatcher('proudový chránič')(['Proudové chrániče'])).toBe(true);
  expect(textMatcher('wifi')(['Wi-Fi přístupový bod'])).toBe(true);
  expect(textMatcher('Wi-Fi')(['síť wifi'])).toBe(true);
  // krátká slova a označení se neořezávají
  expect(textMatcher('fa01a')(['FA01'])).toBe(false);
  expect(textMatcher('okno')(['okna'])).toBe(false);
});
