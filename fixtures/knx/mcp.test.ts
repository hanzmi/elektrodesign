import { describe, expect, it } from 'vitest';
import { History } from '../../packages/core/src/index';
import { loadBuiltinProfile } from '../../packages/rules/src/index';
import { LiveProject } from '../../worker/live';
import {
  KNX_PAGE,
  type KnxDetail,
  listRoomTemplates,
  page,
  previewRoomTemplates,
} from '../../apps/web/src/mcpKnx';
import { replay } from '../../apps/web/src/mcpEdit';
import { buildKnxHouse, itemOf } from './house';

const opts = { itemOf, profile: loadBuiltinProfile('CZ-2026-12') };
interface Answer {
  status: string;
  proposalId?: string;
  summary: Record<string, number>;
  total: number;
  details: KnxDetail[];
  nextOffset: number | null;
}
const preview = (p: ReturnType<typeof buildKnxHouse>['p'], args: object) => {
  const r = previewRoomTemplates(p, args, opts);
  return { ...r, data: r.data as unknown as Answer };
};

describe('MCP: šablony místností', () => {
  it('seznam řekne, která šablona místnosti patří a kde vybírá uživatel', () => {
    const s = buildKnxHouse();
    const list = listRoomTemplates(s.p, {}) as {
      templates: { id: string }[];
      rooms: { roomId: string; room: string; templateId: string | null; options: string[] }[];
    };
    expect(list.templates).toHaveLength(6);
    expect(list.rooms.map((r) => [r.room, r.templateId, r.options.length])).toContainEqual([
      '201 Ložnice',
      'bedroom',
      0,
    ]);
    expect(list.rooms.find((r) => r.roomId === s.rooms['roomA'])).toMatchObject({
      templateId: null,
      options: ['bedroom', 'child-room', 'living-kitchen'],
    });
    expect(JSON.stringify(list).length).toBeLessThan(4000);
    expect(JSON.stringify(listRoomTemplates(s.p, { templateId: 'hall' }))).toContain(
      'motion → light.main',
    );
    expect(() => listRoomTemplates(s.p, { templateId: 'nic' })).toThrow(/neexistuje/);
  });

  it('nejednoznačné místnosti vrátí k výběru a nic nečeká na potvrzení', () => {
    const s = buildKnxHouse();
    const r = preview(s.p, {});
    expect(r.proposal).toBeNull();
    expect(r.data.status).toBe('needsChoice');
    expect(r.data.proposalId).toBeUndefined();
    const choice = r.data.details.find((d) => d.type === 'choice' && 'options' in d)!;
    expect(choice['options']).toContainEqual({
      key: expect.stringContaining('ch:') as string,
      name: 'LED pásek 24 V CCT (nastavitelná bílá) · RD/AK3.A',
    });
    expect(r.data.details).toHaveLength(KNX_PAGE);
  });

  it('návrh místnosti: souhrn, stránky, vyřazení položek a jedna vratná dávka', () => {
    const s = buildKnxHouse();
    const before = s.p;
    const r = preview(s.p, { rooms: [{ roomId: s.rooms['bedroom'] }], busAddresses: true });
    expect(r.data).toMatchObject({
      status: 'pending',
      summary: { rooms: 1, controlLinks: 8, groupAddresses: 12, busAddresses: 8, conflicts: 0 },
    });
    // stránky dají dohromady celý seznam
    const all: KnxDetail[] = [];
    for (let at: number | null = 0; at !== null;) {
      const x: ReturnType<typeof page<KnxDetail>> = page(r.details, at);
      all.push(...x.details);
      at = x.nextOffset;
    }
    expect(all).toEqual(r.details);
    expect(all).toHaveLength(r.data.total);

    const proposal = r.proposal!;
    expect(proposal.items).toHaveLength(28);
    const link = proposal.items!.find((i) => i.key.startsWith('link:'))!;
    const chosen = proposal.select!(new Set([link.key]));
    expect(chosen.count).toBe(27);
    const h = new History(before);
    h.executeBatch(chosen.commands, replay(proposal.generated ?? []), 'Návrh MCP');
    expect(Object.keys(h.state.controlLinks)).toHaveLength(
      Object.keys(before.controlLinks).length + 7,
    );
    h.undo();
    expect(h.state).toEqual(before);
  });

  it('opakovaný návrh po uložení už nic nenabídne', () => {
    const s = buildKnxHouse();
    const args = { rooms: [{ roomId: s.rooms['bedroom'] }] };
    for (const c of preview(s.p, args).proposal!.commands) s.run(c);
    expect(preview(s.p, args)).toMatchObject({ proposal: null, data: { status: 'nothingToDo' } });
  });

  it('partial navrhne jen jednoznačné a odpověď celého projektu zůstane krátká', () => {
    const s = buildKnxHouse();
    const r = preview(s.p, { partial: true, groupAddresses: 'all', busAddresses: true });
    expect(r.data.status).toBe('pending');
    expect(r.data.summary['choices']).toBeGreaterThan(0);
    expect(r.data.total).toBeGreaterThan(80);
    expect(JSON.stringify(r.data).length).toBeLessThan(8000);
  });

  it('neplatné zadání odmítne', () => {
    const s = buildKnxHouse();
    expect(() => preview(s.p, { rooms: [{ roomId: 'nic' }] })).toThrow(/neexistuje/);
    expect(() => preview(s.p, { cokoliv: 1 })).toThrow();
  });
});

it('návrh šablon je dostupný jen odkazu pro návrhy, seznam i pro čtení', async () => {
  const room = new LiveProject();
  room.socket = { accept() {}, close() {}, addEventListener() {}, send() {} };
  const names = async (path: string) => {
    const r = await room.fetch(
      new Request('https://app.example/api/mcp/' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );
    const body = (await r.json()) as { result: { tools: { name: string }[] } };
    return body.result.tools.map((t) => t.name);
  };
  expect(await names('propose/x')).toEqual(
    expect.arrayContaining(['list_room_templates', 'preview_room_templates']),
  );
  const reading = await names('x');
  expect(reading).toContain('list_room_templates');
  expect(reading).not.toContain('preview_room_templates');
});
