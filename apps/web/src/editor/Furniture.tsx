import type { EquipmentType } from '@ed/core';
import { equipmentSizes } from '@ed/geometry';
import { Image as Picture } from 'react-konva';
import { useEffect, useState } from 'react';

const white = '#ffffff',
  porcelain = '#e4eff2',
  wood = '#edd9be',
  fabric = '#c1d6d2';
function box(x: number, y: number, w: number, h: number, r = 2, fill = white) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
}
const ring = (x: number, y: number, r: number) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="white"/>`;
const line = (d: string) => `<path d="${d}" fill="none"/>`;
const symbols: Record<EquipmentType, string> = {
  bath:
    box(1, 1, 168, 73, 11) +
    box(8, 7, 154, 61, 23, porcelain) +
    ring(142, 38, 4) +
    box(155, 34, 14, 7),
  basin:
    box(1, 1, 58, 43, 7) + box(6, 10, 48, 29, 12, porcelain) + ring(30, 23, 2) + box(28, 2, 4, 12),
  shower:
    box(1, 1, 88, 88, 4, porcelain) +
    line('M5 5L85 85M85 5L5 85') +
    ring(45, 45, 5) +
    line('M4 88H52M88 4V52'),
  kitchen:
    box(1, 1, 238, 58, 2, wood) +
    box(17, 5, 72, 50, 3) +
    box(21, 10, 36, 41, 5, porcelain) +
    ring(39, 30, 3) +
    line('M64 12V48M70 12V48M76 12V48M82 12V48') +
    box(163, 4, 61, 52, 2, '#ced4d8') +
    ring(179, 18, 8) +
    ring(208, 18, 10) +
    ring(179, 42, 10) +
    ring(208, 42, 7),
  bed:
    box(1, 1, 158, 198, 5, wood) +
    box(6, 10, 148, 185, 7) +
    box(12, 16, 64, 35, 9) +
    box(84, 16, 64, 35, 9) +
    box(5, 60, 150, 136, 6, fabric) +
    box(5, 55, 150, 24, 4, '#e6edeb') +
    line('M14 85V186H146V85'),
  sofa:
    box(1, 1, 198, 88, 12, fabric) +
    [17, 73, 129]
      .map((x) => box(x, 20, 54, 67, 7, '#e0eae7') + box(x, 4, 54, 21, 6, fabric))
      .join('') +
    box(2, 12, 15, 75, 6, fabric) +
    box(183, 12, 15, 75, 6, fabric),
  cabinet:
    box(1, 1, 118, 58, 1, wood) +
    line('M60 1V59M1 1L30 58L60 1L90 58L119 1') +
    box(23, 54, 14, 4) +
    box(83, 54, 14, 4),
  table:
    box(1, 1, 138, 78, 9, wood) +
    line('M9 16H131M9 32H131M9 48H131M9 64H131') +
    [30, 110]
      .map((x) => ring(x, 17, 12) + ring(x, 17, 8) + ring(x, 63, 12) + ring(x, 63, 8))
      .join('') +
    ring(70, 40, 9),
  chair: box(2, 4, 41, 44, 6, wood) + box(4, 1, 37, 7, 3, fabric),
  desk: box(1, 1, 138, 68, 2, wood) + box(45, 8, 50, 6, 1, '#ced4d8') + box(40, 24, 60, 20, 2),
  wallCabinet: box(1, 1, 58, 33, 1, wood) + line('M1 1L59 34M59 1L1 34'),
  fridge: box(1, 1, 58, 63, 3) + line('M1 56H59M30 12V44M16 20L44 36M44 20L16 36'),
  cooker:
    box(1, 1, 58, 58, 2, '#ced4d8') +
    ring(17, 16, 8) +
    ring(43, 16, 10) +
    ring(17, 42, 10) +
    ring(43, 42, 7),
  dishwasher:
    box(1, 1, 58, 58, 2) + line('M1 52H59') + ring(30, 26, 17) + line('M30 9V43M13 26H47'),
  washer: box(1, 1, 58, 58, 2) + ring(30, 28, 20) + ring(30, 28, 13) + line('M1 53H59'),
  toilet: box(1, 1, 36, 17, 3) + box(3, 18, 32, 37, 15, porcelain) + box(9, 24, 20, 25, 10),
};
function source(kind: EquipmentType) {
  const [w, h] = equipmentSizes[kind];
  return (
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w / 10} ${h / 10}" stroke="#516572" stroke-width="1.25" stroke-linejoin="round">${symbols[kind]}</svg>`,
    )
  );
}
const images = new Map<EquipmentType, HTMLImageElement>();
function picture(kind: EquipmentType) {
  let img = images.get(kind);
  if (!img) {
    img = new Image();
    img.src = source(kind);
    images.set(kind, img);
  }
  return img;
}
export function Thumbnail({ kind }: { kind: EquipmentType }) {
  return <img alt="" src={picture(kind).src} draggable={false} />;
}
export function Furniture({
  kind,
  w,
  h,
  turns = 0,
  mirrored = false,
}: {
  kind: EquipmentType;
  w: number;
  h: number;
  turns?: number;
  mirrored?: boolean;
}) {
  const img = picture(kind);
  const [loaded, setLoaded] = useState(img.complete ? img : null);
  useEffect(() => {
    const done = () => setLoaded(img);
    img.addEventListener('load', done);
    if (img.complete) done();
    return () => img.removeEventListener('load', done);
  }, [img]);
  const width = turns % 2 ? h : w,
    height = turns % 2 ? w : h;
  return (
    <Picture
      image={loaded === img ? img : undefined}
      listening={false}
      x={w / 2}
      y={h / 2}
      offsetX={width / 2}
      offsetY={height / 2}
      rotation={90 * turns}
      scaleX={mirrored ? -1 : 1}
      width={width}
      height={height}
    />
  );
}
