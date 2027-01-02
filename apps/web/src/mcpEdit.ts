import { bomRow } from './bomView';
import i18n from './i18n';
import { portCaption } from './mcpNetwork';
import { productItem, scopedOptions } from './mcpProducts';
import { stripSettings } from './stripTypes';
import { catalogItemSchema, extraProduct } from '@ed/catalog';
import { z } from 'zod';
import * as C from '@ed/core';
import * as G from '@ed/geometry';
import * as E from '@ed/electrical';
import * as S from '@ed/io';
import { findingKey } from './mcpCompare';
import type { Proposal } from './mcpData';
import { detail } from './mcpData';
import type { Id, Project, Command } from '@ed/core';

// Zod marks optional keys as possibly undefined. A JSON command omits them.
type JsonPayload<T> = T extends string | number | boolean | null
  ? T
  : T extends (infer V)[]
    ? JsonPayload<V>[]
    : T extends object
      ? { [K in keyof T]: JsonPayload<Exclude<T[K], undefined>> }
      : never;
function payload<T>(value: T): JsonPayload<T> {
  return JSON.parse(JSON.stringify(value));
}
/** Jeden zdroj ID, ať kusy z jednoho volání drží pořadí. */
const ids = C.createUlidGenerator();
const tables = {
  floor: 'floors',
  wall: 'walls',
  wallNode: 'wallNodes',
  opening: 'openings',
  room: 'rooms',
  device: 'devices',
  assembly: 'assemblies',
  panel: 'panels',
  panelDevice: 'panelDevices',
  connection: 'connections',
  circuit: 'circuits',
  cable: 'cables',
  route: 'routes',
  routeEdge: 'routeEdges',
  routeNode: 'routeNodes',
  busLine: 'busLines',
  busMember: 'busMembers',
  groupAddress: 'groupAddresses',
  controlLink: 'controlLinks',
} as const;
const opSchema = z.strictObject({
  action: z.enum(['create', 'update', 'move', 'copy', 'delete']),
  entity: z.enum([...Object.keys(tables), 'reserves', 'command', 'product']),
  id: z.string().optional(),
  tempId: z
    .string()
    .regex(/^\$[a-zA-Z][\w-]{0,40}$/)
    .optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});
const input = z.strictObject({ operations: z.array(opSchema).min(1).max(100) });
const idSchema = z.custom<Id>(C.isId, 'Neplatné ID');
const point = z.strictObject({ x: z.number(), y: z.number() });
const anchor = S.assemblySchema.shape.placement;
const deviceFields = S.deviceSchema
  .pick({
    catalogCode: true,
    label: true,
    heightMm: true,
    mounting: true,
    wireDepthMm: true,
    frameDepthMm: true,
    cableEntry: true,
    led: true,
    light: true,
    lightGroupId: true,
    supplyW: true,
    socketLoad: true,
  })
  .partial();
const pdFields = S.panelDeviceSchema
  .omit({
    id: true,
    origin: true,
    locked: true,
    slot: true,
    fuseSlot: true,
    kind: true,
    panelId: true,
    // mění ji jen panelDevice.setProtection
    protection: true,
  })
  .partial();
const wallFields = S.wallSchema
  .pick({ heightMm: true, thicknessMm: true, type: true, layers: true, masonry: true })
  .partial();
const roomFields = S.roomSchema
  .pick({
    name: true,
    type: true,
    number: true,
    clearHeightMm: true,
    boundary: true,
    areaTableM2: true,
    ceilingBuildUpMm: true,
    floorBuildUpMm: true,
    lighting: true,
    lightScenes: true,
  })
  .partial();
const openingFields = S.openingSchema
  .pick({
    wallId: true,
    kind: true,
    widthMm: true,
    heightMm: true,
    sillMm: true,
    offsetMm: true,
    code: true,
    blindCode: true,
    panels: true,
    swing: true,
    floorRoomId: true,
    doorSize: true,
  })
  .partial();
const floorFields = S.floorSchema
  .pick({ name: true, elevationMm: true, clearHeightMm: true })
  .partial();
const lineFields = S.busLineSchema
  .pick({ line: true, area: true, panelId: true, supplyMa: true })
  .partial();
const frameFields = S.assemblySchema
  .pick({ orientation: true, pitchMm: true, boxType: true, heightMm: true, members: true })
  .partial();
const empty = z.strictObject({});
const fields = <T extends z.ZodObject>(schema: T, source: object) =>
  Object.fromEntries(Object.entries(source).filter(([k]) => Object.hasOwn(schema.shape, k)));
