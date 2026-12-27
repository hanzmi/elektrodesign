/// <reference lib="webworker" />
import { type AnalysisRequest, createAnalyzer } from './engine';

/** Trasy kabelů, kabelová tabulka a kontroly velkého projektu mimo hlavní vlákno. */
const analyze = createAnalyzer((response) => self.postMessage(response));
self.onmessage = (e: MessageEvent<AnalysisRequest>) => void analyze(e.data);
