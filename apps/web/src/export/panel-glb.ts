import type { Id, Project } from '@ed/core';
import { type PanelWiring, panelScene } from '@ed/electrical';
import * as THREE from 'three';
import { downloadBytes } from '../file';
import {
  COMB_COLOR,
  DEFAULT_DEVICE_COLOR,
  KIND_COLOR,
  terminalColor,
  wireColor,
} from '../editor/panel-colors';
import { safe } from './panel-drawing';

/**
 * 3D model rozvaděče jako GLB (M8d, SPEC Výstupy: „3D – GLB – rozvaděč“). Scéna se skládá ze
 * stejného popisu jako 3D pohled (`panelScene`): skříň bez dvířek, lišty, přístroje, svorky,
 * propojky a vodiče; popisky přístrojů se do GLB nepřenášejí. Jednotky glTF jsou metry.
 * Exportér glTF se načte až při exportu (three.js už má 3D pohled).
 */
export async function panelGlb(
  p: Project,
  panelId: Id,
  wiring: PanelWiring | null,
): Promise<Uint8Array> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const sc = panelScene(p, panelId, wiring);
  const root = new THREE.Group();
  root.name = p.panels[panelId]?.label ?? 'rozvadec';
  // mm → m a skříň na střed
  root.scale.setScalar(0.001);
  const { w, h, d, wall } = sc.enclosure;
  const inner = new THREE.Group();
  inner.position.set(-w / 2, -h / 2, -d / 2);
  root.add(inner);
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const material = (color: string) => {
    let m = materials.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05 });
      materials.set(color, m);
    }
    return m;
  };
  const box = (
    name: string,
    x: number,
    y: number,
    z: number,
    bw: number,
    bh: number,
    bd: number,
    color: string,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), material(color));
    mesh.name = name;
    mesh.position.set(x + bw / 2, y + bh / 2, z + bd / 2);
    inner.add(mesh);
  };
  box('skrin-zada', 0, 0, 0, w, h, wall, '#e5e7eb');
  box('skrin-levy', 0, 0, 0, wall, h, d, '#d1d5db');
  box('skrin-pravy', w - wall, 0, 0, wall, h, d, '#d1d5db');
  box('skrin-spodni', 0, 0, 0, w, wall, d, '#d1d5db');
  box('skrin-horni', 0, h - wall, 0, w, wall, d, '#d1d5db');
  for (const r of [...sc.rails, ...sc.terminalRails])
    box(`lista-${r.row}`, r.x, r.y - r.height / 2, r.z, r.length, r.height, r.depth, '#9ca3af');
  for (const dev of sc.devices)
    box(
      dev.label || dev.id,
      dev.x + 0.3,
      dev.y,
      dev.z,
      dev.w - 0.6,
      dev.h,
      dev.d,
      KIND_COLOR[dev.kind] ?? DEFAULT_DEVICE_COLOR,
    );
  sc.terminals.forEach((tm, i) =>
    box(
      `svorka-${tm.group}-${i}`,
      tm.x + 0.4,
      tm.y,
      tm.z,
      tm.w - 0.8,
      tm.h,
      tm.d,
      terminalColor(tm.conductor),
    ),
  );
  for (const b of sc.busbars) {
    box(`propojka-${b.from}`, b.x, b.y, b.z, b.w, b.h, b.d, COMB_COLOR);
    for (const q of b.teeth)
      box(`zub-${q.core}`, q.x, q.y, b.z + 2, q.w, q.h, b.d - 4, wireColor(q.core));
  }
  sc.wires.forEach((wr, i) => {
    const geo = new THREE.BufferGeometry().setFromPoints(
      wr.points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    );
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: wireColor(wr.core) }));
    line.name = `vodic-${i}`;
    inner.add(line);
  });
  const scene = new THREE.Scene();
  scene.add(root);
  const out = await new GLTFExporter().parseAsync(scene, { binary: true });
  return new Uint8Array(out as ArrayBuffer);
}

export async function exportPanelGlb(
  p: Project,
  panelId: Id,
  wiring: PanelWiring | null,
  fileBase: string,
): Promise<void> {
  downloadBytes(await panelGlb(p, panelId, wiring), `${safe(fileBase)}.glb`, 'model/gltf-binary');
}