const removes = {
  circuit: E.removeCircuit,
  floor: C.removeFloor,
  wall: G.removeWall,
  opening: G.removeOpening,
  room: G.removeRoom,
  device: G.removeDevice,
  assembly: G.splitAssembly,
  panel: E.removePanel,
  panelDevice: E.removePanelDevice,
  route: G.removeRoute,
  routeNode: G.removeRouteNode,
  routeEdge: G.removeRouteEdge,
  busLine: E.removeBusLine,
  busMember: E.removeBusMember,
  groupAddress: E.removeGroupAddress,
  controlLink: E.removeControlLink,
};
function commands(
  p: Project,
  o: z.infer<typeof opSchema>,
  opts: E.RoutingOptions,
  reserved: Id[],
  privateAccess: boolean,
): Command[] {
  const { entity, action, data } = o;
  if (
    action === 'move' &&
    ![
      'device',
      'assembly',
      'wall',
      'wallNode',
      'floor',
      'opening',
      'room',
      'panel',
      'panelDevice',
      'connection',
      'cable',
      'route',
      'routeNode',
      'routeEdge',
      'busMember',
      'busLine',
      'groupAddress',
    ].includes(entity)
  )
    throw Error('Entitu nelze posunout.');
  if (action === 'update' && Object.keys(data).length === 0)
    throw Error('Chybí hodnoty pro změnu.');
  const create = action === 'create',
    copy = action === 'copy',
    add = create || copy,
    move = action === 'move',
    del = action === 'delete';
  const id = o.id as Id;
  if (entity === 'command') {
    if (action !== 'update' || o.id) throw Error('Příkaz vyžaduje update bez id.');
    const { type, payload: rawPayload } = z
      .strictObject({ type: z.string(), payload: z.unknown() })
      .parse(data);
    const command = C.editorCommand(type, rawPayload, privateAccess);
    const fields = command.payload as Record<string, unknown>;
    if (type === 'catalog.saveItems')
      z.array(z.union([extraProduct, catalogItemSchema])).parse(fields.items);
    if (
      (type === 'device.place' || type === 'device.update' || type === 'device.proposeBlinds') &&
      typeof fields.catalogCode === 'string'
    ) {
      const item = opts.itemOf(fields.catalogCode);
      if (!item || item.mounting === 'din')
        throw Error('Neplatný půdorysný prvek ' + fields.catalogCode);
    }
    if (type === 'connection.set') {
      const { deviceId, to } = S.connectionSchema.pick({ deviceId: true, to: true }).parse(fields);
      validateConnection(p, opts, deviceId, payload(to));
    }
    return [command];
  }
  if (entity === 'product') {
    if (!create || o.id !== undefined) throw Error('Výrobek lze jen založit, bez id.');
    return [G.saveCatalogItems(payload({ items: [productItem(p, opts.itemOf, data)] }))];
  }
  const table = tables[entity as keyof typeof tables];
  const old = table && p[table][id];
  if (entity === 'reserves') {
    if (o.id || o.tempId || copy || move) throw Error('Rezervy jsou společné pro projekt.');
    if (del) empty.parse(data);
    return [
      E.setCableReserves(
        payload(
          del
            ? {
                boxMm: null,
                panelMm: null,
                pct: null,
                ceilingMm: null,
                ethernetMm: null,
                purchasePct: null,
              }
            : z
                .strictObject({
                  boxMm: z.number().nonnegative().nullable().optional(),
                  ceilingMm: z.number().nonnegative().nullable().optional(),
                  ethernetMm: z.number().nonnegative().nullable().optional(),
                  purchasePct: z.number().nonnegative().max(100).nullable().optional(),
                  panelMm: z.number().nonnegative().nullable().optional(),
                  pct: z.number().min(0).max(100).nullable().optional(),
                })
                .parse(data),
        ),
      ),
    ];
  }
  if (create && o.id !== undefined) throw Error('Použij tempId pro nový objekt.');
  if (!create && (!C.isId(id) || !old)) throw Error('Entita nenalezena: ' + (id ?? 'chybí id'));
  if (old?.locked && !copy) throw Error('Zamčeno: ' + id);
  if (del) {
    empty.parse(data);
    if (Object.hasOwn(removes, entity)) return [removes[entity as keyof typeof removes]({ id })];
    if (entity === 'connection')
      return [E.disconnectDevice(payload({ deviceId: p.connections[id]!.deviceId }))];
  }
  const from = (schema: z.ZodObject) => ({ ...(copy && old ? fields(schema, old) : {}), ...data });
  if (entity === 'device') {
    if (move)
      return [G.moveDevice(payload({ id, ...z.strictObject({ placement: anchor }).parse(data) }))];
    const schema = deviceFields.extend({
      floorId: idSchema,
      placement: anchor,
      catalogCode: z.string().min(1),
    });
    if (!add) {
      const changes = deviceFields.parse(data);
      if (
        changes.catalogCode &&
        (!opts.itemOf(changes.catalogCode) || opts.itemOf(changes.catalogCode)?.mounting === 'din')
      )
        throw Error('Neznámý kód ' + changes.catalogCode);
      return [G.updateDevice(payload({ id, ...changes }))];
    }
    const { floorId, placement, catalogCode, mounting, heightMm, label, ...extra } = schema.parse(
      from(schema),
    );
    const item = opts.itemOf(catalogCode);
    if (!item || item.mounting === 'din') throw Error('Neplatný půdorysný prvek ' + catalogCode);
    const newId = ids.next();
    if (item.stripProfile && !copy) {
      const defaults = stripSettings(item, 1);
      extra.led = { ...defaults.led, ...extra.led };
      extra.light = { ...defaults.light, ...extra.light };
    }
    return [
      G.placeDevice(
        payload({
          id: newId,
          floorId,
          placement,
          catalogCode,
          mounting: mounting ?? item.mounting,
          heightMm: heightMm === undefined ? item.defaultHeightMm : heightMm,
          label,
        }),
      ),
      ...(Object.keys(extra).length ? [G.updateDevice(payload({ id: newId, ...extra }))] : []),
    ];
  }
  if (entity === 'assembly') {
    if (move)
      return [
        G.moveAssembly(payload({ id, ...z.strictObject({ placement: anchor }).parse(data) })),
      ];
    if (!add) {
      const changes = frameFields.parse(data);
      if (changes.members && new Set(changes.members).size !== changes.members.length)
        throw Error('Duplicitní člen rámečku.');
      return [G.updateAssembly(payload({ id, ...changes }))];
    }
    if (copy && !('deviceIds' in data)) {
      const frame = p.assemblies[id]!;
      const { placement } = z.strictObject({ placement: anchor }).parse(data);
      const deviceIds = frame.members.map(() => ids.next());
      const clones = frame.members.map((member, index) => {
        const d = p.devices[member]!;
        return G.placeDevice({
          id: deviceIds[index]!,
          floorId: d.floorId,
          catalogCode: d.catalogCode,
          placement,
          mounting: d.mounting,
          heightMm: frame.heightMm,
          label: d.label,
        });
      });
      return [
        ...clones,
        G.createAssembly({
          deviceIds,
          orientation: frame.orientation,
          pitchMm: frame.pitchMm,
          boxType: frame.boxType,
        }),
        ...frame.members.flatMap((member, index) => {
          const { socketLoad } = p.devices[member]!;
          return socketLoad ? [G.updateDevice({ id: deviceIds[index]!, socketLoad })] : [];
        }),
      ];
    }
    const schema = frameFields.omit({ members: true, heightMm: true }).extend({
      deviceIds: z.array(idSchema).min(2),
      orientation: S.assemblySchema.shape.orientation,
      pitchMm: z.number().positive(),
    });
    return [G.createAssembly(payload(schema.parse(from(schema))))];
  }
  if (entity === 'floor') {
    if (move)
      return [
        G.setFloorPlacement(payload({ floorId: id, ...S.floorSchema.shape.placement.parse(data) })),
      ];
    if (add) {
      const schema = floorFields.required({ name: true });
      return [C.addFloor(payload(schema.parse(from(schema))))];
    }
    const { conduitLayers, ...changes } = floorFields
      .extend({ conduitLayers: S.floorSchema.shape.conduitLayers })
      .parse(data);
    return [
      ...(Object.keys(changes).length ? [C.updateFloor(payload({ id, ...changes }))] : []),
      ...(conduitLayers ? [C.setConduitLayers(payload({ id, ...conduitLayers }))] : []),
    ];
  }
  if (entity === 'wallNode' && move) return [G.moveWallNode(payload({ id, ...point.parse(data) }))];
  if (entity === 'wall') {
    if (move)
      return [G.moveWall(payload({ id, ...z.strictObject({ offsetMm: z.number() }).parse(data) }))];
    if (!add) return [G.updateWall(payload({ id, ...wallFields.parse(data) }))];
    const schema = wallFields
      .omit({ masonry: true })
      .required({ thicknessMm: true })
      .extend({
        floorId: idSchema,
        points: z
          .array(
            z.union([
              point,
              z.strictObject({ nodeId: idSchema }),
              z.strictObject({ wallId: idSchema, t: z.number().min(0).max(1) }),
            ]),
          )
          .min(2)
          .max(100),
        closed: z.boolean().optional(),
      });
    return [G.addWalls(payload(schema.parse(from(schema))))];
  }
  if (entity === 'opening') {
    if (!add) return [G.updateOpening(payload({ id, ...openingFields.parse(data) }))];
    const schema = openingFields
      .omit({ floorRoomId: true, doorSize: true })
      .required({ wallId: true, kind: true, offsetMm: true });
    return [G.addOpening(payload(schema.parse(from(schema))))];
  }
  if (entity === 'room') {
    if (!add) return [G.updateRoom(payload({ id, ...roomFields.parse(data) }))];
    const schema = roomFields
      .omit({ ceilingBuildUpMm: true, floorBuildUpMm: true })
      .required({ boundary: true })
      .extend({ floorId: idSchema });
    return [G.addRoom(payload(schema.parse(from(schema))))];
  }
  if (entity === 'panel') {
    if (move)
      return [
        G.moveDevice(
          payload({
            id: p.panels[id]!.deviceId,
            ...z.strictObject({ placement: anchor }).parse(data),
          }),
        ),
      ];
    const schema = S.panelSchema
      .pick({ deviceId: true, label: true, fedFrom: true })
      .partial({ fedFrom: true });
    if (add) {
      const values = schema.parse(from(schema));
      if (opts.itemOf(p.devices[values.deviceId]?.catalogCode ?? '')?.category !== 'panel')
        throw Error('Vyber půdorysný prvek rozvaděče.');
      return [E.createPanel(payload(values))];
    }
    const { feedDeviceId, ...changes } = S.panelSchema
      .pick({ label: true, fedFrom: true, floorIds: true, feedDeviceId: true })
      .partial()
      .parse(data);
    if (feedDeviceId !== undefined && changes.fedFrom !== undefined)
      throw Error('Zadej jen feedDeviceId nebo fedFrom.');
    return [
      ...(Object.keys(changes).length ? [E.updatePanel(payload({ id, ...changes }))] : []),
      ...(feedDeviceId !== undefined
        ? [E.setPanelFeed(payload({ panelId: id, feedDeviceId }))]
        : []),
    ];
  }
  if (entity === 'panelDevice') {
    if (copy) {
      empty.parse(data);
      return [E.duplicatePanelDevice(payload({ id }))];
    }
    if (move)
      return [
        E.movePanelDevice(
          payload({
            id,
            ...z
              .strictObject({ row: z.int().nonnegative(), index: z.int().nonnegative() })
              .parse(data),
          }),
        ),
      ];
    if (create)
      return [
        E.addPanelDevice(
          payload(
            pdFields
              .extend({
                panelId: idSchema,
                kind: S.panelDeviceSchema.shape.kind,
                place: z.boolean().optional(),
              })
              .parse(data),
          ),
        ),
      ];
    return [
      E.updatePanelDevice(payload({ id, ...pdFields.omit({ modelCode: true }).parse(data) })),
    ];
  }
  if (entity === 'connection') {
    const schema = S.connectionSchema.pick({ deviceId: true, to: true });
    const { deviceId, to } = schema.parse({
      ...(!create ? fields(schema, p.connections[id]!) : {}),
      ...data,
    });
    if (!add && deviceId !== p.connections[id]!.deviceId)
      throw Error('Nelze změnit zdroj připojení.');
    validateConnection(p, opts, deviceId, payload(to));
    return [E.connectDevice(payload({ deviceId, to }))];
  }
  if (entity === 'circuit') {
    const schema = S.circuitSchema
      .pick({ panelDeviceId: true, channel: true, phase: true })
      .partial({ channel: true });
    const values = schema.parse({ ...(!create ? fields(schema, p.circuits[id]!) : {}), ...data });
    if (!add && values.panelDeviceId !== p.circuits[id]!.panelDeviceId)
      throw Error('Pro přesun větve použij connection.');
    return [E.setCircuitPhase(payload(values))];
  }
  if (entity === 'cable') {
    const schema = S.cableSchema
      .pick({
        deviceId: true,
        kind: true,
        port: true,
        cableType: true,
        viaRoutes: true,
        free: true,
        bends: true,
      })
      .partial()
      .extend({
        entry: S.cableSchema.shape.entry.nullable(),
        deviceId: idSchema,
        kind: S.cableSchema.shape.kind,
      });
    const source = p.cables[id];
    const {
      deviceId,
      kind,
      port = 0,
      ...changes
    } = schema.parse({
      ...(!create ? { deviceId: source!.deviceId, kind: source!.kind, port: source!.port } : {}),
      ...(copy ? fields(schema, source!) : {}),
      ...data,
    });
    const ref = { deviceId, kind, port };
    if (changes.viaRoutes?.some((routeId) => !E.routeAllows(p, routeId, kind)))
      throw Error('Trasa nepovoluje tento typ kabelu.');
    if (changes.viaRoutes?.length && (changes.free || changes.bends?.length))
      throw Error('Zadej trasy nebo volné vedení.');
    if (changes.bends?.length && changes.free === false)
      throw Error('Zalomení vyžaduje volné vedení.');
    if (!add && E.cableOf(p, deviceId, kind, port)?.id !== id)
      throw Error('Cíl kabelu nelze změnit.');
    const { cableType, viaRoutes, free, bends, entry } = del
      ? { cableType: null, viaRoutes: [], free: false, entry: null, bends: undefined }
      : changes;
    return [
      ...(cableType !== undefined ? [E.setCableType(payload({ ...ref, cableType }))] : []),
      ...(entry !== undefined ? [E.setCableEntry(payload({ ...ref, entry }))] : []),
      ...(viaRoutes !== undefined ? [E.setCableRoutes(payload({ ...ref, viaRoutes }))] : []),
      ...(free !== undefined ? [E.setCableFree(payload({ ...ref, free }))] : []),
      ...(bends !== undefined && (bends.length || (!copy && free !== false && !viaRoutes?.length))
        ? [E.setCableBends(payload({ ...ref, bends }))]
        : []),
    ];
  }
  if (entity === 'route') {
    if (move || copy) {
      const { dxMm, dyMm } = z.strictObject({ dxMm: z.number(), dyMm: z.number() }).parse(data);
      const edges = Object.values(p.routeEdges).filter((e) => e.routeId === id);
      const nodes = new Set(edges.flatMap((e) => [e.a, e.b]));
      if (move)
        return [...nodes].map((key) => {
          const n = p.routeNodes[key]!;
          return G.moveRouteNode({ id: key, x: n.x + dxMm, y: n.y + dyMm });
        });
      if (!edges.length || edges.some((e) => e.laying === 'riser'))
        throw Error('Kopírovat lze vodorovnou trasu.');
      const cmds: Command[] = [];
      const mapped = new Map<Id, Id>();
      let scratch = p,
        routeId: Id | undefined;
      const gen = C.createUlidGenerator();
      const created = reserved;
      for (const edge of edges) {
        if (edge.laying === 'riser') throw Error('Stoupačka');
        const a = p.routeNodes[edge.a]!;
        const points = [edge.a, edge.b].map((k) => {
          const n = p.routeNodes[k]!,
            key = mapped.get(k);
          return key ? { nodeId: key } : { x: n.x + dxMm, y: n.y + dyMm };
        });
        const cmd = G.addRoutePath({
          floorId: a.floorId,
          points,
          laying: edge.laying,
          zMm: a.zMm,
          maxCables: edge.maxCables,
          ...(routeId ? { routeId } : {}),
        });
        const next = C.execute(scratch, cmd, {
          actor: 'user',
          ids: {
            next() {
              const id = gen.next();
              created.push(id);
              return id;
            },
          },
        }).state;
        const added = Object.values(next.routeEdges).find((e) => !scratch.routeEdges[e.id]);
        if (!added) throw Error('Neplatný úsek trasy.');
        routeId = added.routeId;
        mapped.set(edge.a, added.a);
        mapped.set(edge.b, added.b);
        scratch = next;
        cmds.push(cmd);
      }
      return cmds;
    }
    if (add) {
      const schema = z.strictObject({
        floorId: idSchema,
        points: z
          .array(z.union([point, z.strictObject({ nodeId: idSchema })]))
          .min(2)
          .max(200),
        laying: S.routeEdgeSchema.shape.laying.exclude(['riser']),
        zMm: z.number(),
        maxCables: S.routeEdgeSchema.shape.maxCables.optional(),
      });
      return [G.addRoutePath(payload(schema.parse(data)))];
    }
    const { label, ...discipline } = S.routeSchema
      .pick({
        label: true,
        discipline: true,
        lvSeparation: true,
        diameterMm: true,
        boreMm: true,
        medium: true,
        material: true,
      })
      .partial()
      .extend({
        diameterMm: S.routeSchema.shape.diameterMm.unwrap().nullable().optional(),
        boreMm: S.routeSchema.shape.boreMm.unwrap().nullable().optional(),
        medium: S.routeSchema.shape.medium.unwrap().nullable().optional(),
        material: S.routeSchema.shape.material.unwrap().nullable().optional(),
      })
      .parse(data);
    return [
      ...(label !== undefined ? [G.renameRoute(payload({ id, label }))] : []),
      ...(Object.keys(discipline).length
        ? [G.setRouteDiscipline(payload({ id, ...discipline }))]
        : []),
    ];
  }
  if (entity === 'routeNode' && !add)
    return [
      G.moveRouteNode(payload({ id, ...point.extend({ zMm: z.number().optional() }).parse(data) })),
    ];
  if (entity === 'routeEdge') {
    if (create)
      return [
        G.addRiser(
          payload(
            z
              .strictObject({
                nodeId: idSchema,
                toFloorId: idSchema,
                zMm: z.number(),
                toNodeId: idSchema.optional(),
              })
              .parse(data),
          ),
        ),
      ];
    if (!copy) {
      const { zMm, routeId, ...changes } = z
        .strictObject({
          zMm: z.number().optional(),
          routeId: idSchema.nullable().optional(),
          laying: S.routeEdgeSchema.shape.laying.exclude(['riser']).optional(),
          maxCables: S.routeEdgeSchema.shape.maxCables.optional(),
        })
        .parse(data);
      return [
        ...(zMm !== undefined ? [G.setRouteEdgeHeight(payload({ id, zMm }))] : []),
        ...(routeId !== undefined ? [G.setEdgeRoute(payload({ edgeId: id, routeId }))] : []),
        ...(Object.keys(changes).length ? [G.updateRouteEdge(payload({ id, ...changes }))] : []),
      ];
    }
  }
  if (entity === 'busLine') {
    if (add) {
      const schema = lineFields.required({ area: true, line: true });
      return [E.addBusLine(payload(schema.parse(from(schema))))];
    }
    const { order, ...changes } = lineFields
      .extend({ order: S.busLineSchema.shape.order.optional() })
      .parse(data);
    return [
      ...(Object.keys(changes).length ? [E.updateBusLine(payload({ id, ...changes }))] : []),
      ...(order !== undefined ? [E.setBusLineOrder(payload({ lineId: id, order }))] : []),
    ];
  }
  if (entity === 'busMember' || entity === 'groupAddress') {
    if (entity === 'busMember') {
      const schema = S.busMemberSchema.pick({ lineId: true, index: true, member: true });
      const values = schema.parse({
        ...(!create ? fields(schema, p.busMembers[id]!) : {}),
        ...data,
      });
      if (!add && 'member' in data) throw Error('Účastníka nelze vyměnit.');
      return [E.setBusMember(payload(values))];
    }
    const schema = S.groupAddressSchema
      .pick({ target: true, function: true, address: true, name: true, role: true, dpt: true })
      .partial({ name: true });
    if (!add && ('target' in data || 'function' in data || 'role' in data))
      throw Error('Cíl, funkce a role adresy jsou pevné.');
    return [
      E.setGroupAddress(
        payload(
          schema.parse({ ...(!create ? fields(schema, p.groupAddresses[id]!) : {}), ...data }),
        ),
      ),
    ];
  }
  if (entity === 'controlLink') {
    if (add) {
      const schema = S.controlLinkSchema.pick({
        controllerId: true,
        target: true,
        function: true,
        output: true,
        binding: true,
      });
      return [E.addControlLink(payload(schema.parse(from(schema))))];
    }
    const { binding, output } = z
      .strictObject({
        binding: S.controlLinkSchema.shape.binding,
        output: S.controlLinkSchema.shape.output.nullable(),
      })
      .parse(data);
    return [
      ...(binding ? [E.setKeyBinding(payload({ id, binding }))] : []),
      ...(output !== undefined ? [E.setControlLinkOutput(payload({ id, output }))] : []),
    ];
  }
  throw Error('Tato kombinace operace a entity není podporována.');
}

