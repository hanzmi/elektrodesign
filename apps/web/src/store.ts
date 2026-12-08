import { type Command, type Project, History, createProject, createUlidGenerator } from '@ed/core';
import { create } from 'zustand';

const ids = createUlidGenerator();

/**
 * Tenký obal nad History z jádra. UI mění model jen přes příkazy (dispatch),
 * Zustand slouží jen k překreslení Reactu.
 */
interface ProjectStore {
  history: History;
  project: Project;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: (command: Command) => void;
  undo: () => void;
  redo: () => void;
  replace: (project: Project) => void;
}

function snapshot(history: History) {
  return { project: history.state, canUndo: history.canUndo, canRedo: history.canRedo };
}

export function newProject(name: string): Project {
  return createProject({ name }, ids);
}

export const useProjectStore = create<ProjectStore>((set, get) => {
  const history = new History(newProject(''));
  history.subscribe(() => set(snapshot(history)));
  return {
    history,
    ...snapshot(history),
    dispatch: (command) => {
      get().history.execute(command, { ids, actor: 'user' });
    },
    undo: () => get().history.undo(),
    redo: () => get().history.redo(),
    replace: (project) => get().history.reset(project),
  };
});
