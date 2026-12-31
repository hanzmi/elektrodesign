import { type ShareStorage, SharedProject, shareRequest } from './share';

export const ORIGIN = 'https://app.example';
/** Server pro testy s úložištěm v paměti; `rows` ukazuje, co na něm opravdu zůstalo. */
export function shareServer() {
  const rooms = new Map<string, { rows: Map<string, unknown>; room: SharedProject }>();
  const open = (id: string) => {
    let entry = rooms.get(id);
    if (!entry) {
      const rows = new Map<string, unknown>();
      const storage: ShareStorage = {
        // skutečné úložiště vrací i ukládá kopie
        get: async <T>(k: string) => structuredClone(rows.get(k)) as T | undefined,
        put: async (k, v) => void rows.set(k, structuredClone(v)),
        delete: async (k) => rows.delete(k),
        deleteAll: async () => rows.clear(),
        setAlarm: async () => {},
      };
      entry = { rows, room: new SharedProject({ storage }) };
      rooms.set(id, entry);
    }
    return entry;
  };
  const shares = {
    idFromName: (n: string) => n,
    get: (id: unknown) => open(id as string).room,
  };
  return { open, rooms, handle: (req: Request) => shareRequest(req, shares) };
}
