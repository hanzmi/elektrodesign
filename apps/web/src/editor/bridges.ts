import type { Id } from '@ed/core';
import { bridgeCategory, syncAssemblyBridges } from '@ed/electrical';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';

/**
 * Příkaz, který po sloučení do rámečku propojí zásuvky rámečku (připojují se jednou). Druhy prvků
 * dodá katalog; přidává se do stejné dávky jako sloučení, takže jde zpět jedním krokem.
 */
export function useAssemblyBridge() {
  const { byCode } = useCatalog();
  return (deviceId: Id) => {
    const p = useProjectStore.getState().project;
    const floorId = p.devices[deviceId]?.floorId;
    const categories: Record<string, string | null> = {};
    for (const d of Object.values(p.devices))
      if (d.floorId === floorId)
        categories[d.id] = bridgeCategory(byCode.get(d.catalogCode) ?? null);
    return syncAssemblyBridges({ deviceId, categories });
  };
}
