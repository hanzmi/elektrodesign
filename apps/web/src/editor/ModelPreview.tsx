import { type ModelFix, type describeModel, modelPoint } from '@ed/geometry';
import type { ModelRead } from '@ed/io';
import { OrbitControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Matrix4 } from 'three';
import { type ModelMesh, disposeMeshes, modelMeshes } from './model-three';

/** Náhled skutečného měřítka: obálka, bod vložení a předek (šipka) na metrové mřížce. */
export default function ModelPreview({
  data,
  fix,
  shape,
  anchor,
}: {
  data: ModelRead;
  fix: ModelFix;
  shape: ReturnType<typeof describeModel>;
  anchor: { x: number; y: number; z: number };
}) {
  const { t } = useTranslation();
  const [meshes, setMeshes] = useState<ModelMesh[]>([]);
  useEffect(() => {
    let live: ModelMesh[] | null = null;
    let closed = false;
    void modelMeshes(data).then((m) => {
      if (closed) disposeMeshes(m);
      else setMeshes((live = m));
    });
    return () => {
      closed = true;
      if (live) disposeMeshes(live);
    };
  }, [data]);
  const [w, h, d] = [shape.widthMm / 1000, shape.heightMm / 1000, shape.depthMm / 1000];
  const { mmPerUnit, up, turns } = fix;
  const matrix = useMemo(() => {
    const c = shape.cornerMm;
    const at = (v: [number, number, number]) => {
      const q = modelPoint(v, { mmPerUnit, up, turns });
      return [(q.x - c.x) / 1000, (q.z - c.z) / 1000, (q.y - c.y) / 1000] as const;
    };
    const o = at([0, 0, 0]);
    const [x, y, z] = (
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ] as [number, number, number][]
    ).map((v) => at(v).map((n, i) => n - o[i]!));
    return new Matrix4().fromArray([...x!, 0, ...y!, 0, ...z!, 0, ...o, 1]);
  }, [mmPerUnit, up, turns, shape.cornerMm.x, shape.cornerMm.y, shape.cornerMm.z]);
  const r = Math.max(0.05, Math.hypot(w, h, d));
  return (
    <div className="model-preview" role="img" aria-label={t('models.preview')}>
      <Canvas
        key={`${w}:${h}:${d}`}
        frameloop="demand"
        camera={{
          position: [w / 2 + r * 0.9, r, d + r * 1.1],
          fov: 40,
          near: r / 100,
          far: r * 50,
        }}
        fallback={<p role="alert">{t('visual.noGpu')}</p>}
      >
        <hemisphereLight intensity={2.2} groundColor="#b8b0a4" />
        <directionalLight position={[r, r * 2, r * 1.5]} intensity={2} />
        {meshes.map((m, i) => (
          <mesh
            key={i}
            geometry={m.geometry}
            material={m.material}
            matrixAutoUpdate={false}
            matrix={matrix}
            dispose={null}
          />
        ))}
        <mesh position={[w / 2, h / 2, d / 2]}>
          <boxGeometry args={[w, h, d]} />
          <meshBasicMaterial wireframe color="#087fc2" />
        </mesh>
        <mesh position={[anchor.x / 1000, anchor.z / 1000, anchor.y / 1000]}>
          <sphereGeometry args={[r / 40, 12, 8]} />
          <meshBasicMaterial color="#e5484d" depthTest={false} />
        </mesh>
        <mesh position={[w / 2, 0, d + r / 8]} rotation-x={Math.PI / 2}>
          <coneGeometry args={[r / 24, r / 8, 12]} />
          <meshBasicMaterial color="#00806f" />
        </mesh>
        <gridHelper args={[Math.max(2, Math.ceil(r) * 2), Math.max(2, Math.ceil(r) * 2)]} />
        <OrbitControls makeDefault enableDamping={false} target={[w / 2, h / 2, d / 2]} />
      </Canvas>
      <small>{t('models.previewNote')}</small>
    </div>
  );
}
