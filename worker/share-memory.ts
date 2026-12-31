import { type ShareStorage, SharedProject, shareRequest } from './share';

export const ORIGIN = 'https://app.example';
const ID = 'a'.repeat(64);
/** Server pro testy s úložištěm v paměti; `rows` ukazuje, co na něm opravdu zůstalo. */
export function shareServer() {
  const rows = new Map<string, unknown>();
  const storage: ShareStorage = {
    get: async <T>(k: string) => rows.get(k) as T | undefined,
    put: async (k, v) => void rows.set(k, v),
    delete: async (k) => rows.delete(k),
    deleteAll: async () => rows.clear(),
    setAlarm: async () => {},
  };
  const room = new SharedProject({ storage });
  const send = (method: string, name = 'doc', body?: Uint8Array, headers = {}) =>
    shareRequest(
      new Request(`${ORIGIN}/api/share/${ID}/${name}`, {
        method,
        headers: { Origin: ORIGIN, ...headers },
        ...(body && { body: body as unknown as string }),
      }),
      { idFromName: (n) => n, get: () => room },
    );
  /** Totéž přes adresu, jakou volá prohlížeč. */
  const handle = (req: Request) => shareRequest(req, { idFromName: (n) => n, get: () => room });
  return { rows, room, send, handle };
}