const collections = [
  ...Object.values(tables),
  'equipment',
  'protectionZones',
  'passages',
  'units',
  'circuitLabels',
  'racks',
  'rackDevices',
  'portLinks',
  'rackLinks',
  'vlans',
  'netAddresses',
  'alarmUnits',
  'alarmPartitions',
  'alarmZones',
  'alarmLinks',
  'knxFunctions',
  'photometries',
  'offers',
] as const;
// A new project field must be classified for the MCP diff, including new entity tables.
const projectFields = {
  id: false,
  schemaVersion: false,
  diary: false,
  site: false,
  georef: false,
  inspections: false,
  siteCosts: false,
  siteStages: false,
  tenders: false,
  contracts: false,
  contacts: false,
  defects: false,
  care: false,
  meters: false,
  invoices: false,
  materialPricesCzk: true,
  priceInfo: true,
  costSettings: true,
  costItems: true,
  procurement: true,
  costStatuses: true,
  name: true,
  rulesProfile: true,
  network: true,
  voltageV: true,
  mainBreakerA: true,
  floorOrder: true,
  installMode: true,
  rulesOverrides: true,
  groupAddressScheme: true,
  knxScheme: true,
  lowVoltage: true,
  serviceSettings: true,
  heat: true,
  energy: true,
  earthing: true,
  earthwork: true,
  pipework: true,
  radon: true,
  ifcModel: true,
  visual: true,
  buildPlan: true,
  plot: true,
  drawings: true,
  foundation: true,
  roofs: true,
  constructions: true,
  stairs: true,
  cableReserves: false,
  autoRoute: true,
  ledMaxDropPct: true,
  stripSpecs: true,
  masonrySpecs: true,
  cableSizing: true,
  loads: true,
  protection: true,
  protectionDefaults: true,
  routingWeights: true,
  catalogItems: true,
  placementDefaults: true,
  importProfiles: true,
} satisfies Record<Exclude<keyof Project, (typeof collections)[number]>, boolean>;
function changes(before: Project, after: Project, undoing = false) {
  const diff: { entity: string; id: string; before: unknown; after: unknown }[] = [];
  for (const entity of collections) {
    const a = before[entity],
      b = after[entity];
    if (a === b) continue;
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)] as Id[])) {
      if (a[id] === b[id]) continue;
      // A manual port link locks itself on creation. Only the exact last batch
      // can be undone, and only if its original link was not locked.
      if (a[id]?.locked && !(undoing && entity === 'portLinks' && !b[id]?.locked))
        throw Error('Zamčená položka ' + entity + ' ' + id);
      const clean = (v: unknown) =>
        entity === 'floors' && v ? { ...v, underlay: undefined } : (v ?? null);
      diff.push({ entity, id, before: clean(a[id]), after: clean(b[id]) });
    }
  }
  for (const field of Object.keys(projectFields) as (keyof typeof projectFields)[]) {
    if (projectFields[field] && before[field] !== after[field])
      diff.push({
        entity: 'project.' + field,
        id: before.id,
        before: before[field] ?? null,
        after: after[field] ?? null,
      });
  }
  if (before.siteStages !== after.siteStages)
    diff.push({
      entity: 'siteStages',
      id: before.id,
      before: before.siteStages?.length ?? 0,
      after: after.siteStages?.length ?? 0,
    });
  if (before.siteCosts !== after.siteCosts)
    diff.push({
      entity: 'siteCosts',
      id: before.id,
      before: before.siteCosts?.items.length ?? 0,
      after: after.siteCosts?.items.length ?? 0,
    });
  if (before.site !== after.site)
    diff.push({
      entity: 'site',
      id: before.id,
      before: before.site?.log.length ?? 0,
      after: after.site?.log.length ?? 0,
    });
  if (before.georef !== after.georef)
    diff.push({
      entity: 'georef',
      id: before.id,
      before: before.georef ?? null,
      after: after.georef ?? null,
    });
  for (const key of [
    'diary',
    'invoices',
    'inspections',
    'tenders',
    'contracts',
    'contacts',
    'defects',
    'care',
    'meters',
  ] as const)
    if (before[key] !== after[key])
      diff.push({
        entity: key,
        id: before.id,
        before: before[key]?.length ?? 0,
        after: after[key]?.length ?? 0,
      });
  if (before.cableReserves !== after.cableReserves)
    diff.push({
      entity: 'reserves',
      id: before.id,
      before: before.cableReserves,
      after: after.cableReserves,
    });
  return diff;
}

