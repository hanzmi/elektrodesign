/// <reference lib="webworker" />
import type { Project } from '@ed/core';
import { pipePrices } from '@ed/electrical';
import { proposePipeFill } from '@ed/geometry';
import type { PipeFillAsk } from './pipe-fill';

/** Skládání úseku z výrobků; dlouhý běh nesmí zastavit kreslení. */
self.onmessage = (e: MessageEvent<{ project: Project; ask: PipeFillAsk }>) => {
  const { project, ask } = e.data;
  try {
    self.postMessage({ fill: proposePipeFill(project, ask, pipePrices(project)) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
