import { type ProposalRecord, openDb } from './db';

/**
 * Historie návrhů MCP v tomto prohlížeči. Není součástí projektu: zápis stavu by jinak měnil
 * výkres a vrácení návrhu by smazalo i záznam o něm.
 */
export const HISTORY_LIMIT = 200;
/** Stavy, kterými návrh prochází; texty jsou v `mcp.history.status`. */
export const PROPOSAL_STATUSES: readonly string[] = [
  'pending',
  'applied',
  'dispatched',
  'rejected',
  'withdrawn',
  'stale',
  'failed',
  'undone',
];
const LINES = 40;
const LINE_LENGTH = 300;

// Zápisy jdou po sobě, aby stav nepředběhl založení záznamu.
let writes: Promise<unknown> = Promise.resolve();
function write(task: () => Promise<unknown>): Promise<void> {
  const next = writes.then(task).then(() => undefined);
  writes = next.catch(() => undefined);
  return next;
}

/** Dva návrhy v téže milisekundě by neměly určené pořadí. */
let latest = 0;
const timestamp = () => new Date((latest = Math.max(Date.now(), latest + 1))).toISOString();

type Draft = Omit<ProposalRecord, 'lines' | 'moreLines' | 'status' | 'at'> & {
  lines: readonly string[];
};
export const recordProposal = ({ lines, ...draft }: Draft) =>
  write(async () => {
    const { proposals } = openDb();
    await proposals.put({
      ...draft,
      status: 'pending',
      at: timestamp(),
      // obsah deníku a faktur do historie nepatří, čte ji i odkaz jen pro čtení
      lines: draft.private ? [] : lines.slice(0, LINES).map((l) => l.slice(0, LINE_LENGTH)),
      moreLines: draft.private ? 0 : Math.max(0, lines.length - LINES),
    });
    const rows = await rowsOf(draft.projectId);
    await proposals.bulkDelete(rows.slice(HISTORY_LIMIT).map((r) => r.proposalId));
  });

export const recordStatus = (proposalId: string, status: string) =>
  write(() =>
    openDb().proposals.update(proposalId, { status, decidedAt: new Date().toISOString() }),
  );

/** Návrhy zavřené karty už nikdo nepotvrdí. */
export const closeOpenProposals = (projectId: string) =>
  write(() =>
    openDb()
      .proposals.where({ projectId })
      .filter((r) => r.status === 'pending')
      .modify({ status: 'stale' }),
  );

const rowsOf = async (projectId: string) =>
  (await openDb().proposals.where({ projectId }).toArray()).sort((a, b) =>
    b.at.localeCompare(a.at),
  );
/** Od nejnovějšího. */
export async function listProposals(projectId: string): Promise<ProposalRecord[]> {
  await writes;
  return rowsOf(projectId);
}
