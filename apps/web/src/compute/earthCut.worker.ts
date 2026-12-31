/// <reference lib="webworker" />
import type { Project } from '@ed/core';
import { proposeEarthCut } from '@ed/electrical';

/** Dělení vodiče; velká síť nesmí zastavit kreslení. */
self.onmessage = (e: MessageEvent<{ project: Project; material: string }>) => {
  try {
    self.postMessage({ proposal: proposeEarthCut(e.data.project, e.data.material) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