function checkLocks(a: Project, b: Project) {
  for (const d of changes(a, b)) {
    if (d.entity === 'portLinks') {
      for (const entry of [d.before, d.after]) {
        const link = entry as C.PortLink | null;
        if (!link) continue;
        for (const id of [link.rackDeviceId, link.switchDeviceId]) {
          const rd = id ? a.rackDevices[id] : null;
          if (rd && (rd.locked || a.racks[rd.rackId]?.locked))
            throw Error('Zamčený přístroj nebo rack ' + rd.label);
        }
      }
    }
    if (d.entity === 'rackLinks')
      for (const link of [d.before, d.after] as (C.RackLink | null)[])
        for (const e of link ? [link.a, link.b] : []) {
          const rd = a.rackDevices[e.rackDeviceId];
          if (rd && a.racks[rd.rackId]?.locked) throw Error('Zamčený rack ' + rd.label);
        }
    if (d.entity === 'netAddresses')
      for (const x of [d.before, d.after] as (C.NetAddress | null)[]) {
        const rd = x?.rackDeviceId ? a.rackDevices[x.rackDeviceId] : null;
        if (rd && a.racks[rd.rackId]?.locked) throw Error('Zamčený rack ' + rd.label);
      }
    if (d.entity.startsWith('alarm'))
      for (const x of [d.before, d.after] as (Partial<C.AlarmLink & C.AlarmZone> | null)[]) {
        const unit = a.alarmUnits[x?.unitId ?? x?.panelId ?? ('' as Id)];
        const panel = unit?.panelId ? a.alarmUnits[unit.panelId] : unit;
        for (const u of [unit, panel])
          if (u?.locked) throw Error('Zamčená jednotka EZS ' + u.label);
        if (x?.zoneId && a.alarmZones[x.zoneId]?.locked)
          throw Error('Zamčená zóna ' + a.alarmZones[x.zoneId]!.name);
      }
    const entity = (d.after ?? d.before ?? {}) as Record<string, unknown>;
    const owner = entity['deviceId'] as Id,
      board = entity['panelId'] as Id,
      floor = entity['floorId'] as Id;
    const wall = entity['wallId'] as Id,
      pd = entity['panelDeviceId'] as Id;
    if (
      a.racks[entity['rackId'] as Id]?.locked ||
      a.walls[wall]?.locked ||
      a.panelDevices[pd]?.locked ||
      a.devices[owner]?.locked ||
      a.panels[board]?.locked ||
      a.floors[floor]?.locked
    )
      throw Error('Zamčená nadřazená položka u ' + d.id);
  }
  for (const w of Object.values(a.walls)) {
    if (
      (w.locked || a.floors[w.floorId]?.locked) &&
      (a.wallNodes[w.startNode] !== b.wallNodes[w.startNode] ||
        a.wallNodes[w.endNode] !== b.wallNodes[w.endNode])
    )
      throw Error('Posun zamčené stěny ' + w.id);
  }
  for (const e of Object.values(a.routeEdges)) {
    if (
      (e.locked || a.routes[e.routeId]?.locked) &&
      (a.routeNodes[e.a] !== b.routeNodes[e.a] || a.routeNodes[e.b] !== b.routeNodes[e.b])
    )
      throw Error('Posun zamčené trasy ' + e.id);
  }
  for (const r of a.pipework?.runs ?? []) {
    const next = b.pipework?.runs.find((x) => x.id === r.id);
    if (r.locked && JSON.stringify(next) !== JSON.stringify(r))
      throw Error('Zamčená sestava potrubí ' + r.name);
    for (const x of r.parts)
      if (x.locked && !next?.parts.find((v) => v.id === x.id)?.locked)
        throw Error('Zamčený díl potrubí ' + x.id);
  }
  for (const d of Object.values(a.devices)) {
    if (
      (d.locked ||
        (d.placement.kind === 'assembly' && a.assemblies[d.placement.assemblyId]?.locked)) &&
      JSON.stringify(G.resolveDevice(a, d)) !==
        JSON.stringify(b.devices[d.id] ? G.resolveDevice(b, b.devices[d.id]!) : null)
    )
      throw Error('Posun zamčeného prvku ' + d.id);
  }
}

