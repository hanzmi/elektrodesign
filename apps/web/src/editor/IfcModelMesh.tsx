import type { IfcModel } from '@ed/core';
import { type IfcMesh, decodeIfcMesh } from '@ed/import/ifc';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { BufferAttribute, BufferGeometry, DoubleSide, type Plane } from 'three';

/** Model z přílohy projektu; null = není, nebo příloha chybí či je poškozená. */
export function useIfcMesh(bytes: Uint8Array | undefined): IfcMesh | null {
  return useMemo(() => (bytes ? decodeIfcMesh(bytes) : null), [bytes]);
}

/** Rohy umístěného modelu v osách 3D, výška nad ±0. */
export function ifcCorners(mesh: IfcMesh, at: IfcModel): [number, number, number][] {
  const a = (at.rotationDeg * Math.PI) / 180;
  return [mesh.min, mesh.max].flatMap(([x, h]) =>
    [mesh.min[2], mesh.max[2]].map((y): [number, number, number] => [
      x * Math.cos(a) - y * Math.sin(a) + at.xMm,
      h + at.zMm,
      x * Math.sin(a) + y * Math.cos(a) + at.yMm,
    ]),
  );
}

/** Model IFC ve 3D; `planes` ho ořežou na zobrazené podlaží. */
export function IfcModelMesh(props: {
  mesh: IfcMesh;
  place: IfcModel;
  floorMm: number;
  ghost: boolean;
  hidden: readonly string[];
  planes: Plane[];
}) {
  const { mesh, place } = props;
  const shapes = useMemo(
    () =>
      mesh.groups.map((g) => {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(g.positions, 3));
        geometry.setIndex(new BufferAttribute(g.indices, 1));
        return { ...g, geometry };
      }),
    [mesh],
  );
  useEffect(() => () => shapes.forEach((s) => s.geometry.dispose()), [shapes]);
  return (
    <group
      position={[place.xMm, place.zMm - props.floorMm, place.yMm]}
      rotation-y={(-place.rotationDeg * Math.PI) / 180}
    >
      {shapes
        .filter((s) => !props.hidden.includes(s.type))
        .map((s, i) => {
          const opacity = props.ghost ? Math.min(s.opacity, 0.45) : s.opacity;
          return (
            <mesh key={i} geometry={s.geometry} position={mesh.origin} raycast={() => {}}>
              <meshStandardMaterial
                color={s.color}
                flatShading
                side={DoubleSide}
                transparent={opacity < 1}
                depthWrite={opacity === 1}
                opacity={opacity}
                clippingPlanes={props.planes}
              />
            </mesh>
          );
        })}
    </group>
  );
}

/** Přepínání typů prvků modelu; neznámý typ se ukáže názvem z IFC. */
export function IfcTypes(props: {
  mesh: IfcMesh;
  hidden: readonly string[];
  onChange: (hidden: string[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="model-tools" data-testid="ifc-types">
      <span>{t('model3.ifcTypes')}</span>
      {[...new Set(props.mesh.groups.map((g) => g.type))].map((type) => (
        <label key={type}>
          <input
            type="checkbox"
            checked={!props.hidden.includes(type)}
            onChange={(e) =>
              props.onChange(
                e.target.checked ? props.hidden.filter((x) => x !== type) : [...props.hidden, type],
              )
            }
          />
          {t(`ifc.type.${type}`, { defaultValue: type })}
        </label>
      ))}
    </div>
  );
}
