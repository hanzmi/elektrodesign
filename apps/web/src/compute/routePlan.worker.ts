/// <reference lib="webworker" />
import { createUlidGenerator } from '@ed/core';
import { proposeRoutes, routeAll } from '@ed/electrical';
import { type Delta, Mirror } from './engine';
import type { RoutePlanResponse } from './routePlan';

/** Návrh kabelových tras včetně kabelů náhledu, ať je hlavní vlákno nemusí počítat znovu. */
const mirror = new Mirror();
const ids = createUlidGenerator();
self.onmessage = (
  e: MessageEvent<Delta & { manualSocketCircuit?: string; routesOnly?: boolean }>,
) => {
  let response: RoutePlanResponse;
  try {
    const { project, opts } = mirror.apply(e.data);
    const plan = proposeRoutes(project, {
      ...opts,
      ids,
      manualSocketCircuit: e.data.manualSocketCircuit,
      routesOnly: e.data.routesOnly,
      progress: (phase) => self.postMessage({ phase }),
    });
    response = { plan, cables: routeAll(plan.preview, opts) };
  } catch (error) {
    response = { error: String(error) };
  }
  self.postMessage(response);
};
