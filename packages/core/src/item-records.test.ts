import { expect, it } from 'vitest';
import type { Id } from './ids';
import { invoiceEntries, itemRecords } from './item-records';
import type { Project } from './model';
import { fixture } from './testing';

const id = (n: number) => `01ARZ3NDEKTSV4RRFFQ69G5FA${n}` as Id;

it('ke každé položce vrátí doklad i zápis právě jednou', () => {
  const { project } = fixture();
  const p: Project = {
    ...project,
    invoices: [
      {
        id: id(1),
        supplier: 'Elektro',
        number: 'F-1',
        date: '2026-12-01',
        amount: 5000,
        paid: 0,
        // stejná položka ve dvou místnostech
        allocations: [
          { key: 'cable:a', name: 'Kabel', cents: 1000, roomId: id(8) },
          { key: 'cable:a', name: 'Kabel', cents: 2000, roomId: 'none' },
          { key: 'item:b', name: 'Zásuvka', cents: 500 },
        ],
      },
    ],
    diary: [
      {
        id: id(2),
        date: '2026-12-02',
        text: 'Kabely',
        photos: [],
        invoiceIds: [id(1)],
        jobs: [{ text: 'Tažení', trade: 'electrical', itemKey: 'cable:a' }],
        goods: [
          {
            kind: 'used',
            name: 'Kabel',
            qty: 5,
            unit: 'm',
            itemKey: 'cable:a',
            invoiceId: id(1),
          },
        ],
      },
      { id: id(3), date: '2026-12-03', text: 'Úklid', photos: [], invoiceIds: [] },
    ] as unknown as NonNullable<Project['diary']>,
  };
  const records = itemRecords(p);
  expect([...records.keys()].sort()).toEqual(['cable:a', 'item:b']);
  expect(records.get('cable:a')!.invoices.map((i) => i.id)).toEqual([id(1)]);
  expect(records.get('cable:a')!.entries.map((e) => e.id)).toEqual([id(2)]);
  expect(records.get('item:b')!.entries).toEqual([]);
  expect(invoiceEntries(p, id(1)).map((e) => e.id)).toEqual([id(2)]);
  expect(invoiceEntries(p, id(3))).toEqual([]);
  expect(itemRecords(project).size).toBe(0);
});
