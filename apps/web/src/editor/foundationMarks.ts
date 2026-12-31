import type { Project } from '@ed/core';
import { type FoundationMarks, foundationMarks } from '@ed/electrical';
import { useProjectStore } from '../store';

let last: { p: Project; marks: FoundationMarks } | null = null;
/** Značky částí jako na montážních listech; pro stejný stav projektu se počítají jednou. */
export function useFoundationMarks(): FoundationMarks {
  const p = useProjectStore((s) => s.project);
  if (last?.p !== p) last = { p, marks: foundationMarks(p) };
  return last.marks;
}