export function impact(before: Project, after: Project, opts: E.RoutingOptions, undoing = false) {
  const diff = changes(before, after, undoing);
  const inspect = (p: Project, opts: E.RoutingOptions) => {
    const report = detail(p, 'validate_project', {}, opts, true) as {
      findings: Record<string, unknown>[];
    };
    const cables = E.cableTable(p, opts).rows;
    return {
      findings: new Map(report.findings.map((f) => [findingKey(f), f])),
      cables: new Map(cables.map((c) => [[c.deviceId, c.kind, c.port].join('/'), c])),
    };
  };
  const a = inspect(before, opts),
    b = inspect(after, scopedOptions(opts, before, after));
  const introduced = [...b.findings].filter(([k]) => !a.findings.has(k)).map(([, v]) => v);
  const resolved = [...a.findings].filter(([k]) => !b.findings.has(k)).map(([, v]) => v);
  const lengths = [...new Set([...a.cables.keys(), ...b.cables.keys()])].flatMap((key) => {
    const x = a.cables.get(key),
      y = b.cables.get(key);
    if (x && y && x.lengthMm === y.lengthMm) return [];
    const from = x ? x.lengthMm : 0,
      to = y ? y.lengthMm : 0;
    return [
      {
        key,
        beforeId: x?.id ?? null,
        afterId: y?.id ?? null,
        beforeMm: from,
        afterMm: to,
        deltaMm: from === null || to === null ? null : to - from,
      },
    ];
  });
  return {
    diff,
    deleted: diff.filter((x) => x.after === null).map((x) => ({ entity: x.entity, id: x.id })),
    introduced,
    resolved,
    lengths,
    purchase: E.purchaseDiff(before, after).map(({ key, line, before: a, after: b, ...x }) => ({
      ...{ key, name: bomRow(after, line, i18n.t).name, unit: line.unit, before: a, after: b },
      ...x,
    })),
  };
}

