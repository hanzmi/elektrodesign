import { type ModelRead, readModel } from '@ed/io';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FrontSide,
  Matrix4,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from 'three';

/** Díly modelu připravené pro grafickou kartu. Jednou pro všechny kusy téhož modelu. */
export interface ModelMesh {
  geometry: BufferGeometry;
  material: MeshStandardMaterial;
}
async function texture(image: ModelRead['images'][number], color: boolean) {
  const bitmap = await createImageBitmap(new Blob([image.bytes.slice()], { type: image.mime }));
  const t = new Texture(bitmap);
  // glTF má počátek obrázku vlevo nahoře
  t.flipY = false;
  t.wrapS = t.wrapT = RepeatWrapping;
  if (color) t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
export async function modelMeshes(data: ModelRead): Promise<ModelMesh[]> {
  const load = (i: number | null, color: boolean) =>
    i === null ? null : texture(data.images[i]!, color).catch(() => null);
  return Promise.all(
    data.parts.map(async ({ material: m, ...part }) => {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(part.positions, 3));
      geometry.setAttribute('normal', new BufferAttribute(part.normals, 3));
      if (part.uvs) geometry.setAttribute('uv', new BufferAttribute(part.uvs, 2));
      geometry.setIndex(new BufferAttribute(part.indices, 1));
      const [map, normalMap] = await Promise.all([load(m.texture, true), load(m.normal, false)]);
      const material = new MeshStandardMaterial({
        color: new Color().setRGB(m.color[0], m.color[1], m.color[2]),
        emissive: new Color().setRGB(...m.emissive),
        ...{ roughness: m.roughness, metalness: m.metalness, map, normalMap },
        side: m.doubleSided ? DoubleSide : FrontSide,
        ...(m.blend && { transparent: true, opacity: m.color[3], depthWrite: false }),
      });
      return { geometry, material };
    }),
  );
}
export function disposeMeshes(list: readonly ModelMesh[]) {
  for (const { geometry, material } of list) {
    geometry.dispose();
    material.map?.dispose();
    material.normalMap?.dispose();
    material.dispose();
  }
}
/** Uložený model; vadná příloha vrátí null a ostatní modely nechá být. */
export async function storedMeshes(bytes: Uint8Array) {
  try {
    return await modelMeshes(readModel('model.glb', bytes));
  } catch {
    return null;
  }
}
/** Matice scény v mm převedená do metrů od středu scény. */
export function sceneMatrix(matrix: readonly number[], origin: readonly number[]) {
  const m = [...matrix];
  for (let i = 0; i < 15; i++) if (i % 4 !== 3) m[i]! /= 1000;
  for (const i of [0, 1, 2]) m[12 + i]! -= origin[i]! / 1000;
  return new Matrix4().fromArray(m);
}
