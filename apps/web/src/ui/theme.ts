import { type BrandVariants, type Theme, createLightTheme } from '@fluentui/react-components';

/** Tyrkysová řada: 80 je barva odkazů a obrysů, 110 značková. */
const brand: BrandVariants = {
  10: '#001512',
  20: '#00231f',
  30: '#00342e',
  40: '#00443d',
  50: '#00524a',
  60: '#005f56',
  70: '#006b60',
  80: '#00786d',
  90: '#008c7f',
  100: '#00a292',
  110: '#00b8a6',
  120: '#2cc9b9',
  130: '#66d8cc',
  140: '#94e4db',
  150: '#c4f1ec',
  160: '#e3f7f5',
};
const base = createLightTheme(brand);

/**
 * Motiv Fluent shodný s proměnnými v tokens.css (hlídá tokens.test.ts). Na tyrkysové je
 * petrolejový text, bílá na ni nemá dost kontrastu. Barvy výkresu a médií sem nepatří.
 */
export const theme: Theme = {
  ...base,
  colorBrandBackground: '#00b8a6',
  colorBrandBackgroundHover: '#2cc9b9',
  colorBrandBackgroundPressed: '#00a898',
  colorBrandBackgroundSelected: '#00b8a6',
  colorNeutralForegroundOnBrand: '#082d3b',
  colorBrandBackground2: '#e3f7f5',
  colorBrandForeground1: '#00786d',
  colorBrandForeground2: '#00695f',
  colorBrandStroke1: '#00786d',
  colorCompoundBrandForeground1: '#00786d',
  colorCompoundBrandStroke: '#00786d',
  colorCompoundBrandBackground: '#00786d',
  colorNeutralForeground1: '#082d3b',
  colorNeutralForeground2: '#2b4754',
  colorNeutralForeground3: '#4d636f',
  colorNeutralBackground2: '#f4f7f9',
  colorNeutralBackground3: '#f4f7f9',
  colorNeutralStroke1: '#c5d1d8',
  colorNeutralStroke2: '#dbe3e8',
  colorNeutralStrokeAccessible: '#4d636f',
};