function resolveRefs(value: unknown, ids: Map<string, Id>, depth = 0): unknown {
  if (depth > 18) throw Error('Příliš hluboká data.');
  if (typeof value === 'string' && value.startsWith('$')) {
    const id = ids.get(value);
    if (!id) throw Error('Neznámý dočasný odkaz ' + value);
    return id;
  }
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, ids, depth + 1));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolveRefs(v, ids, depth + 1)]),
    );
  return value;
}

export function editProposal(
  project: Project,
  args: unknown,
  opts: E.RoutingOptions,
  privateAccess = false,
): Proposal {
  const { operations } = input.parse(args);
  const aliases = new Map<string, Id>(),
    generated: Id[] = [],
    gen = C.createUlidGenerator(),
    batch: Command[] = [],
    lines: string[] = [];
  const ctx: C.CommandContext = {
    actor: 'user',
    ids: {
      next() {
        const id = gen.next();
        generated.push(id);
        return id;
      },
    },
  };
  let state = project;
  for (const [index, raw] of operations.entries()) {
    try {
      const op = opSchema.parse({
        ...raw,
        id: resolveRefs(raw.id, aliases),
        data: resolveRefs(raw.data, aliases),
      });
      const before = state;
      const reserved: Id[] = [];
      const steps = commands(
        state,
        op,
        scopedOptions(opts, project, state),
        reserved,
        privateAccess,
      );
      const stepCtx = reserved.length ? replay(reserved) : ctx;
      generated.push(...reserved);
      if (!steps.length) throw Error('Chybí změna.');
      for (const cmd of steps) {
        const next = C.execute(state, cmd, stepCtx).state;
        checkLocks(state, next);
        state = next;
        batch.push(cmd);
      }
      const table = tables[op.entity as keyof typeof tables];
      const alias = (created: string[]) => {
        if (!op.tempId) return;
        if (aliases.has(op.tempId) || created.length !== 1)
          throw Error('Dočasné ID musí označovat právě jednu novou položku.');
        aliases.set(op.tempId, created[0] as Id);
      };
      if (op.entity === 'product')
        // instance se na výrobek odkazuje kódem, ne ID entity
        alias(state.catalogItems.slice(before.catalogItems.length).map((v) => v.code));
      else if (op.entity === 'command')
        alias(
          collections.flatMap((k) =>
            before[k] === state[k]
              ? []
              : Object.keys(state[k]).filter((id) => !Object.hasOwn(before[k], id)),
          ),
        );
      else if (table && (op.action === 'create' || op.action === 'copy')) {
        const created = Object.keys(state[table]).filter((k) => !Object.hasOwn(before[table], k));
        if (!created.length) throw Error('Nevznikla nová položka. Pro existující použij update.');
        alias(created);
      } else if (op.tempId) throw Error('tempId lze zadat jen při vytvoření nebo kopii.');
      if (steps.length === 1 && steps[0]?.type === 'portLink.set') {
        const link = Object.values(state.portLinks).find((l) => before.portLinks[l.id] !== l);
        if (link) {
          lines.push(portCaption(state, link));
          continue;
        }
      }
      lines.push(
        [
          index + 1,
          op.action,
          op.entity,
          raw.id ?? raw.tempId ?? '',
          JSON.stringify(raw.data),
        ].join(' · '),
      );
    } catch (e) {
      throw Error(
        'Operace ' +
          (index + 1) +
          ' · ' +
          raw.entity +
          ' ' +
          (raw.id ?? raw.tempId ?? '') +
          ': ' +
          (e instanceof Error ? e.message : String(e)),
        { cause: e },
      );
    }
  }
  S.parseProject(state);
  const result = impact(project, state, opts);
  if (!result.diff.length) throw Error('Dávka nic nemění.');
  lines.push(
    'Smazáno včetně závislostí: ' +
      result.deleted.length +
      ' · nové nálezy: ' +
      result.introduced.length +
      ' · vyřešeno: ' +
      result.resolved.length,
  );
  return {
    project,
    proposalId: crypto.randomUUID(),
    commands: batch,
    generated,
    lines,
    impact: { ...result, ids: Object.fromEntries(aliases) },
  };
}

