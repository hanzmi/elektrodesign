import type { Project } from '@ed/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useProjectStore } from '../store';

export type JobReply<File> =
  | { kind: 'progress'; done: number; total: number }
  | { kind: 'file'; file: File }
  | { kind: 'error'; message: string };
export type JobState<File> =
  | { kind: 'idle' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'done'; file: File }
  | { kind: 'cancelled' }
  /** Návrh se během exportu změnil, soubor se zahodil. */
  | { kind: 'outdated' }
  | { kind: 'error'; message: string };

/**
 * Export ve vlákně na pozadí. Zrušení i změna návrhu vlákno ukončí, takže se uloží jen celý soubor
 * ke stejné podobě projektu.
 */
export function useExportJob<Options, File>(
  start: (p: Project, o: Options, reply: (r: JobReply<File>) => void) => Worker,
  save: (file: File, o: Options) => void,
) {
  const [state, setState] = useState<JobState<File>>({ kind: 'idle' });
  const worker = useRef<Worker | null>(null);
  const source = useRef<Project | null>(null);
  const project = useProjectStore((s) => s.project);
  const stop = useCallback((next: JobState<File>) => {
    worker.current?.terminate();
    worker.current = null;
    setState(next);
  }, []);
  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => {
    if (worker.current && source.current !== project) stop({ kind: 'outdated' });
  }, [project, stop]);
  const run = (options: Options) => {
    worker.current?.terminate();
    source.current = project;
    setState({ kind: 'running', done: 0, total: 0 });
    worker.current = start(project, options, (r) => {
      if (r.kind === 'progress') setState({ kind: 'running', done: r.done, total: r.total });
      else if (r.kind === 'error') stop(r);
      else {
        stop({ kind: 'done', file: r.file });
        save(r.file, options);
      }
    });
  };
  return { state, run, cancel: () => stop({ kind: 'cancelled' }) };
}
