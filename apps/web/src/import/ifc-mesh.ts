import type { IfcMesh } from '@ed/import/ifc';
import type { IfcMeshErrorCode } from '@ed/import/ifc-read';

export type IfcMeshResponse =
  | { bytes: Uint8Array<ArrayBuffer>; min: IfcMesh['min']; max: IfcMesh['max'] }
  | { error: IfcMeshErrorCode };

/** Převede IFC na model pro 3D. Worker po práci skončí, aby neblokoval paměť wasm. */
export function meshFromIfc(file: Uint8Array): Promise<IfcMeshResponse> {
  const worker = new Worker(new URL('./ifc.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<IfcMeshResponse>((resolve) => {
    worker.onmessage = (e: MessageEvent<IfcMeshResponse>) => resolve(e.data);
    worker.onerror = () => resolve({ error: 'format' });
    worker.postMessage(file);
  }).finally(() => worker.terminate());
}