export function replay(ids: readonly Id[], automation = false): C.CommandContext {
  let index = 0;
  return {
    actor: automation ? 'automation' : 'user',
    ids: {
      next() {
        const id = ids[index++];
        if (!id) throw Error('Neplatná posloupnost ID návrhu.');
        return id;
      },
    },
  };
}

/** Stav projektu po provedení návrhu. Připravený návrh dá stejná ID jako po schválení. */
export function outcome(
  next: Proposal,
  ctx: C.CommandContext = next.generated
    ? replay(next.generated, next.automation)
    : { actor: next.automation ? 'automation' : 'user', ids: C.createUlidGenerator() },
): Project {
  let state = next.project;
  const batch = C.batchContext(ctx, next.manualCommands);
  for (const cmd of next.commands) {
    const after = C.execute(state, cmd, typeof batch === 'function' ? batch(cmd) : batch).state;
    checkLocks(state, after);
    state = after;
  }
  return state;
}

export function prepareProposal(next: Proposal, opts: E.RoutingOptions): Proposal {
  if (next.impact || next.perform) return next;
  const generated: Id[] = [],
    ids = C.createUlidGenerator();
  const state = outcome(next, {
    actor: next.automation ? 'automation' : 'user',
    ids: {
      next() {
        const id = ids.next();
        generated.push(id);
        return id;
      },
    },
  });
  if (next.automation) S.parseProject(state);
  return { ...next, generated, impact: impact(next.project, state, opts) };
}

