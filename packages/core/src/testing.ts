import { type CommandContext } from './command';
import { createSeededIdGenerator } from './ids';
import { type Project, createProject } from './model';

/** Pomocníci pro testy jádra (nejsou součástí veřejného API). */
export function fixture(seed = 1): {
  project: Project;
  user: CommandContext;
  auto: CommandContext;
} {
  const ids = createSeededIdGenerator(seed);
  return {
    project: createProject({ name: 'Test' }, ids),
    user: { ids, actor: 'user' },
    auto: { ids, actor: 'automation' },
  };
}
