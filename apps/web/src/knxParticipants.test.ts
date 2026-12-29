import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type CommandContext, type Project, createSeededIdGenerator, execute } from '@ed/core';
import { addControlLink, knxPlanCommands, planKnx } from '@ed/electrical';
import { expect, it } from 'vitest';
import { etsFile } from './knxParticipants';
import { runFeature } from './mcpHandlers';

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (c: string) => byCode.get(c) ?? null;

it('účastník KNX přes MCP: reakce slovy, výběr podle id a stejný soubor pro ETS', () => {
  let p = JSON.parse(
    readFileSync(new URL('../../../fixtures/knx/house.project.json', import.meta.url), 'utf8'),
  ) as Project;
  const ctx: CommandContext = { ids: createSeededIdGenerator(7), actor: 'user' };
  const button = Object.values(p.devices)
    .filter((d) => d.catalogCode === 'GEN-KNX-TL6')
    .find((d) => !Object.values(p.controlLinks).some((l) => l.controllerId === d.id))!;
  const actuator = Object.values(p.panelDevices).find((d) => d.label === 'AK4')!;
  p = execute(
    p,
    addControlLink({
      controllerId: button.id,
      target: { kind: 'channel', panelDeviceId: actuator.id, channel: 4 },
      function: 'switch',
      binding: { key: 1, long: false, action: 'toggle' },
    }),
    ctx,
  ).state;
  const plan = planKnx(
    p,
    { rooms: [], groupAddresses: 'all', busAddresses: false },
    { itemOf, ids: ctx.ids, templates: [] },
  );
  for (const c of knxPlanCommands(plan, new Set())) p = execute(p, c, ctx).state;

  expect(runFeature('knx_participants', p, itemOf, { id: button.id })).toMatchObject({
    total: 1,
    items: [
      {
        physical: expect.stringMatching(/^1\.1\.\d+$/),
        keys: 6,
        commands: [
          {
            key: 1,
            output: 'RD/AK4.D',
            reaction: expect.stringMatching(/Nesvítí: zapne.*čte z \d+\/\d+\/\d+/),
            issues: [],
          },
        ],
      },
    ],
  });
  for (const format of ['csv', 'xml'] as const)
    expect(runFeature('export_ets', p, itemOf, { format })).toEqual({
      format,
      content: etsFile(p, format, itemOf),
    });
});