export interface Applied {
  proposalId: string;
  before: Project;
  after: Project;
}
export function undoProposal(
  p: Project,
  args: unknown,
  previous: Applied | null,
  opts: E.RoutingOptions,
): Proposal {
  const { proposalId } = z.strictObject({ proposalId: z.string().min(1) }).parse(args);
  if (!previous || previous.proposalId !== proposalId || previous.after !== p)
    throw Error('Zastaralý návrh. Vrátit lze jen poslední provedený návrh bez dalších úprav.');
  return {
    proposalId: crypto.randomUUID(),
    undoOf: proposalId,
    project: p,
    commands: [],
    lines: ['Vrátit celý návrh ' + proposalId],
    impact: impact(p, previous.before, opts, true),
  };
}

function validateConnection(
  p: Project,
  opts: E.RoutingOptions,
  deviceId: Id,
  to: C.ConnectionTarget,
) {
  const item = opts.itemOf(p.devices[deviceId]?.catalogCode ?? '');
  if (!item) throw Error('Chybí prvek ' + deviceId);
  if (to.kind === 'panelDevice' && !p.panelDevices[to.panelDeviceId])
    throw Error('Neznámý přístroj ' + to.panelDeviceId);
  const rule =
    to.kind === 'panelDevice'
      ? E.connectToPanelDeviceRule(item, p.panelDevices[to.panelDeviceId]!)
      : E.connectToDeviceRule(item, opts.itemOf(p.devices[to.deviceId]?.catalogCode ?? ''));
  if (!rule.ok) throw Error('Nepovolené připojení: ' + rule.reason);
}
