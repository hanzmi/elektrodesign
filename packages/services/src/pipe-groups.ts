/** Skupiny médií automatického návrhu tras, v pořadí návrhu. */
export const AUTO_PIPE_GROUPS = ['waste', 'water', 'air'] as const;
export type AutoPipeGroup = (typeof AUTO_PIPE_GROUPS)[number];
