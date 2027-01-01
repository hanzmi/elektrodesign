/// <reference lib="webworker" />
import { encodeIfcMesh } from '@ed/import/ifc';
import { IfcMeshError, readIfcMesh } from '@ed/import/ifc-read';
import { IfcAPI } from 'web-ifc';
import wasm from 'web-ifc/web-ifc.wasm?url';
import type { IfcMeshResponse } from './ifc-mesh';

/** Tělesa z IFC mimo hlavní vlákno; web-ifc a jeho wasm se stáhnou až tady. */
self.onmessage = async (e: MessageEvent<Uint8Array>) => {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  const answer = (r: IfcMeshResponse, move: Transferable[] = []) => scope.postMessage(r, move);
  try {
    const api = new IfcAPI();
    await api.Init(() => new URL(wasm, self.location.href).href, true);
    const mesh = readIfcMesh(api, e.data);
    const bytes = encodeIfcMesh(mesh);
    answer({ bytes, min: mesh.min, max: mesh.max }, [bytes.buffer]);
  } catch (error) {
    answer({ error: error instanceof IfcMeshError ? error.code : 'format' });
  }
};
