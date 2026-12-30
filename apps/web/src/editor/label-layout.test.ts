import type { CatalogItem } from '@ed/catalog';
import type { Device, Id } from '@ed/core';
import { expect, it } from 'vitest';
import type { DeviceView } from './DeviceLayer';
import { deviceBoxes, labelBox, labelPlace } from './label-layout';

const px = (n: number) => n * 10;
const view = (rotationDeg: number, wallId: string | null = 'w') =>
  ({
    device: { id: 'd', mounting: 'wall' } as Device,
    pose: { x: 1000, y: 2000, rotationDeg, wallId },
    heightMm: 300,
    item: { category: 'socket', symbol: 'socket' } as CatalogItem,
    size: 240,
    frame: null,
  }) as DeviceView;

it('popisek leží za značkou ve směru do místnosti na každé stěně', () => {
  const box = (rot: number) => labelBox('RP/FA24.6', labelPlace(view(rot), px));
  // značka zásuvky sahá 185 mm od líce
  const [right, down, left, up] = [0, 90, 180, 270].map(box);
  expect(right!.x - right!.width / 2).toBeGreaterThan(185);
  expect(left!.x + left!.width / 2).toBeLessThan(-185);
  expect(down!.y - down!.height / 2).toBeGreaterThan(185);
  expect(up!.y + up!.height / 2).toBeLessThan(-185);
  // u vodorovné stěny je svisle
  expect(down!.height).toBeGreaterThan(down!.width);
  expect(right!.width).toBeGreaterThan(right!.height);
});

it('volný prvek má popisek vodorovně pod značkou', () => {
  const p = labelPlace(view(0, null), px);
  expect(p).toMatchObject({ x: 0, angle: 0, anchor: 'middle' });
  expect(p.y).toBeGreaterThan(90);
});

it('výška leží vedle označení obvodu a místo zabírá jen zapnutý popisek', () => {
  const boxes = (circuits: boolean, heights: boolean) =>
    deviceBoxes([view(90)], new Map([['d' as Id, 'RP/FA1.1']]), px, { circuits, heights });
  expect(boxes(false, false)).toHaveLength(1);
  expect(boxes(true, false)).toHaveLength(2);
  const [, circuit, height] = boxes(true, true);
  expect(Math.abs(height!.x - circuit!.x)).toBeGreaterThanOrEqual(circuit!.width);
});
