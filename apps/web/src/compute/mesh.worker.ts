/// <reference lib="webworker" />
import type { Id, Project } from '@ed/core';
import { proposeLayer } from '@ed/geometry';

/** Návrh pokládky sítě; složitý půdorys nesmí zastavit kreslení. */
self.onmessage = (e: MessageEvent<{ project: Project; layerId: Id }>) => {
  try {
    self.postMessage({ proposal: proposeLayer(e.data.project, e.data.layerId) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
